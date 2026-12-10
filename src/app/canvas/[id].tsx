import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useNavigation } from "expo-router";
import {
    ActivityIndicator,
    Image,
    PanResponder,
    Pressable,
    StyleSheet,
    Text,
    View,
} from "react-native";
import Svg, { Line } from "react-native-svg";

import { listCanvasProjects, storageUrl } from "../../lib/api";
import { useAppStore } from "../../lib/store";
import { colors, radius } from "../../lib/theme";
import { CanvasNodeType, NODE_LABEL, type CanvasNodeData, type CanvasProject } from "../../lib/types";

type Viewport = { tx: number; ty: number; k: number };

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;

function clamp(v: number, min: number, max: number) {
    return Math.min(max, Math.max(min, v));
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
        case CanvasNodeType.Config:
            return "#a8a29e";
        default:
            return colors.border;
    }
}

export default function CanvasScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const navigation = useNavigation();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);

    const [project, setProject] = useState<CanvasProject | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [vp, setVp] = useState<Viewport>({ tx: 0, ty: 0, k: 0.7 });
    const [selected, setSelected] = useState<string | null>(null);

    const vpRef = useRef(vp);
    vpRef.current = vp;
    const gesture = useRef({ startTx: 0, startTy: 0, startK: 1, pinchDistance: 0, moved: false });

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
                    setProject(found);
                    setVp((prev) => ({
                        tx: prev.tx,
                        ty: prev.ty,
                        k: found.nodes.length > 6 ? 0.5 : 0.8,
                    }));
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

    const panResponder = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => false,
                onMoveShouldSetPanResponder: (_, g) =>
                    Math.abs(g.dx) + Math.abs(g.dy) > 6 || g.numberActiveTouches >= 2,
                onPanResponderGrant: () => {
                    gesture.current.startTx = vpRef.current.tx;
                    gesture.current.startTy = vpRef.current.ty;
                    gesture.current.startK = vpRef.current.k;
                    gesture.current.pinchDistance = 0;
                    gesture.current.moved = false;
                },
                onPanResponderMove: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    if (touches.length >= 2) {
                        gesture.current.moved = true;
                        const dx = touches[0].pageX - touches[1].pageX;
                        const dy = touches[0].pageY - touches[1].pageY;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (gesture.current.pinchDistance > 0) {
                            const ratio = dist / gesture.current.pinchDistance;
                            const nextK = clamp(vpRef.current.k * ratio, MIN_ZOOM, MAX_ZOOM);
                            setVp((prev) => ({ ...prev, k: nextK }));
                        }
                        gesture.current.pinchDistance = dist;
                        return;
                    }
                    gesture.current.moved = true;
                    setVp((prev) => ({
                        ...prev,
                        tx: gesture.current.startTx + g.dx,
                        ty: gesture.current.startTy + g.dy,
                    }));
                },
                onPanResponderRelease: () => {
                    gesture.current.pinchDistance = 0;
                },
                onPanResponderTerminate: () => {
                    gesture.current.pinchDistance = 0;
                },
            }),
        [],
    );

    const nodes = project?.nodes ?? [];
    const connections = project?.connections ?? [];

    const bounds = useMemo(() => {
        if (!nodes.length) return null;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of nodes) {
            minX = Math.min(minX, n.position.x);
            minY = Math.min(minY, n.position.y);
            maxX = Math.max(maxX, n.position.x + n.width);
            maxY = Math.max(maxY, n.position.y + n.height);
        }
        return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
    }, [nodes]);

    const fitView = useCallback(() => {
        if (!bounds) return;
        setVp({ tx: -bounds.minX * 0.6 + 24, ty: -bounds.minY * 0.6 + 24, k: 0.6 });
    }, [bounds]);

    const zoomBy = useCallback((factor: number) => {
        setVp((prev) => ({ ...prev, k: clamp(prev.k * factor, MIN_ZOOM, MAX_ZOOM) }));
    }, []);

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
                <Text style={styles.toolbarText}>
                    {nodes.length} 节点 · {connections.length} 连线 · {Math.round(vp.k * 100)}%
                </Text>
                <View style={styles.toolbarActions}>
                    <Pressable style={styles.toolBtn} onPress={() => zoomBy(0.8)}>
                        <Text style={styles.toolBtnText}>−</Text>
                    </Pressable>
                    <Pressable style={styles.toolBtn} onPress={() => zoomBy(1.25)}>
                        <Text style={styles.toolBtnText}>＋</Text>
                    </Pressable>
                    <Pressable style={styles.toolBtn} onPress={fitView}>
                        <Text style={styles.toolBtnText}>适配</Text>
                    </Pressable>
                </View>
            </View>

            <View style={styles.stage} {...panResponder.panHandlers}>
                <View style={StyleSheet.absoluteFill}>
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
                        const w = Math.max(40, node.width * vp.k);
                        const h = Math.max(40, node.height * vp.k);
                        const uri = nodeImageUri(node, serverUrl);
                        const isSelected = node.id === selected;
                        const accent = nodeAccent(node.type);
                        return (
                            <Pressable
                                key={node.id}
                                onPress={() => setSelected(node.id)}
                                style={[
                                    styles.node,
                                    { left, top, width: w, height: h },
                                    isSelected && { borderColor: colors.accent, borderWidth: 2 },
                                ]}
                            >
                                {node.type === CanvasNodeType.Image && uri ? (
                                    <Image source={{ uri }} style={styles.nodeImage} resizeMode="cover" />
                                ) : node.type === CanvasNodeType.Text ? (
                                    <Text style={styles.nodeText} numberOfLines={6}>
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
                                <View style={[styles.nodeTag, { backgroundColor: accent }]}>
                                    <Text style={styles.nodeTagText} numberOfLines={1}>
                                        {NODE_LABEL[node.type] ?? node.type}
                                    </Text>
                                </View>
                            </Pressable>
                        );
                    })}
                </View>
            </View>

            <View style={styles.detail}>
                {selectedNode ? (
                    <>
                        <Text style={styles.detailTitle} numberOfLines={1}>
                            {selectedNode.title || NODE_LABEL[selectedNode.type]}
                        </Text>
                        <Text style={styles.detailMeta} numberOfLines={1}>
                            {NODE_LABEL[selectedNode.type] ?? selectedNode.type} · {Math.round(selectedNode.width)}×
                            {Math.round(selectedNode.height)} · 状态 {String(selectedNode.metadata?.status ?? "idle")}
                        </Text>
                        {selectedNode.metadata?.prompt ? (
                            <Text style={styles.detailPrompt} numberOfLines={3}>
                                {String(selectedNode.metadata.prompt)}
                            </Text>
                        ) : null}
                        <Pressable style={styles.detailClose} onPress={() => setSelected(null)}>
                            <Text style={styles.detailCloseText}>收起</Text>
                        </Pressable>
                    </>
                ) : (
                    <Text style={styles.detailHint}>
                        单指拖动平移，双指捏合缩放，点节点看详情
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
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.borderSoft,
        backgroundColor: colors.bg,
    },
    toolbarText: { color: colors.textFaint, fontSize: 11 },
    toolbarActions: { flexDirection: "row", gap: 8 },
    toolBtn: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    toolBtnText: { color: colors.text, fontSize: 13, fontWeight: "600" },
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
    nodeTag: {
        position: "absolute",
        top: 6,
        left: 6,
        borderRadius: 5,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    nodeTagText: { color: "#0b0b0b", fontSize: 9, fontWeight: "700" },
    detail: {
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.borderSoft,
        backgroundColor: colors.bg,
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 26,
        gap: 4,
    },
    detailTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
    detailMeta: { color: colors.textFaint, fontSize: 11 },
    detailPrompt: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
    detailClose: { position: "absolute", right: 16, top: 14, padding: 4 },
    detailCloseText: { color: colors.accent, fontSize: 13 },
    detailHint: { color: colors.textFaint, fontSize: 12, textAlign: "center" },
});
