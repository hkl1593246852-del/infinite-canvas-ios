import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Asset } from "expo-asset";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import * as MediaLibrary from "expo-media-library";
import { Alert, PanResponder, ScrollView, Text, View } from "react-native";

import { listCanvasProjects, saveCanvasProject } from "../lib/api";
import { loadGlbMesh, type GlbMesh } from "../lib/glb";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Section } from "../lib/ui";

/* ---------------- mat4 ---------------- */
type M4 = Float32Array;
const m4 = {
    identity(): M4 {
        const m = new Float32Array(16);
        m[0] = m[5] = m[10] = m[15] = 1;
        return m;
    },
    perspective(fov: number, aspect: number, near: number, far: number): M4 {
        const f = 1 / Math.tan(fov / 2);
        const m = new Float32Array(16);
        m[0] = f / aspect;
        m[5] = f;
        m[10] = (far + near) / (near - far);
        m[11] = -1;
        m[14] = (2 * far * near) / (near - far);
        return m;
    },
    lookAt(eye: [number, number, number], target: [number, number, number], up: [number, number, number]): M4 {
        const z = norm(sub(eye, target));
        const x = norm(cross(up, z));
        const y = cross(z, x);
        const m = new Float32Array(16);
        m[0] = x[0];
        m[1] = y[0];
        m[2] = z[0];
        m[4] = x[1];
        m[5] = y[1];
        m[6] = z[1];
        m[8] = x[2];
        m[9] = y[2];
        m[10] = z[2];
        m[12] = -dot(x, eye);
        m[13] = -dot(y, eye);
        m[14] = -dot(z, eye);
        m[15] = 1;
        return m;
    },
    mul(a: M4, b: M4): M4 {
        const o = new Float32Array(16);
        for (let cc = 0; cc < 4; cc++)
            for (let r = 0; r < 4; r++)
                o[cc * 4 + r] =
                    a[r] * b[cc * 4] +
                    a[4 + r] * b[cc * 4 + 1] +
                    a[8 + r] * b[cc * 4 + 2] +
                    a[12 + r] * b[cc * 4 + 3];
        return o;
    },
    translate(x: number, y: number, z: number): M4 {
        const m = m4.identity();
        m[12] = x;
        m[13] = y;
        m[14] = z;
        return m;
    },
    ry(a: number): M4 {
        const m = m4.identity();
        const c = Math.cos(a);
        const s = Math.sin(a);
        m[0] = c;
        m[2] = -s;
        m[8] = s;
        m[10] = c;
        return m;
    },
    scale(s: number): M4 {
        const m = m4.identity();
        m[0] = m[5] = m[10] = s;
        return m;
    },
};

function sub(a: number[], b: number[]) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] as [number, number, number];
}
function cross(a: number[], b: number[]) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] as [number, number, number];
}
function dot(a: number[], b: number[]) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function norm(a: number[]): [number, number, number] {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
}

const VERT = `attribute vec3 a_pos; uniform mat4 u_mvp; void main(){ gl_Position = u_mvp * vec4(a_pos,1.0); }`;
const FRAG = `precision mediump float; uniform vec3 u_color; void main(){ gl_FragColor = vec4(u_color,1.0); }`;

function cube(size: number) {
    const s = size / 2;
    const p = [
        [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
        [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
    ];
    const idx = [
        [0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6],
        [0, 4, 5], [0, 5, 1], [3, 2, 6], [3, 6, 7],
        [1, 5, 6], [1, 6, 2], [0, 3, 7], [0, 7, 4],
    ];
    return idx.flatMap((t) => t.flatMap((i) => p[i]));
}

/* ---------------- 动画数据 ---------------- */
type ObjKey = { t: number; x: number; z: number; ry: number; s: number };
type CamKey = { t: number; yaw: number; pitch: number; dist: number; fov: number };
type Actor = { id: string; name: string; color: [number, number, number]; keys: ObjKey[] };

const DEFAULT_OBJ = { x: 0, z: 0, ry: 0, s: 1 };
const DEFAULT_CAM = { yaw: 0.6, pitch: 0.35, dist: 7, fov: 55 };
const DURATION = 10;

function sample<T extends { t: number }>(keys: T[], t: number, fallback: T): T {
    if (!keys.length) return fallback;
    const sorted = [...keys].sort((a, b) => a.t - b.t);
    if (t <= sorted[0].t) return sorted[0];
    if (t >= sorted[sorted.length - 1].t) return sorted[sorted.length - 1];
    for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i];
        const b = sorted[i + 1];
        if (t >= a.t && t <= b.t) {
            const k = (t - a.t) / Math.max(0.0001, b.t - a.t);
            const out = { ...a } as T;
            (Object.keys(a) as (keyof T)[]).forEach((key) => {
                if (key === "t") return;
                const av = a[key] as unknown as number;
                const bv = b[key] as unknown as number;
                (out[key] as unknown as number) = av + (bv - av) * k;
            });
            return out;
        }
    }
    return sorted[0];
}

function pushKey<T extends { t: number }>(keys: T[], key: T): T[] {
    const near = keys.find((k) => Math.abs(k.t - key.t) < 0.05);
    if (near) return keys.map((k) => (k === near ? key : k));
    return [...keys, key].sort((a, b) => a.t - b.t);
}

export default function DirectorScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);

    const [actors, setActors] = useState<Actor[]>([
        { id: "a1", name: "角色 1", color: [0.82, 0.48, 0.21], keys: [] },
        { id: "a2", name: "角色 2", color: [0.24, 0.54, 0.91], keys: [] },
        { id: "a3", name: "角色 3", color: [0.28, 0.67, 0.35], keys: [] },
    ]);
    const [camKeys, setCamKeys] = useState<CamKey[]>([]);
    const [time, setTime] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [busy, setBusy] = useState(false);
    const [crowd, setCrowd] = useState(0);
    const [crowdRadius, setCrowdRadius] = useState(4);
    const [pose, setPose] = useState<"stand" | "crouch" | "jump">("stand");
    const [slot, setSlot] = useState(0);


    const [mesh, setMesh] = useState<GlbMesh | null>(null);
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const asset = Asset.fromModule(require("../../assets/director/mannequin.glb"));
                await asset.downloadAsync();
                const loaded = await loadGlbMesh(asset.localUri ?? asset.uri);
                if (alive) setMesh(loaded);
            } catch {
                // 加载失败时继续用立方体占位
            }
        })();
        return () => {
            alive = false;
        };
    }, []);
    const glRef = useRef<ExpoWebGLRenderingContext | null>(null);
    const redrawRef = useRef<() => void>(() => undefined);
    const loopRef = useRef<number | null>(null);
    const timelineRef = useRef(1);
    const stateRef = useRef({ actors, camKeys, time, crowd, crowdRadius, pose, mesh });

    stateRef.current = { actors, camKeys, time, crowd, crowdRadius, pose, mesh };

    const repaint = useCallback(() => {
        requestAnimationFrame(() => redrawRef.current());
    }, []);

    useEffect(() => {
        if (!playing) {
            if (loopRef.current) cancelAnimationFrame(loopRef.current);
            loopRef.current = null;
            return;
        }
        let last = Date.now();
        const tick = () => {
            const now = Date.now();
            const dt = (now - last) / 1000;
            last = now;
            setTime((t) => {
                const next = t + dt;
                return next >= DURATION ? 0 : next;
            });
            repaint();
            loopRef.current = requestAnimationFrame(tick);
        };
        loopRef.current = requestAnimationFrame(tick);
        return () => {
            if (loopRef.current) cancelAnimationFrame(loopRef.current);
        };
    }, [playing, repaint]);

    const onContextCreate = useCallback(async (gl: ExpoWebGLRenderingContext) => {
        glRef.current = gl;
        const compile = (type: number, src: string) => {
            const sh = gl.createShader(type)!;
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            return sh;
        };
        const program = gl.createProgram()!;
        gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(program);
        gl.useProgram(program);

        const aPos = gl.getAttribLocation(program, "a_pos");
        const uMvp = gl.getUniformLocation(program, "u_mvp");
        const uColor = gl.getUniformLocation(program, "u_color");
        const buf = gl.createBuffer();

        const draw = (verts: number[], color: [number, number, number], mvp: M4) => {
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(uMvp, false, mvp);
            gl.uniform3f(uColor, color[0], color[1], color[2]);
            gl.drawArrays(gl.TRIANGLES, 0, verts.length / 3);
        };

        const redraw = () => {
            const w = gl.drawingBufferWidth;
            const hh = gl.drawingBufferHeight;
            gl.viewport(0, 0, w, hh);
            gl.clearColor(0.07, 0.07, 0.08, 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);

            const snap = stateRef.current;
            const cam = sample(snap.camKeys, snap.time, { t: 0, ...DEFAULT_CAM });
            const eye: [number, number, number] = [
                Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist,
                0.9 + Math.sin(cam.pitch) * cam.dist * 0.6,
                Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist,
            ];
            const view = m4.lookAt(eye, [0, 0.9, 0], [0, 1, 0]);
            const proj = m4.perspective((cam.fov * Math.PI) / 180, w / hh, 0.1, 120);
            const vp = m4.mul(proj, view);

            const half = 10;
            for (let i = -half; i <= half; i++) {
                draw([-half, 0, i, half, 0, i, half, 0.01, i, -half, 0, i, half, 0.01, i, -half, 0.01, i], [0.16, 0.16, 0.18], vp);
                draw([i, 0, -half, i, 0, half, i, 0.01, half, i, 0, -half, i, 0.01, half, i, 0.01, -half], [0.16, 0.16, 0.18], vp);
            }

            let idxBuf: WebGLBuffer | null = null;
            const body = cube(1.5);
            const meshData = snap.mesh;
            const drawActor = (color: [number, number, number], mvp: M4) => {
                if (!meshData) {
                    draw(body, color, mvp);
                    return;
                }
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                gl.bufferData(gl.ARRAY_BUFFER, meshData.positions, gl.STATIC_DRAW);
                gl.enableVertexAttribArray(aPos);
                gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
                if (!idxBuf) idxBuf = gl.createBuffer();
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, meshData.indices, gl.STATIC_DRAW);
                gl.uniformMatrix4fv(uMvp, false, mvp);
                gl.uniform3f(uColor, color[0], color[1], color[2]);
                gl.drawElements(gl.TRIANGLES, meshData.indices.length, gl.UNSIGNED_INT, 0);
            };
            const poseOf = (ps: string) =>
                ps === "crouch" ? { y: 0.45, sy: 0.6 } : ps === "jump" ? { y: 1.35, sy: 1.1 } : { y: 0.75, sy: 1 };
            const poseT = poseOf(snap.pose);
            snap.actors.forEach((actor, i) => {
                const k = sample(actor.keys, snap.time, {
                    t: 0,
                    ...DEFAULT_OBJ,
                    x: Math.cos((i / Math.max(1, snap.actors.length)) * Math.PI * 2) * 1.8,
                    z: Math.sin((i / Math.max(1, snap.actors.length)) * Math.PI * 2) * 1.8,
                });
                const model = m4.mul(
                    m4.translate(k.x, poseT.y * k.s, k.z),
                    m4.mul(m4.ry(k.ry), m4.scale(k.s * (snap.pose === "stand" ? 1 : poseT.sy))),
                );
                drawActor(actor.color, m4.mul(vp, model));
            });

            // 群众阵列
            if (snap.crowd > 0) {
                const small = cube(0.7);
                const dim: [number, number, number] = [0.42, 0.44, 0.48];
                for (let i = 0; i < snap.crowd; i++) {
                    const a = (i / snap.crowd) * Math.PI * 2;
                    const r = snap.crowdRadius;
                    const cx = Math.cos(a) * r;
                    const cz = Math.sin(a) * r;
                    draw(small, dim, m4.mul(vp, m4.translate(cx, 0.35, cz)));
                }
            }

            draw(cube(0.22), [0.95, 0.75, 0.2], m4.mul(vp, m4.translate(eye[0], eye[1], eye[2])));

            gl.endFrameEXP();
        };

        redrawRef.current = redraw;
        redraw();
    }, []);

    const applySlot = useCallback(
        (n: number) => {
            h.tap();
            setSlot(n);
            const presets = [
                { yaw: 0.6, pitch: 0.35, dist: 7, fov: 55 },
                { yaw: 2.2, pitch: 0.25, dist: 5.2, fov: 40 },
                { yaw: -1.1, pitch: 0.6, dist: 9.5, fov: 70 },
            ];
            const p = presets[n % presets.length];
            setCamKeys([{ t: 0, ...p }]);
            repaint();
        },
        [h, repaint],
    );
    const keyAll = useCallback(() => {
        h.tap();
        setActors((list) =>
            list.map((a, i) => {
                const cur = sample(a.keys, time, {
                    t: 0,
                    ...DEFAULT_OBJ,
                    x: Math.cos((i / Math.max(1, list.length)) * Math.PI * 2) * 1.8,
                    z: Math.sin((i / Math.max(1, list.length)) * Math.PI * 2) * 1.8,
                });
                return { ...a, keys: pushKey(a.keys, { ...cur, t: time }) };
            }),
        );
        setCamKeys((keys) => pushKey(keys, { ...sample(keys, time, { t: 0, ...DEFAULT_CAM }), t: time }));
        repaint();
    }, [h, repaint, time]);

    const nudge = useCallback(
        (delta: number) => {
            h.select();
            setTime((t) => Math.max(0, Math.min(DURATION, t + delta)));
            repaint();
        },
        [h, repaint],
    );

    const addActor = useCallback(() => {
        if (actors.length >= 8) {
            Alert.alert("角色上限", "最多 8 个。");
            return;
        }
        h.tap();
        const palette: [number, number, number][] = [
            [0.85, 0.27, 0.27],
            [0.55, 0.35, 0.82],
            [0.2, 0.7, 0.7],
            [0.9, 0.6, 0.2],
        ];
        setActors((list) => [
            ...list,
            {
                id: `a${Date.now().toString(36)}`,
                name: `角色 ${list.length + 1}`,
                color: palette[list.length % palette.length],
                keys: [],
            },
        ]);
    }, [actors.length, h]);

    const clearKeys = useCallback(() => {
        h.warn();
        setActors((list) => list.map((a) => ({ ...a, keys: [] })));
        setCamKeys([]);
        setTime(0);
        repaint();
    }, [h, repaint]);

    const scrub = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => true,
                onMoveShouldSetPanResponder: () => true,
                onPanResponderGrant: (e) => {
                    const x = e.nativeEvent.locationX;
                    setTime(Math.max(0, Math.min(DURATION, (x / (timelineRef.current || 1)) * DURATION)));
                    repaint();
                },
                onPanResponderMove: (e) => {
                    const x = e.nativeEvent.locationX;
                    setTime(Math.max(0, Math.min(DURATION, (x / (timelineRef.current || 1)) * DURATION)));
                    repaint();
                },
            }),
        [repaint],
    );

    const snapshot = useCallback(async (): Promise<string | null> => {
        const gl = glRef.current;
        if (!gl) return null;
        const shot = await GLView.takeSnapshotAsync(gl, { format: "png", compress: 1 });
        return typeof shot.uri === "string" ? shot.uri : null;
    }, []);

    const saveShot = useCallback(async () => {
        const uri = await snapshot();
        if (!uri) return Alert.alert("先等场景渲染", "GL 视图还没就绪。");
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
        await MediaLibrary.createAssetAsync(uri);
        h.success();
        Alert.alert("已保存", "当前画面进了相册。");
    }, [h, snapshot]);

    const sendToCanvas = useCallback(async () => {
        if (!token) return Alert.alert("先登录", "写入画布需要登录账号。");
        const uri = await snapshot();
        if (!uri) return Alert.alert("先等场景渲染", "GL 视图还没就绪。");
        setBusy(true);
        try {
            const list = await listCanvasProjects(serverUrl, token);
            const target = (list ?? [])[0];
            if (!target) throw new Error("还没有画布，先回首页建一张");
            const nodes = target.nodes ?? [];
            const spot = { x: 32 + (nodes.length % 3) * 178, y: 56 + Math.floor(nodes.length / 3) * 190 };
            await saveCanvasProject(serverUrl, token, {
                ...target,
                nodes: [
                    ...nodes,
                    {
                        id: `image-${Date.now().toString(36)}`,
                        type: "image",
                        title: `导演截图 ${nodes.length + 1}`,
                        position: spot,
                        width: 150,
                        height: 168,
                        metadata: {
                            status: "success",
                            references: [uri],
                            source: "director",
                            directorProject: { time, actors: actors.length, camKeys: camKeys.length },
                        },
                    },
                ],
                updatedAt: new Date().toISOString(),
            } as never);
            h.success();
            Alert.alert("已发送", `写进「${target.title || "未命名画布"}」`);
        } catch (e) {
            Alert.alert("发送失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [actors.length, camKeys.length, h, serverUrl, time, token]);

    const keyMarkers = useMemo(() => {
        const all = [...camKeys.map((k) => k.t), ...actors.flatMap((a) => a.keys.map((k) => k.t))];
        return Array.from(new Set(all.map((t) => Math.round(t * 10) / 10))).sort((a, b) => a - b);
    }, [actors, camKeys]);

    return (
        <ScrollView style={styles.root} contentContainerStyle={{ padding: gap.lg, paddingBottom: 48, gap: gap.md }}>
            <View style={styles.viewer}>
                <GLView style={{ flex: 1 }} onContextCreate={(gl) => void onContextCreate(gl)} />
                <View style={styles.overlay} pointerEvents="none">
                    <Text style={styles.overlayText}>
                        t={time.toFixed(2)}s · 角色 {actors.length} · 关键帧 {keyMarkers.length}
                    </Text>
                </View>
            </View>

            <View style={styles.row}>
                <Button title={playing ? "暂停" : "播放"} onPress={() => { h.tap(); setPlaying((p) => !p); }} />
                <Button title="打关键帧" variant="ghost" onPress={keyAll} />
                <Button title="清空关键帧" variant="ghost" onPress={clearKeys} />
            </View>

            <Section title="时间轴">
                <View
                    style={styles.timeline}
                    onLayout={(e) => {
                        timelineRef.current = e.nativeEvent.layout.width;
                    }}
                    {...scrub.panHandlers}
                >
                    <View style={[styles.playhead, { left: `${(time / DURATION) * 100}%` }]} />
                    {keyMarkers.map((t) => (
                        <View key={t} style={[styles.keyMark, { left: `${(t / DURATION) * 100}%` }]} />
                    ))}
                </View>
                <View style={styles.row}>
                    <Chip label="◀ 0.5s" onPress={() => nudge(-0.5)} />
                    <Chip label="0.5s ▶" onPress={() => nudge(0.5)} />
                    <Text style={styles.hint}>
                        {time.toFixed(2)} / {DURATION}s
                    </Text>
                </View>
                <Text style={styles.hint}>拖动条定位时间；橙色竖线是播放头，小方点表示该时间有关键帧。</Text>
            </Section>

            <Section title="机位">
                <View style={styles.row}>
                    {[0, 1, 2].map((n) => (
                        <Chip key={n} label={`机位 ${n + 1}`} active={slot === n} onPress={() => applySlot(n)} />
                    ))}
                </View>
                <Text style={styles.hint}>切换机位会重置机位关键帧为对应视角（广角 / 中景 / 高机位）。</Text>
            </Section>

            <Section title="群众阵列">
                <View style={styles.row}>
                    {[0, 6, 12, 24].map((n) => (
                        <Chip key={n} label={n === 0 ? "关" : `${n} 人`} active={crowd === n} onPress={() => { h.tap(); setCrowd(n); repaint(); }} />
                    ))}
                </View>
                <View style={styles.row}>
                    {[2.5, 4, 6].map((r) => (
                        <Chip key={r} label={`半径 ${r}m`} active={crowdRadius === r} onPress={() => { h.tap(); setCrowdRadius(r); repaint(); }} />
                    ))}
                </View>
            </Section>

            <Section title="姿势">
                <View style={styles.row}>
                    <Chip label="站立" active={pose === "stand"} onPress={() => { h.tap(); setPose("stand"); repaint(); }} />
                    <Chip label="蹲下" active={pose === "crouch"} onPress={() => { h.tap(); setPose("crouch"); repaint(); }} />
                    <Chip label="跳跃" active={pose === "jump"} onPress={() => { h.tap(); setPose("jump"); repaint(); }} />
                </View>
                <Text style={styles.hint}>姿势目前是占位方体的高度/比例变换，接人物模型后才能做真实骨骼姿势。</Text>
            </Section>
            <Section title="角色">
                <View style={styles.row}>
                    <Button title="＋ 加角色" variant="ghost" onPress={addActor} />
                    <Text style={styles.hint}>{actors.length} / 8</Text>
                </View>
                <Text style={styles.hint}>
                    打关键帧后，播放时按时间在关键帧之间线性插值（位置、朝向、缩放）。角色绕场景中心均匀排布作为默认姿态。
                </Text>
            </Section>

            <Section title="输出">
                <View style={styles.row}>
                    <Button title="截图存相册" variant="ghost" onPress={() => void saveShot()} />
                    <Button title={busy ? "发送中…" : "截图发到画布"} onPress={() => void sendToCanvas()} busy={busy} />
                </View>
                <Text style={styles.hint}>截图带上当前时间点与关键帧数量，写进画布节点的 directorProject 字段。</Text>
            </Section>
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    viewer: { width: "100%", aspectRatio: 1.3, backgroundColor: c.canvasBg, borderRadius: radius.md, overflow: "hidden" },
    overlay: {
        position: "absolute",
        left: gap.md,
        top: gap.md,
        backgroundColor: "rgba(0,0,0,0.45)",
        borderRadius: radius.sm,
        paddingHorizontal: gap.sm,
        paddingVertical: 4,
    },
    overlayText: { color: "#fff", fontSize: font.xs },
    row: { flexDirection: "row", gap: gap.sm, flexWrap: "wrap", alignItems: "center" },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 17 },
    timeline: {
        height: 44,
        borderRadius: radius.sm,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
        justifyContent: "center",
    },
    playhead: { position: "absolute", top: 0, bottom: 0, width: 2, backgroundColor: c.accent },
    keyMark: { position: "absolute", top: 18, width: 6, height: 6, borderRadius: 1, backgroundColor: c.accent, opacity: 0.85 },
}));
