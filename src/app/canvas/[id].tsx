import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useNavigation } from "expo-router";
import {
    ActivityIndicator,
    Alert,
    Image,
    PanResponder,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from "react-native";
import Svg, { Line } from "react-native-svg";

import { generateImages, listCanvasProjects, saveCanvasProject, storageUrl } from "../../lib/api";
import { useAppStore } from "../../lib/store";
import { colors, radius } from "../../lib/theme";
import {
    CanvasNodeType,
    NODE_LABEL,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasProject,
} from "../../lib/types";

type Viewport = { tx: number; ty: number; k: number };
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function nodeImageUri(node: CanvasNodeData, baseUrl: string): string | null {
    const meta = node.metadata ?? {};
    const fromRefs = Array.isArray(meta.references) ? meta.references[0] : undefined;
    if (typeof fromRefs === "string" && (fromRefs.startsWith("http") || fromRefs.startsWith("data:"))) return fromRefs;
    if (typeof meta.storageKey === "string" && meta.storageKey) return storageUrl(baseUrl, meta.storageKey);
    return null;
}

function accentOf(type: CanvasNodeType) {
    switch (type) {
        case CanvasNodeType.Image:
            return "#3c89e8";
        case CanvasNodeType.Video:
            return "#13a8a8";
        case CanvasNodeType.Audio:
            return "#854eca";
        case CanvasNodeType.Text:
            return "#49aa19";
        case CanvasNodeType.Panorama:
            return "#d27b36";
        default:
            return colors.textFaint;
    }
}

type NodeBoxProps = {
    node: CanvasNodeData;
    screen: { left: number; top: number; width: number; height: number };
    selected: boolean;
    scale: number;
    baseUrl: string;
    onSelect: (id: string) => void;
    onMove: (id: string, x: number, y: number) => void;
    onLongPress: (id: string) => void;
};

function NodeBox({ node, screen, selected, scale, baseUrl, onSelect, onMove, onLongPress }: NodeBoxProps) {
    const start = useRef({ x: node.position.x, y: node.position.y });
    const box = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => false,
                onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 4,
                onPanResponderGrant: () => {
                    start.current = { x: node.position.x, y: node.position.y };
                    onSelect(node.id);
                },
                onPanResponderMove: (_, g) => {
                    onMove(node.id, start.current.x + g.dx / scale, start.current.y + g.dy / scale);
                },
            }),
        [node.id, node.position.x, node.position.y, onMove, onSelect, scale],
    );

    const uri = nodeImageUri(node, baseUrl);
    const accent = accentOf(node.type);

    return (
        <View
            style={[
                styles.node,
                { left: screen.left, top: screen.top, width: screen.width, height: screen.height },
                selected && { borderColor: colors.accent, borderWidth: 2 },
            ]}
            {...box.panHandlers}
        >
            <Pressable style={{ flex: 1 }} onPress={() => onSelect(node.id)} onLongPress={() => onLongPress(node.id)}>
                {node.type === CanvasNodeType.Image && uri ? (
                    <Image source={{ uri }} style={styles.nodeImage} resizeMode="cover" />
                ) : node.type === CanvasNodeType.Text ? (
                    <Text style={styles.nodeText} numberOfLines={8}>
                        {String(node.metadata?.content ?? node.title ?? "")}
                    </Text>
                ) : (
                    <View style={styles.nodePlaceholder}>
                        <View style={[styles.nodeBadge, { backgroundColor: accent }]}>
                            <Text style={styles.nodeBadgeText}>{NODE_LABEL[node.type] ?? node.type}</Text>
                        </View>
                        <Text style={styles.nodePlaceholderText} numberOfLines={2}>
                            {String(node.metadata?.prompt ?? node.metadata?.model ?? node.title ?? "")}
                        </Text>
                    </View>
                )}
            </Pressable>
            <View style={[styles.nodeTag, { backgroundColor: accent }]}>
                <Text style={styles.nodeTagText} numberOfLines={1}>
                    {NODE_LABEL[node.type] ?? node.type}
                </Text>
            </View>
        </View>
    );
}

export default function CanvasScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const navigation = useNavigation();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);

    const [project, setProject] = useState<CanvasProject | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [vp, setVp] = useState<Viewport>({ tx: 24, ty: 24, k: 0.7 });
    const [selected, setSelected] = useState<string | null>(null);
    const [linking, setLinking] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [generating, setGenerating] = useState(false);

    const vpRef = useRef(vp);
    vpRef.current = vp;
    const stage = useRef({ startTx: 0, startTy: 0, pinch: 0 });

    useEffect(() => {
        let alive = true;
        (async () => {
            if (!token) {
                setError("未登录");
                setLoading(false);
                return;
            }
            try {
                const list = await listCanvasProjects(serverUrl, token);
                const found = (list ?? []).find((p) => p.id === id) ?? null;
                if (!alive) return;
                if (!found) {
                    setError("这台服务器上找不到这张画布");
                } else {
                    setProject({ ...found, nodes: found.nodes ?? [], connections: found.connections ?? [] });
                    navigation.setOptions({ title: found.title || "画布" });
                }
            } catch (e) {
                if (alive) setError(e instanceof Error ? e.message : "加载失败");
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [id, navigation, serverUrl, token]);

    const stagePan = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => false,
                onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 6 || g.numberActiveTouches >= 2,
                onPanResponderGrant: () => {
                    stage.current.startTx = vpRef.current.tx;
                    stage.current.startTy = vpRef.current.ty;
                    stage.current.pinch = 0;
                },
                onPanResponderMove: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    if (touches.length >= 2) {
                        const dx = touches[0].pageX - touches[1].pageX;
                        const dy = touches[0].pageY - touches[1].pageY;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (stage.current.pinch > 0) {
                            const ratio = dist / stage.current.pinch;
                            setVp((prev) => ({ ...prev, k: clamp(prev.k * ratio, MIN_ZOOM, MAX_ZOOM) }));
                        }
                        stage.current.pinch = dist;
                        return;
                    }
                    setVp((prev) => ({ ...prev, tx: stage.current.startTx + g.dx, ty: stage.current.startTy + g.dy }));
                },
                onPanResponderRelease: () => {
                    stage.current.pinch = 0;
                },
            }),
        [],
    );

    const patchNodes = useCallback((fn: (nodes: CanvasNodeData[]) => CanvasNodeData[]) => {
        setProject((prev) => (prev ? { ...prev, nodes: fn(prev.nodes) } : prev));
        setDirty(true);
    }, []);

    const patchConnections = useCallback((fn: (c: CanvasConnection[]) => CanvasConnection[]) => {
        setProject((prev) => (prev ? { ...prev, connections: fn(prev.connections) } : prev));
        setDirty(true);
    }, []);

    const save = useCallback(async () => {
        if (!project || !token || saving) return;
        setSaving(true);
        try {
            const payload = { ...project, updatedAt: new Date().toISOString() };
            await saveCanvasProject(serverUrl, token, payload);
            setProject(payload);
            setDirty(false);
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setSaving(false);
        }
    }, [project, saving, serverUrl, token]);

    useEffect(() => {
        if (!dirty) return;
        const t = setTimeout(() => {
            void save();
        }, 3000);
        return () => clearTimeout(t);
    }, [dirty, save]);

    const centerWorld = useCallback(() => {
        const v = vpRef.current;
        return { x: (-v.tx + 160) / v.k, y: (-v.ty + 240) / v.k };
    }, []);

    const addTextNode = useCallback(() => {
        const p = centerWorld();
        patchNodes((nodes) => [
            ...nodes,
            {
                id: uid("text"),
                type: CanvasNodeType.Text,
                title: `文本 ${nodes.length + 1}`,
                position: p,
                width: 260,
                height: 150,
                metadata: { content: "", fontSize: 14, status: "idle" },
            },
        ]);
    }, [centerWorld, patchNodes]);

    const addImageNode = useCallback(() => {
        const p = centerWorld();
        patchNodes((nodes) => [
            ...nodes,
            {
                id: uid("image"),
                type: CanvasNodeType.Image,
                title: `图片 ${nodes.length + 1}`,
                position: { x: p.x + 40, y: p.y + 40 },
                width: 280,
                height: 280,
                metadata: { status: "idle" },
            },
        ]);
    }, [centerWorld, patchNodes]);

    const deleteNode = useCallback(
        (nodeId: string) => {
            patchNodes((nodes) => nodes.filter((n) => n.id !== nodeId));
            patchConnections((cs) => cs.filter((c) => c.fromNodeId !== nodeId && c.toNodeId !== nodeId));
            setSelected(null);
        },
        [patchConnections, patchNodes],
    );

    const onSelectNode = useCallback(
        (nodeId: string) => {
            if (linking) {
                if (linking !== nodeId) {
                    patchConnections((cs) => [...cs, { id: uid("edge"), fromNodeId: linking, toNodeId: nodeId }]);
                }
                setLinking(null);
                return;
            }
            setSelected(nodeId);
        },
        [linking, patchConnections],
    );

    const selectedNode = selected ? project?.nodes.find((n) => n.id === selected) ?? null : null;

    const setTextContent = useCallback(
        (nodeId: string, content: string) => {
            patchNodes((nodes) => nodes.map((n) => (n.id === nodeId ? { ...n, metadata: { ...n.metadata, content } } : n)));
        },
        [patchNodes],
    );

    const generateIntoImageNode = useCallback(async () => {
        if (!selectedNode || !prompt.trim()) return;
        if (!fitKey) {
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        setGenerating(true);
        try {
            const items = await generateImages({
                fitBaseUrl,
                fitKey,
                prompt: prompt.trim(),
                model: "gpt-image-1",
                size: "1024x1024",
                n: 1,
            });
            const item = items[0];
            const uri = item?.b64_json ? `data:image/png;base64,${item.b64_json}` : item?.url;
            if (!uri) throw new Error("接口没返回图片");
            patchNodes((nodes) =>
                nodes.map((n) =>
                    n.id === selectedNode.id
                        ? {
                              ...n,
                              metadata: { ...n.metadata, status: "success", prompt: prompt.trim(), references: [uri] },
                          }
                        : n,
                ),
            );
            setPrompt("");
        } catch (e) {
            Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setGenerating(false);
        }
    }, [fitBaseUrl, fitKey, patchNodes, prompt, selectedNode]);

    const nodes = project?.nodes ?? [];
    const connections = project?.connections ?? [];

    const centerOf = useCallback(
        (nodeId: string) => {
            const n = nodes.find((x) => x.id === nodeId);
            return n ? { x: n.position.x + n.width / 2, y: n.position.y + n.height / 2 } : null;
        },
        [nodes],
    );

    if (loading) {
        return (
            <View style={styles.center}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.dim}>正在加载画布…</Text>
            </View>
        );
    }
    if (error || !project) {
        return (
            <View style={styles.center}>
                <Text style={styles.title}>打不开这张画布</Text>
                <Text style={styles.dim}>{error ?? "未知原因"}</Text>
            </View>
        );
    }

    return (
        <View style={styles.root}>
            <View style={styles.toolbar}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolRow}>
                    <Pressable style={styles.toolBtn} onPress={addTextNode}>
                        <Text style={styles.toolBtnText}>＋文本</Text>
                    </Pressable>
                    <Pressable style={styles.toolBtn} onPress={addImageNode}>
                        <Text style={styles.toolBtnText}>＋图片</Text>
                    </Pressable>
                    <Pressable
                        style={[styles.toolBtn, linking && styles.toolBtnActive]}
                        onPress={() => setLinking(selected ?? null)}
                    >
                        <Text style={[styles.toolBtnText, linking && styles.toolBtnTextActive]}>
                            {linking ? "取消连线" : "连线"}
                        </Text>
                    </Pressable>
                    <Pressable
                        style={styles.toolBtn}
                        onPress={() => setVp((p) => ({ ...p, k: clamp(p.k * 1.25, MIN_ZOOM, MAX_ZOOM) }))}
                    >
                        <Text style={styles.toolBtnText}>放大</Text>
                    </Pressable>
                    <Pressable
                        style={styles.toolBtn}
                        onPress={() => setVp((p) => ({ ...p, k: clamp(p.k * 0.8, MIN_ZOOM, MAX_ZOOM) }))}
                    >
                        <Text style={styles.toolBtnText}>缩小</Text>
                    </Pressable>
                    <Pressable style={styles.toolBtn} onPress={() => void save()} disabled={saving}>
                        <Text style={styles.toolBtnText}>{saving ? "保存中" : dirty ? "保存*" : "已保存"}</Text>
                    </Pressable>
                </ScrollView>
            </View>

            <View style={styles.stage} {...stagePan.panHandlers}>
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                    {connections.map((c) => {
                        const a = centerOf(c.fromNodeId);
                        const b = centerOf(c.toNodeId);
                        if (!a || !b) return null;
                        return (
                            <Line
                                key={c.id}
                                x1={a.x * vp.k + vp.tx}
                                y1={a.y * vp.k + vp.ty}
                                x2={b.x * vp.k + vp.tx}
                                y2={b.y * vp.k + vp.ty}
                                stroke={colors.accent}
                                strokeOpacity={0.6}
                                strokeWidth={1.8}
                            />
                        );
                    })}
                </Svg>

                {nodes.map((node) => (
                    <NodeBox
                        key={node.id}
                        node={node}
                        baseUrl={serverUrl}
                        scale={vp.k}
                        selected={node.id === selected}
                        screen={{
                            left: node.position.x * vp.k + vp.tx,
                            top: node.position.y * vp.k + vp.ty,
                            width: Math.max(48, node.width * vp.k),
                            height: Math.max(48, node.height * vp.k),
                        }}
                        onSelect={onSelectNode}
                        onLongPress={(nodeId) => {
                            Alert.alert("节点操作", node.title || NODE_LABEL[node.type], [
                                { text: "取消", style: "cancel" },
                                { text: "删除节点", style: "destructive", onPress: () => deleteNode(nodeId) },
                            ]);
                        }}
                        onMove={(nodeId, x, y) =>
                            patchNodes((list) => list.map((n) => (n.id === nodeId ? { ...n, position: { x, y } } : n)))
                        }
                    />
                ))}

                {nodes.length === 0 ? (
                    <View pointerEvents="none" style={styles.emptyOverlay}>
                        <Text style={styles.emptyTitle}>这张画布还没有节点</Text>
                        <Text style={styles.emptyText}>用上面的「＋文本」「＋图片」加节点，单指拖动平移，双指缩放</Text>
                    </View>
                ) : null}
            </View>

            <View style={styles.panel}>
                {selectedNode ? (
                    <>
                        <View style={styles.panelHead}>
                            <Text style={styles.panelTitle} numberOfLines={1}>
                                {selectedNode.title || NODE_LABEL[selectedNode.type]}
                            </Text>
                            <Pressable onPress={() => setSelected(null)} hitSlop={8}>
                                <Text style={styles.panelClose}>收起</Text>
                            </Pressable>
                        </View>

                        {selectedNode.type === CanvasNodeType.Text ? (
                            <TextInput
                                style={styles.nodeInput}
                                value={String(selectedNode.metadata?.content ?? "")}
                                onChangeText={(v) => setTextContent(selectedNode.id, v)}
                                multiline
                                placeholder="写点什么"
                                placeholderTextColor={colors.textFaint}
                            />
                        ) : (
                            <>
                                <TextInput
                                    style={styles.nodeInput}
                                    value={prompt}
                                    onChangeText={setPrompt}
                                    multiline
                                    placeholder="描述要生成的图片"
                                    placeholderTextColor={colors.textFaint}
                                />
                                <Pressable
                                    style={[styles.primaryBtn, generating && styles.btnDisabled]}
                                    onPress={() => void generateIntoImageNode()}
                                    disabled={generating}
                                >
                                    {generating ? (
                                        <ActivityIndicator color={colors.accentText} size="small" />
                                    ) : (
                                        <Text style={styles.primaryBtnText}>在这个节点生成图片</Text>
                                    )}
                                </Pressable>
                            </>
                        )}

                        <View style={styles.panelRow}>
                            <Text style={styles.meta}>
                                {NODE_LABEL[selectedNode.type]} · {Math.round(selectedNode.width)}×
                                {Math.round(selectedNode.height)} · {String(selectedNode.metadata?.status ?? "idle")}
                            </Text>
                            <Pressable onPress={() => deleteNode(selectedNode.id)} hitSlop={8}>
                                <Text style={styles.danger}>删除</Text>
                            </Pressable>
                        </View>
                    </>
                ) : (
                    <Text style={styles.panelHint}>
                        {linking
                            ? "点另一个节点，把线连过去"
                            : `共 ${nodes.length} 节点 · ${connections.length} 连线 · 长按节点可删除`}
                    </Text>
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvasBg },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24 },
    title: { color: colors.text, fontSize: 17, fontWeight: "600" },
    dim: { color: colors.textDim, fontSize: 13, textAlign: "center" },
    toolbar: {
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.borderSoft,
        backgroundColor: colors.bg,
    },
    toolRow: { paddingHorizontal: 10, paddingVertical: 8, gap: 8 },
    toolBtn: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    toolBtnActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
    toolBtnText: { color: colors.text, fontSize: 13, fontWeight: "600" },
    toolBtnTextActive: { color: colors.accent },
    stage: { flex: 1, overflow: "hidden" },
    node: {
        position: "absolute",
        backgroundColor: colors.surface,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        overflow: "hidden",
    },
    nodeImage: { width: "100%", height: "100%" },
    nodeText: { color: colors.text, fontSize: 12, lineHeight: 17, padding: 8 },
    nodePlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6, padding: 8 },
    nodeBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
    nodeBadgeText: { color: "#0b0b0b", fontSize: 10, fontWeight: "700" },
    nodePlaceholderText: { color: colors.textDim, fontSize: 10, textAlign: "center" },
    nodeTag: { position: "absolute", top: 6, left: 6, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
    nodeTagText: { color: "#0b0b0b", fontSize: 9, fontWeight: "700" },
    emptyOverlay: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
    },
    emptyTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
    emptyText: { color: colors.textFaint, fontSize: 12, textAlign: "center", maxWidth: 260 },
    panel: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.borderSoft,
        backgroundColor: colors.bg,
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 24,
        gap: 8,
    },
    panelHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    panelTitle: { color: colors.text, fontSize: 15, fontWeight: "600", flex: 1 },
    panelClose: { color: colors.accent, fontSize: 13 },
    panelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    panelHint: { color: colors.textFaint, fontSize: 12, textAlign: "center", paddingVertical: 6 },
    nodeInput: {
        backgroundColor: colors.surface,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        color: colors.text,
        fontSize: 14,
        paddingHorizontal: 12,
        paddingVertical: 10,
        minHeight: 70,
        textAlignVertical: "top",
    },
    primaryBtn: { backgroundColor: colors.accent, borderRadius: radius.md, paddingVertical: 12, alignItems: "center" },
    btnDisabled: { opacity: 0.6 },
    primaryBtnText: { color: colors.accentText, fontSize: 15, fontWeight: "700" },
    meta: { color: colors.textFaint, fontSize: 11 },
    danger: { color: colors.danger, fontSize: 13, fontWeight: "600" },
});
