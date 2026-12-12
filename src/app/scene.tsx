import { useCallback, useMemo, useRef, useState } from "react";
import { Asset } from "expo-asset";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import * as MediaLibrary from "expo-media-library";
import {
    Alert,
    Image,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
    type GestureResponderEvent,
} from "react-native";

import { generateImages } from "../lib/api";
import { useAppStore } from "../lib/store";
import { radius, makeStyles, useColors } from "../lib/theme";
import { Button, Chip, Field, Input, Section } from "../lib/ui";

const VERT = `
attribute vec2 a_pos;
varying vec2 v_ndc;
void main() {
  v_ndc = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec2 v_ndc;
uniform sampler2D u_tex;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_fov;
uniform float u_aspect;
const float PI = 3.14159265;
void main() {
  float th = tan(u_fov * 0.5);
  vec3 dir = normalize(vec3(v_ndc.x * th * u_aspect, v_ndc.y * th, -1.0));
  float cy = cos(u_yaw), sy = sin(u_yaw);
  dir = vec3(cy * dir.x + sy * dir.z, dir.y, -sy * dir.x + cy * dir.z);
  float cp = cos(u_pitch), sp = sin(u_pitch);
  dir = vec3(dir.x, cp * dir.y - sp * dir.z, sp * dir.y + cp * dir.z);
  float u = atan(dir.x, -dir.z) / (2.0 * PI) + 0.5;
  float v = asin(clamp(dir.y, -1.0, 1.0)) / PI + 0.5;
  gl_FragColor = texture2D(u_tex, vec2(u, v));
}`;

type Cam = { yaw: number; pitch: number; fov: number };

function PanoramaViewer({ url, camRef }: { url: string; camRef: React.MutableRefObject<Cam> }) {
    const styles = useStyles();
    const c = useColors();
    const [ready, setReady] = useState(false);

    const onContextCreate = useCallback(
        async (gl: ExpoWebGLRenderingContext) => {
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

            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(program, "a_pos");
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

            try {
                const asset = Asset.fromURI(url);
                await asset.downloadAsync();
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, asset as unknown as TexImageSource);
                setReady(true);
            } catch {
                // 纹理没加载成功时退化成灰色球，界面不崩
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 40, 40, 255]));
                setReady(true);
            }

            const uYaw = gl.getUniformLocation(program, "u_yaw");
            const uPitch = gl.getUniformLocation(program, "u_pitch");
            const uFov = gl.getUniformLocation(program, "u_fov");
            const uAspect = gl.getUniformLocation(program, "u_aspect");

            const loop = () => {
                const w = gl.drawingBufferWidth;
                const h = gl.drawingBufferHeight;
                gl.viewport(0, 0, w, h);
                gl.uniform1f(uYaw, camRef.current.yaw);
                gl.uniform1f(uPitch, camRef.current.pitch);
                gl.uniform1f(uFov, camRef.current.fov);
                gl.uniform1f(uAspect, w / h);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.endFrameEXP();
                requestAnimationFrame(loop);
            };
            loop();
        },
        [camRef, url],
    );

    return (
        <View style={styles.viewer}>
            <GLView style={{ flex: 1 }} onContextCreate={(gl) => void onContextCreate(gl)} />
            {!ready ? (
                <View style={styles.viewerOverlay} pointerEvents="none">
                    <Text style={styles.overlayText}>加载全景纹理…</Text>
                </View>
            ) : null}
        </View>
    );
}

export default function SceneScreen() {
    const styles = useStyles();
    const c = useColors();
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);

    const [tab, setTab] = useState<"pano" | "cam">("pano");
    const [panoUrl, setPanoUrl] = useState("");
    const [applied, setApplied] = useState("");
    const camRef = useRef<Cam>({ yaw: 0, pitch: 0, fov: (75 * Math.PI) / 180 });

    const [lens, setLens] = useState(35);
    const [aperture, setAperture] = useState(2.8);
    const [angle, setAngle] = useState(0);
    const [height, setHeight] = useState(1.6);
    const [distance, setDistance] = useState(3);
    const [promptBase, setPromptBase] = useState("角色站在全景场景中央，正面朝镜头");
    const [busy, setBusy] = useState(false);
    const [shot, setShot] = useState<string | null>(null);

    const camPrompt = useMemo(
        () =>
            `${promptBase}，${lens}mm 镜头，光圈 f/${aperture}，机位高度 ${height.toFixed(1)}m，距主体 ${distance.toFixed(1)}m，水平偏转 ${angle}°`,
        [angle, aperture, distance, height, lens, promptBase],
    );

    const lastTouch = useRef({ x: 0, y: 0 });
    const onGrant = useCallback((e: GestureResponderEvent) => {
        lastTouch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
    }, []);
    const onMove = useCallback((e: GestureResponderEvent) => {
        const dx = e.nativeEvent.pageX - lastTouch.current.x;
        const dy = e.nativeEvent.pageY - lastTouch.current.y;
        lastTouch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        const cam = camRef.current;
        cam.yaw -= dx * 0.005;
        cam.pitch = Math.max(-1.2, Math.min(1.2, cam.pitch - dy * 0.004));
    }, []);
    const drag = useMemo(
        () => ({
            onStartShouldSetResponder: () => true,
            onResponderGrant: onGrant,
            onResponderMove: onMove,
        }),
        [onGrant, onMove],
    );

    const snap = useCallback(async () => {
        if (!shot) return;
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
        try {
            await MediaLibrary.createAssetAsync(shot);
            Alert.alert("已保存", "机位画面进了相册。");
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [shot]);

    const shoot = useCallback(async () => {
        if (!fitKey) {
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        setBusy(true);
        try {
            const items = await generateImages({
                fitBaseUrl,
                fitKey,
                prompt: camPrompt,
                model: "gpt-image-1",
                size: "1024x1024",
                n: 1,
                // 已加载的 2:1 全景图作为参考图，机位截图沿用同一场景
                imageUris: applied && /^(https?:|file:)/.test(applied) ? [applied] : undefined,
            });
            if (!items.length) throw new Error("接口没返回图片");
            const item = items[0];
            const uri = item?.b64_json ? `data:image/png;base64,${item.b64_json}` : item?.url;
            if (!uri) throw new Error("接口没返回图片");
            setShot(uri);
        } catch (e) {
            Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [applied, camPrompt, fitBaseUrl, fitKey]);

    return (
        <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 14, paddingBottom: 48, gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
                <Chip label="全景查看" active={tab === "pano"} onPress={() => setTab("pano")} />
                <Chip label="机位与镜头" active={tab === "cam"} onPress={() => setTab("cam")} />
            </View>

            {tab === "pano" ? (
                <Section title="全景图（2:1 等距柱状）">
                    <Field label="全景图地址">
                        <Input
                            value={panoUrl}
                            onChangeText={setPanoUrl}
                            placeholder="https://… 或 data:image/png;base64,…"
                            autoCapitalize="none"
                        />
                    </Field>
                    <Button title="加载并查看" onPress={() => setApplied(panoUrl.trim())} disabled={!panoUrl.trim()} />
                    {applied ? (
                        <View {...drag} style={{ borderRadius: radius.md, overflow: "hidden" }}>
                            <PanoramaViewer url={applied} camRef={camRef} />
                        </View>
                    ) : (
                        <Text style={styles.hint}>粘贴一张 2:1 全景图地址，加载后用单指拖动环视。</Text>
                    )}
                    <Text style={styles.hint}>
                        拖动看四周，画面用原生 GL 直接做球面采样，不走 WebView。
                    </Text>
                </Section>
            ) : (
                <Section title="机位与镜头（参数会写进提示词）">
                    <Field label={`镜头 ${lens}mm`}>
                        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                            {[24, 35, 50, 85].map((v) => (
                                <Chip key={v} label={`${v}mm`} active={lens === v} onPress={() => setLens(v)} />
                            ))}
                        </View>
                    </Field>
                    <Field label={`光圈 f/${aperture}`}>
                        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                            {[1.4, 2.0, 2.8, 5.6].map((v) => (
                                <Chip key={v} label={`f/${v}`} active={aperture === v} onPress={() => setAperture(v)} />
                            ))}
                        </View>
                    </Field>
                    <Field label={`水平偏转 ${angle}°`}>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                            {[-45, 0, 45, 90].map((v) => (
                                <Chip key={v} label={`${v}°`} active={angle === v} onPress={() => setAngle(v)} />
                            ))}
                        </View>
                    </Field>
                    <Field label={`机位高度 ${height.toFixed(1)}m`}>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                            {[0.8, 1.2, 1.6, 2.2].map((v) => (
                                <Chip key={v} label={`${v}m`} active={height === v} onPress={() => setHeight(v)} />
                            ))}
                        </View>
                    </Field>
                    <Field label={`距主体 ${distance.toFixed(1)}m`}>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                            {[1.5, 3, 5, 8].map((v) => (
                                <Chip key={v} label={`${v}m`} active={distance === v} onPress={() => setDistance(v)} />
                            ))}
                        </View>
                    </Field>
                    <Field label="主体描述">
                        <Input value={promptBase} onChangeText={setPromptBase} multiline style={{ minHeight: 64, textAlignVertical: "top" }} />
                    </Field>
                    <View style={styles.promptBox}>
                        <Text style={styles.promptText} selectable>
                            {camPrompt}
                        </Text>
                    </View>
                    <Button title={busy ? "生成中…" : "按这个机位出图"} onPress={() => void shoot()} busy={busy} />
                    {shot ? (
                        <Pressable onPress={() => void snap()}>
                            <Image source={{ uri: shot }} style={{ width: "100%", aspectRatio: 1, borderRadius: radius.md }} resizeMode="cover" />
                        </Pressable>
                    ) : null}
                    <Text style={styles.hint}>点生成的画面可以存进相册。</Text>
                </Section>
            )}
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    viewer: { width: "100%", aspectRatio: 2, backgroundColor: "#050505" },
    viewerOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
    overlayText: { color: c.textDim, fontSize: 12 },
    hint: { color: c.textFaint, fontSize: 11, lineHeight: 17 },
    promptBox: { backgroundColor: c.bg, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, padding: 12 },
    promptText: { color: c.textDim, fontSize: 12, lineHeight: 18 },
}));
