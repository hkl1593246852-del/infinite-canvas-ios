import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useNavigation } from "expo-router";
import {
    ActivityIndicator,
    Alert,
    Image,
    Modal,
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
import { CanvasNodeType, NODE_LABEL, type CanvasNodeData, type CanvasProject } from "../../lib/types";

type Viewport = { tx: number; ty: number; k: number };

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;

function clamp(v: number, min: number, max: number) {
    return Math.min(max, Math.max(min, v));
}

function makeId(prefix: string) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function nodeImageUri(node: CanvasNodeData, baseUrl: string): string | null {
    const meta = node.metadata ?? {};
    const fromRefs = Array.isArray(meta.references) ? meta.references[0] : undefined;
    if (typeof fromRefs === "string" && (fromRefs.startsWith("http") || fromRefs.startsWith("data:"))) {
        return fromRefs;
    }
    if (typeof meta.storageKey === "string" && meta.storageKey) {
        return storageUrl(baseUrl, meta.storageKey);
    }
    return null;
}

function nodeAccent(type: CanvasNodeType) {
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
            return "#a8a29e";
    }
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
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [vp, setVp] = useState<Viewport>({ tx: 40, ty: 60, k: 0.75 });
    const [selected, setSelected] = useState<string | null>(null);

    const [genOpen, setGenOpen] = useState(false);
    const [genPrompt, setGenPrompt] = useState("");
    const [genBusy, setGenBusy] = useState(false);
    const [genError, setGenError] = useState<string | null>(null);

    const vpRef = useRef(vp);
    vpRef.current = vp;
    const gesture = useRef({ startTx: 0, startTy: 0, pinch: 0 });
    const dragRef = useRef({ nodeId: "", startX: 0, startY: 0, originX: 0, originY: 0 });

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
                    setError("服务器上找不到这张画布");
                } else {
                    setProject(found);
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
                onMoveShouldSetPanResponder: (_, g) =>
                    Math.abs(g.dx) + Math.abs(g.dy) > 8 || g.numberActiveTouches >= 2,
                onPanResponderGrant: () => {
                    gesture.current.startTx = vpRef.current.tx;
                    gesture.current.startTy = vpRef.current.ty;
                    gesture.current.pinch = 0;
                },
                onPanResponderMove: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    if (touches.length >= 2) {
                        const dx = touches[0].pageX - touches[1].pageX;
                        const dy = touches[0].pageY - touches[1].pageY;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (gesture.current.pinch > 0) {
                            const ratio = dist / gesture.current.pinch;
                            setVp((prev) => ({ ...prev, k: clamp(prev.k * ratio, MIN_ZOOM, MAX_ZOOM) }));
                        }
                        gesture.current.pinch = dist;
                        return;
                    }
                    setVp((prev) => ({
                        ...prev,
                        tx: gesture.current.startTx + g.dx,
                        ty: gesture.current.startTy + g.dy,
                    }));
                },
                onPanResponderRelease: () => {
                    gesture.current.pinch = 0;
                },
            }),
        [],
    );

    const nodes = project?.nodes ?? [];
    const connections = project?.connections ?? [];

    const patchProject = useCallback((patch: Partial<CanvasProject>) => {
        setProject((prev) => (prev ? { ...prev, ...patch, updatedAt: new Date().toISOString() } : prev));
        setDirty(true);
    }, []);

    const updateNode = useCallback(
        (nodeId: string, patch: Partial<CanvasNodeData>) => {
            setProject((prev) => {
                if (!prev) return prev;
                return {
                    ...prev,
                    updatedAt: new Date().toISOString(),
                    nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
                };
            });
            setDirty(true);
        },
        [],
    );

    const save = useCallback(
        async (silent = false) => {
            if (!project || !token) return;
            setSaving(true);
            try {
                const payload = { ...project, updatedAt: new Date().toISOString() };
                await saveCanvasProject(serverUrl, token, payload);
                setDirty(false);
                if (!silent) Alert.alert("已保存", "画布已写回服务器，其他设备刷新就能看到。");
            } catch (e) {
                Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
            } finally {
                setSaving(false);
            }
        },
        [project, serverUrl, token],
    );

    const addTextNode = useCallback(() => {
        if (!project) return;
        const node: CanvasNodeData = {
            id: makeId("node"),
            type: CanvasNodeType.Text,
            title: "文本",
            position: { x: -vp.tx / vp.k + 40, y: -vp.ty / vp.k + 80 },
            width: 260,
            height: 120,
            metadata: { content: "", status: "idle" },
        };
        patchProject({ nodes: [...project.nodes, node] });
        setSelected(node.id);
    }, [patchProject, project, vp.k, vp.tx, vp.ty]);

    const runGenerate = useCallback(async () => {
        if (!project) return;
        if (!genPrompt.trim()) {
            setGenError("先写提示词");
            return;
        }
        if (!fitKey) {
            setGenError("还没配 GouGouAPI 令牌，去设置里填");
            return;
        }
        setGenBusy(true);
        setGenError(null);
        try {
            const items = await generateImages({
                fitBaseUrl,
                fitKey,
                prompt: genPrompt.trim(),
                model: "gpt-image-1",
                size: "1024x1024",
                n: 1,
            });
            const first = items[0];
            const uri = first?.b64_json ? `data:image/png;base64,${first.b64_json}` : first?.url;
            if (!uri) throw new Error("接口没返回图片");
            const node: CanvasNodeData = {
                id: makeId("node"),
                type: CanvasNodeType.Image,
                title: genPrompt.trim().slice(0, 24) || "图片",
                position: { x: -vp.tx / vp.k + 320, y: -vp.ty / vp.k + 80 },
                width: 320,
                height: 320,
                metadata: {
                    status: "success",
                    prompt: genPrompt.trim(),
                    model: "gpt-image-1",
                    references: [uri],
                    naturalWidth: 1024,
                    naturalHeight: 1024,
                },
            };
            patchProject({ nodes: [...project.nodes, node] });
            setSelected(node.id);
            setGenOpen(false);
            setGenPrompt("");
        } catch (e) {
            setGenError(e instanceof Error ? e.message : "生成失败");
        } finally {
            setGenBusy(false);
        }
    }, [fitBaseUrl, fitKey, genPrompt, patchProject, project, vp.k, vp.tx, vp.ty]);

    const removeNode = useCallback(
        (nodeId: string) => {
            if (!project) return;
            patchProject({
                nodes: project.nodes.filter((n) => n.id !== nodeId),
                connections: project.connections.filter((c) => c.fromNodeId !== nodeId && c.toNodeId !== nodeId),
            });
            setSelected(null);
        },
        [patchProject, project],
    );

    const nodeCenter = useCallback(
        (nodeId: string) => {
            const n = nodes.find((item) => item.id === nodeId);
            if (!n) return null;
            return { x: n.position.x + n.width / 2, y: n.position.y + n.height / 2 };
        },
        [nodes],
    );

    const selectedNode = selected ? nodes.find((n) => n.id === selected) ?? null : null;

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
                <View style={styles.toolRow}>
                    <Pressable style={styles.toolBtn} onPress={addTextNode}>
                        <Text style={styles.toolBtnText}>＋文本</Text>
                    </Pressable>
                    <Pressable style={styles.toolBtn} onPress={() => setGenOpen(true)}>
                        <Text style={styles.toolBtnText}>生成图片</Text>
                    </Pressable>
                    <Pressable
                        style={[styles.toolBtn, styles.saveBtn, dirty && styles.saveBtnActive]}
                        onPress={() => void save()}
                        disabled={saving}
                    >
                        {saving ? (
                            <ActivityIndicator size="small" color={colors.accentText} />
                        ) : (
                            <Text style={styles.toolBtnText}>{dirty ? "保存*" : "已保存"}</Text>
                        )}
                    </Pressable>
                </View>
                <Text style={styles.toolMeta}>
                    {nodes.length} 节点 · {connections.length} 连线 · {Math.round(vp.k * 100)}%
                </Text>
            </View>

            <View style={styles.stage} {...stagePan.panHandlers}>
                <Svg style={StyleSheet.absoluteFill}>
                    {connections.map((c) => {
                        const a = nodeCenter(c.fromNodeId);
                        const b = nodeCenter(c.toNodeId);
                        if (!a || !b) return null;
                        return (
                            <Line
                                key={c.id}
                                x1={a.x * vp.k + vp.tx}
                                y1={a.y * vp.k + vp.ty}
                                x2={b.x * vp.k + vp.tx}
                                y2={b.y * vp.k + vp.ty}
                                stroke={colors.accent}
                                strokeOpacity={0.55}
                                strokeWidth={1.6}
                            />
                        );
                    })}
                </Svg>

                {nodes.map((node) => {
                    const left = node.position.x * vp.k + vp.tx;
                    const top = node.position.y * vp.k + vp.ty;
                    const w = Math.max(50, node.width * vp.k);
                    const h = Math.max(50, node.height * vp.k);
                    const uri = nodeImageUri(node, serverUrl);
                    const isSelected = node.id === selected;
                    const accent = nodeAccent(node.type);

                    const drag = PanResponder.create({
                        onStartShouldSetPanResponder: () => false,
                        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 6,
                        onPanResponderGrant: () => {
                            dragRef.current = {
                                nodeId: node.id,
                                originX: node.position.x,
                                originY: node.position.y,
                                startX: 0,
                                startY: 0,
                            };
                        },
                        onPanResponderMove: (_, g) => {
                            updateNode(node.id, {
                                position: {
                                    x: dragRef.current.originX + g.dx / vpRef.current.k,
                                    y: dragRef.current.originY + g.dy / vpRef.current.k,
                                },
                            });
                        },
                    });

                    return (
                        <View
                            key={node.id}
                            style={[
                                styles.node,
                                { left, top, width: w, height: h },
                                isSelected && { borderColor: colors.accent, borderWidth: 2 },
                            ]}
                            {...drag.panHandlers}
                        >
                            <Pressable style={{ flex: 1 }} onPress={() => setSelected(node.id)}>
                                {node.type === CanvasNodeType.Image && uri ? (
                                    <Image source={{ uri }} style={styles.nodeImage} resizeMode="cover" />
                                ) : node.type === CanvasNodeType.Text ? (
                                    <TextInput
                                        style={styles.nodeInput}
                                        value={String(node.metadata?.content ?? "")}
                                        onChangeText={(text) =>
                                            updateNode(node.id, {
                                                metadata: { ...(node.metadata ?? {}), content: text },
                                            })
                                        }
                                        multiline
                                        placeholder="输入文本"
                                        placeholderTextColor={colors.textFaint}
                                    />
                                ) : (
                                    <View style={styles.nodePlaceholder}>
                                        <Text style={styles.nodePlaceholderText}>空图片节点</Text>
                                    </View>
                                )}
                            </Pressable>
                            <View style={[styles.nodeTag, { backgroundColor: accent }]}>
                                <Text style={styles.nodeTagText}>{NODE_LABEL[node.type] ?? node.type}</Text>
                            </View>
                        </View>
                    );
                })}

                {!nodes.length ? (
                    <View style={styles.emptyStage} pointerEvents="none">
                        <Text style={styles.dim}>这张画布还没有节点</Text>
                        <Text style={styles.dim}>用上面「＋文本」或「生成图片」放第一个</Text>
                    </View>
                ) : null}
            </View>

            <View style={styles.detail}>
                {selectedNode ? (
                    <View style={{ gap: 4 }}>
                        <Text style={styles.detailTitle} numberOfLines={1}>
                            {selectedNode.title || NODE_LABEL[selectedNode.type]}
                        </Text>
                        <Text style={styles.detailMeta} numberOfLines={1}>
                            {NODE_LABEL[selectedNode.type]} · {Math.round(selectedNode.width)}×
                            {Math.round(selectedNode.height)}
                        </Text>
                        <View style={styles.detailRow}>
                            <Pressable
                                style={styles.smallBtn}
                                onPress={() =>
                                    updateNode(selectedNode.id, {
                                        width: selectedNode.width * 1.2,
                                        height: selectedNode.height * 1.2,
                                    })
                                }
                            >
                                <Text style={styles.smallBtnText}>放大</Text>
                            </Pressable>
                            <Pressable
                                style={styles.smallBtn}
                                onPress={() =>
                                    updateNode(selectedNode.id, {
                                        width: Math.max(80, selectedNode.width / 1.2),
                                        height: Math.max(80, selectedNode.height / 1.2),
                                    })
                                }
                            >
                                <Text style={styles.smallBtnText}>缩小</Text>
                            </Pressable>
                            <Pressable style={styles.smallBtn} onPress={() => setSelected(null)}>
                                <Text style={styles.smallBtnText}>取消选中</Text>
                            </Pressable>
                            <Pressable style={[styles.smallBtn, styles.dangerBtn]} onPress={() => removeNode(selectedNode.id)}>
                                <Text style={[styles.smallBtnText, { color: colors.danger }]}>删除</Text>
                            </Pressable>
                        </View>
                    </View>
                ) : (
                    <Text style={styles.detailHint}>单指拖画布，双指缩放，拖节点移动，点节点选中</Text>
                )}
            </View>

            <Modal visible={genOpen} animationType="slide" transparent onRequestClose={() => setGenOpen(false)}>
                <View style={styles.modalMask}>
                    <ScrollView contentContainerStyle={styles.modalCard} keyboardShouldPersistTaps="handled">
                        <Text style={styles.modalTitle}>生成图片并插入画布</Text>
                        <TextInput
                            style={styles.modalInput}
                            value={genPrompt}
                            onChangeText={setGenPrompt}
                            multiline
                            placeholder="描述画面：主体、风格、构图、光线"
                            placeholderTextColor={colors.textFaint}
                        />
                        <Text style={styles.hint}>
                            令牌{fitKey ? "已配置" : "未配置"}，图片由手机直连 GouGouAPI 生成后写入节点。
                        </Text>
                        {genError ? <Text style={styles.error}>{genError}</Text> : null}
                        <Pressable style={styles.primaryBtn} onPress={() => void runGenerate()} disabled={genBusy}>
                            {genBusy ? (
                                <ActivityIndicator color={colors.accentText} />
                            ) : (
                                <Text style={styles.primaryBtnText}>生成并插入</Text>
                            )}
                        </Pressable>
                        <Pressable style={styles.ghostBtn} onPress={() => setGenOpen(false)}>
                            <Text style={styles.ghostBtnText}>关闭</Text>
                        </Pressable>
                    </ScrollView>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.canvasBg },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24 },
    title: { color: colors.text, fontSize: 17, fontWeight: "600" },
    dim: { color: colors.textDim, fontSize: 13, textAlign: "center" },
    toolbar: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.borderSoft,
        backgroundColor: colors.bg,
        gap: 6,
    },
    toolRow: { flexDirection: "row", gap: 8 },
    toolBtn: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    toolBtnText: { color: colors.text, fontSize: 13, fontWeight: "600" },
    saveBtn: { backgroundColor: colors.surfaceAlt },
    saveBtnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
    toolMeta: { color: colors.textFaint, fontSize: 11 },
    stage: { flex: 1, overflow: "hidden" },
    emptyStage: { position: "absolute", top: "42%", left: 0, right: 0, alignItems: "center", gap: 4 },
    node: {
        position: "absolute",
        backgroundColor: colors.surface,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        overflow: "hidden",
    },
    nodeImage: { width: "100%", height: "100%" },
    nodeInput: { flex: 1, color: colors.text, fontSize: 12, lineHeight: 17, padding: 8, textAlignVertical: "top" },
    nodePlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
    nodePlaceholderText: { color: colors.textFaint, fontSize: 11 },
    nodeTag: { position: "absolute", top: 6, left: 6, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
    nodeTagText: { color: "#0b0b0b", fontSize: 9, fontWeight: "700" },
    detail: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.borderSoft,
        backgroundColor: colors.bg,
        paddingHorizontal: 14,
        paddingTop: 10,
        paddingBottom: 24,
        gap: 4,
    },
    detailTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
    detailMeta: { color: colors.textFaint, fontSize: 11 },
    detailRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
    smallBtn: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    smallBtnText: { color: colors.text, fontSize: 12 },
    dangerBtn: { borderColor: "rgba(220,68,70,0.5)" },
    detailHint: { color: colors.textFaint, fontSize: 12, textAlign: "center" },
    modalMask: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
    modalCard: {
        backgroundColor: colors.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        padding: 18,
        paddingBottom: 36,
        gap: 10,
    },
    modalTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
    modalInput: {
        backgroundColor: colors.bg,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        color: colors.text,
        fontSize: 14,
        paddingHorizontal: 12,
        paddingVertical: 10,
        minHeight: 88,
        textAlignVertical: "top",
    },
    hint: { color: colors.textFaint, fontSize: 11, lineHeight: 17 },
    error: { color: colors.danger, fontSize: 12 },
    primaryBtn: {
        marginTop: 4,
        backgroundColor: colors.accent,
        borderRadius: radius.md,
        paddingVertical: 13,
        alignItems: "center",
    },
    primaryBtnText: { color: colors.accentText, fontSize: 15, fontWeight: "700" },
    ghostBtn: { alignItems: "center", paddingVertical: 10 },
    ghostBtnText: { color: colors.textDim, fontSize: 14 },
});
