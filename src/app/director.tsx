import { useCallback, useMemo, useRef, useState } from "react";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import * as MediaLibrary from "expo-media-library";
import { Alert, PanResponder, Pressable, ScrollView, Text, View } from "react-native";

import { listCanvasProjects, saveCanvasProject } from "../lib/api";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Section } from "../lib/ui";

/* ---------------- 极简 mat4（列主序，与 WebGL 一致） ---------------- */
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
        for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 4; r++) {
                o[c * 4 + r] =
                    a[0 * 4 + r] * b[c * 4 + 0] +
                    a[1 * 4 + r] * b[c * 4 + 1] +
                    a[2 * 4 + r] * b[c * 4 + 2] +
                    a[3 * 4 + r] * b[c * 4 + 3];
            }
        }
        return o;
    },
    translate(x: number, y: number, z: number): M4 {
        const m = m4.identity();
        m[12] = x;
        m[13] = y;
        m[14] = z;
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

const VERT = `
attribute vec3 a_pos;
uniform mat4 u_mvp;
void main() { gl_Position = u_mvp * vec4(a_pos, 1.0); }`;

const FRAG = `
precision mediump float;
uniform vec3 u_color;
void main() { gl_FragColor = vec4(u_color, 1.0); }`;

/** 立方体线框 + 实心三角形的顶点（极简角色/几何占位） */
function cubeVerts(size: number, cx: number, cy: number, cz: number) {
    const s = size / 2;
    const p = [
        [cx - s, cy - s, cz - s],
        [cx + s, cy - s, cz - s],
        [cx + s, cy + s, cz - s],
        [cx - s, cy + s, cz - s],
        [cx - s, cy - s, cz + s],
        [cx + s, cy - s, cz + s],
        [cx + s, cy + s, cz + s],
        [cx - s, cy + s, cz + s],
    ];
    const idx = [
        [0, 1, 2], [0, 2, 3],
        [4, 6, 5], [4, 7, 6],
        [0, 4, 5], [0, 5, 1],
        [3, 2, 6], [3, 6, 7],
        [1, 5, 6], [1, 6, 2],
        [0, 3, 7], [0, 7, 4],
    ];
    return idx.flatMap((t) => t.flatMap((i) => p[i]));
}

type Cam = { yaw: number; pitch: number; dist: number; fov: number };

export default function DirectorScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);

    const [count, setCount] = useState(3);
    const [fovDeg, setFovDeg] = useState(55);
    const [height, setHeight] = useState(1.6);
    const [busy, setBusy] = useState(false);
    const cam = useRef<Cam>({ yaw: 0.6, pitch: 0.35, dist: 7, fov: (55 * Math.PI) / 180 });
    const glRef = useRef<ExpoWebGLRenderingContext | null>(null);
    const redrawRef = useRef<() => void>(() => undefined);

    const drag = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => true,
                onMoveShouldSetPanResponder: () => true,
                onPanResponderMove: (_, g) => {
                    cam.current.yaw += g.dx * 0.006;
                    cam.current.pitch = Math.max(0.05, Math.min(1.35, cam.current.pitch - g.dy * 0.004));
                    redrawRef.current();
                },
            }),
        [],
    );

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
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

        const draw = (verts: number[], color: [number, number, number], mvp: M4) => {
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
            gl.uniformMatrix4fv(uMvp, false, mvp);
            gl.uniform3f(uColor, color[0], color[1], color[2]);
            gl.drawArrays(gl.TRIANGLES, 0, verts.length / 3);
        };

        const redraw = () => {
            const w = gl.drawingBufferWidth;
            const hgt = gl.drawingBufferHeight;
            gl.viewport(0, 0, w, hgt);
            gl.clearColor(0.07, 0.07, 0.08, 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);

            const cm = cam.current;
            const eye: [number, number, number] = [
                Math.sin(cm.yaw) * Math.cos(cm.pitch) * cm.dist,
                0.9 + Math.sin(cm.pitch) * cm.dist * 0.6 + (height - 1.6),
                Math.cos(cm.yaw) * Math.cos(cm.pitch) * cm.dist,
            ];
            const view = m4.lookAt(eye, [0, 0.9, 0], [0, 1, 0]);
            const proj = m4.perspective((fovDeg * Math.PI) / 180, w / hgt, 0.1, 120);
            const vp = m4.mul(proj, view);

            // 地面网格
            const grid: number[] = [];
            const half = 10;
            for (let i = -half; i <= half; i++) {
                grid.push(-half, 0, i, half, 0, i, i, 0, -half, i, 0, half);
            }
            // 两个三角形拼出线段（用细长三角形近似）
            for (let i = -half; i <= half; i++) {
                draw([-half, 0, i, half, 0, i, half, 0.01, i, -half, 0, i, half, 0.01, i, -half, 0.01, i], [0.16, 0.16, 0.18], vp);
                draw([i, 0, -half, i, 0, half, i, 0.01, half, i, 0, -half, i, 0.01, half, i, 0.01, -half], [0.16, 0.16, 0.18], vp);
            }

            // 角色占位
            const palette: [number, number, number][] = [
                [0.82, 0.48, 0.21],
                [0.24, 0.54, 0.91],
                [0.28, 0.67, 0.35],
                [0.85, 0.27, 0.27],
                [0.55, 0.35, 0.82],
            ];
            for (let i = 0; i < count; i++) {
                const angle = (i / Math.max(1, count)) * Math.PI * 2;
                const radius = count > 1 ? 1.8 : 0;
                const cx = Math.cos(angle) * radius;
                const cz = Math.sin(angle) * radius;
                const body = m4.mul(vp, m4.translate(cx, 0.75, cz));
                draw(
                    cubeVerts(1.5, 0, 0, 0),
                    palette[i % palette.length],
                    body,
                );
            }
            gl.endFrameEXP();
        };

        redrawRef.current = redraw;
        redraw();
    }, [count, fovDeg, height]);

    const snapshot = useCallback(async (): Promise<string | null> => {
        const gl = glRef.current;
        if (!gl) return null;
        const shot = await GLView.takeSnapshotAsync(gl, { format: "png", compress: 1 });
        return typeof shot.uri === "string" ? shot.uri : null;
    }, []);

    const saveShot = useCallback(async () => {
        const uri = await snapshot();
        if (!uri) return Alert.alert("先等场景渲染出来", "GL 视图还没就绪。");
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
        await MediaLibrary.createAssetAsync(uri);
        h.success();
        Alert.alert("已保存", "机位截图进了相册。");
    }, [h, snapshot]);

    const sendToCanvas = useCallback(async () => {
        if (!token) return Alert.alert("先登录", "写入画布需要登录账号。");
        const uri = await snapshot();
        if (!uri) return Alert.alert("先等场景渲染出来", "GL 视图还没就绪。");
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
                        title: `机位截图 ${nodes.length + 1}`,
                        position: spot,
                        width: 150,
                        height: 168,
                        metadata: {
                            status: "success",
                            references: [uri],
                            source: "director",
                            cameraControl: { enabled: true, focalLength: 50, aperture: 2.8 },
                        },
                    },
                ],
                updatedAt: new Date().toISOString(),
            } as never);
            h.success();
            Alert.alert("已发送", `机位截图已写进「${target.title || "未命名画布"}」。`);
        } catch (e) {
            Alert.alert("发送失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [h, serverUrl, snapshot, token]);

    return (
        <ScrollView style={styles.root} contentContainerStyle={{ padding: gap.lg, paddingBottom: 48, gap: gap.md }}>
            <View style={styles.viewer} {...drag.panHandlers}>
                <GLView
                    key={`${count}-${fovDeg}-${height}`}
                    style={{ flex: 1 }}
                    onContextCreate={(gl) => void onContextCreate(gl)}
                />
                <View style={styles.overlay} pointerEvents="none">
                    <Text style={styles.overlayText}>
                        角色 {count} · FOV {fovDeg}° · 机位高 {height.toFixed(1)}m
                    </Text>
                </View>
            </View>
            <Text style={styles.hint}>单指拖动环绕机位。真实 GL 渲染，不是网页。</Text>

            <Section title="场景">
                <View style={styles.chipRow}>
                    {[1, 2, 3, 4, 5].map((n) => (
                        <Chip key={n} label={`${n} 个角色`} active={count === n} onPress={() => setCount(n)} />
                    ))}
                </View>
                <Text style={styles.label}>视野 FOV</Text>
                <View style={styles.chipRow}>
                    {[35, 50, 55, 75, 90].map((f) => (
                        <Chip key={f} label={`${f}°`} active={fovDeg === f} onPress={() => setFovDeg(f)} />
                    ))}
                </View>
                <Text style={styles.label}>机位高度</Text>
                <View style={styles.chipRow}>
                    {[0.8, 1.2, 1.6, 2.2, 3.0].map((v) => (
                        <Chip key={v} label={`${v}m`} active={height === v} onPress={() => setHeight(v)} />
                    ))}
                </View>
                <View style={styles.chipRow}>
                    <Button title="截图存相册" variant="ghost" onPress={() => void saveShot()} />
                    <Button title={busy ? "发送中…" : "截图发到画布"} onPress={() => void sendToCanvas()} busy={busy} />
                </View>
            </Section>

            <Section title="说明">
                <Text style={styles.hint}>
                    原生 GL 场景：地面网格 + 角色占位方体，机位按「角度 / 高度 / 视野」实时重绘。截图走 GLView.takeSnapshotAsync，直接存相册或写进画布图片节点（带 cameraControl 参数）。
                </Text>
                <Text style={styles.hint}>
                    时间轴关键帧、角色姿势库、模型导入属于编辑器级功能，还没做；场景数据目前不落盘，关掉页面会重置。
                </Text>
            </Section>
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    viewer: { width: "100%", aspectRatio: 1.3, backgroundColor: c.canvasBg, borderRadius: radius.md, overflow: "hidden" },
    overlay: { position: "absolute", left: gap.md, top: gap.md, backgroundColor: "rgba(0,0,0,0.4)", borderRadius: radius.sm, paddingHorizontal: gap.sm, paddingVertical: 4 },
    overlayText: { color: "#fff", fontSize: font.xs },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 17 },
    label: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    chipRow: { flexDirection: "row", gap: gap.sm, flexWrap: "wrap" },
}));
