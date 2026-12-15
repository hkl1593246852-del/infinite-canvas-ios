import {
    ChevronDown,
    Folder,
    Globe2,
    Image as ImageIcon,
    Layers3,
    Music,
    Search,
    Settings2,
    Type,
    Video as VideoIcon,
    X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View, type GestureResponderEvent } from "react-native";

import { fetchAssets, fetchPrompts, type AssetLibraryItem, type PromptItem } from "../../lib/api-extra";
import { useAppStore } from "../../lib/store";
import { NODE_LABEL, CanvasNodeType, type CanvasNodeData } from "../../lib/types";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

type Tab = "canvas" | "assets" | "prompts";

const TYPE_ICON: Record<string, typeof Type> = {
    [CanvasNodeType.Image]: ImageIcon,
    [CanvasNodeType.Panorama]: Globe2,
    [CanvasNodeType.Director]: Layers3,
    [CanvasNodeType.Video]: VideoIcon,
    [CanvasNodeType.Audio]: Music,
    [CanvasNodeType.Text]: Type,
    [CanvasNodeType.Config]: Settings2,
    [CanvasNodeType.Group]: Folder,
};

const FILTERS: { key: string; label: string }[] = [
    { key: "all", label: "全部" },
    { key: CanvasNodeType.Image, label: "图片" },
    { key: CanvasNodeType.Video, label: "视频" },
    { key: CanvasNodeType.Audio, label: "音频" },
    { key: CanvasNodeType.Panorama, label: "全景" },
    { key: CanvasNodeType.Text, label: "文本" },
];

/** 画布左侧面板：画布 / 资产 / 提示词库（对齐网页端 canvas-side-panel.tsx） */
export function CanvasSidePanel({
    nodes,
    selectedIds,
    resolveImage,
    onLocate,
    onInsertPrompt,
    onInsertAsset,
    onClose,
    width = 300,
    onResize,
    onResizeEnd,
}: {
    nodes: CanvasNodeData[];
    selectedIds: string[];
    resolveImage: (n: CanvasNodeData) => string | null;
    onLocate: (nodeId: string) => void;
    onInsertPrompt?: (text: string) => void;
    onInsertAsset?: (uri: string, title: string) => void;
    onClose: () => void;
    width?: number;
    onResize?: (delta: number) => void;
    onResizeEnd?: () => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const [tab, setTab] = useState<Tab>("canvas");
    const [keyword, setKeyword] = useState("");
    const [filter, setFilter] = useState("all");
    const [prompts, setPrompts] = useState<PromptItem[]>([]);
    const [libraryItems, setLibraryItems] = useState<AssetLibraryItem[]>([]);

    // 拖右边缘调宽度（网页端 PanelResizeHandle 的手机等价物）
    const lastX = useRef(0);
    const onGrant = useCallback((e: GestureResponderEvent) => {
        lastX.current = e.nativeEvent.pageX;
    }, []);
    const onMove = useCallback(
        (e: GestureResponderEvent) => {
            const x = e.nativeEvent.pageX;
            const delta = x - lastX.current;
            lastX.current = x;
            if (delta) onResize?.(delta);
        },
        [onResize],
    );
    const drag = useMemo(
        () => ({
            onStartShouldSetResponder: () => true,
            onResponderTerminationRequest: () => false,
            onResponderGrant: onGrant,
            onResponderMove: onMove,
            onResponderRelease: () => onResizeEnd?.(),
            onResponderTerminate: () => onResizeEnd?.(),
        }),
        [onGrant, onMove, onResizeEnd],
    );

    useEffect(() => {
        if (tab !== "prompts" || prompts.length) return;
        fetchPrompts(serverUrl, { pageSize: 30 })
            .then((res) => setPrompts((res as { items?: PromptItem[] }).items ?? []))
            .catch(() => setPrompts([]));
    }, [prompts.length, serverUrl, tab]);

    useEffect(() => {
        if (tab !== "assets" || libraryItems.length) return;
        fetchAssets(serverUrl, { type: "image", pageSize: 24 })
            .then((res) => setLibraryItems(res.items ?? []))
            .catch(() => setLibraryItems([]));
    }, [libraryItems.length, serverUrl, tab]);

    const rows = useMemo(() => {
        const q = keyword.trim().toLowerCase();
        return nodes.filter((n) => {
            if (filter !== "all" && n.type !== filter) return false;
            if (!q) return true;
            return [n.title, NODE_LABEL[n.type], n.metadata?.content, n.metadata?.prompt]
                .filter(Boolean)
                .join(" ")
                .toLowerCase()
                .includes(q);
        });
    }, [filter, keyword, nodes]);

    const assets = useMemo(
        () => nodes.filter((n) => n.type === CanvasNodeType.Image || n.type === CanvasNodeType.Panorama).filter((n) => resolveImage(n)),
        [nodes, resolveImage],
    );

    const filterLabel = FILTERS.find((f) => f.key === filter)?.label ?? "全部";

    return (
        <View style={[styles.root, { width }]}>
            <View style={styles.tabs}>
                {(
                    [
                        { key: "canvas", label: "画布" },
                        { key: "assets", label: "资产" },
                        { key: "prompts", label: "提示词库" },
                    ] as { key: Tab; label: string }[]
                ).map((t) => {
                    const on = tab === t.key;
                    return (
                        <Pressable key={t.key} onPress={() => setTab(t.key)} style={styles.tabBtn}>
                            <Text style={[styles.tabText, on ? null : { opacity: 0.45 }]}>{t.label}</Text>
                            {on ? <View style={styles.tabUnderline} /> : null}
                        </Pressable>
                    );
                })}
                <View style={{ flex: 1 }} />
                <Pressable onPress={onClose} hitSlop={8} style={styles.closeBtn}>
                    <X size={16} color={c.textDim} strokeWidth={2} />
                </Pressable>
            </View>

            <View style={styles.resizeHandle} {...drag}>
                <View style={styles.resizeBar} />
            </View>

            {tab === "canvas" ? (
                <View style={{ flex: 1 }}>
                    <View style={styles.elHead}>
                        <Text style={styles.elLabel}>画布元素</Text>
                        <Text style={styles.elCount}>{nodes.length}</Text>
                        <Pressable
                            style={styles.filterChip}
                            onPress={() => {
                                const i = FILTERS.findIndex((f) => f.key === filter);
                                setFilter(FILTERS[(i + 1) % FILTERS.length].key);
                            }}
                        >
                            <Text style={styles.filterText}>{filterLabel}</Text>
                            <ChevronDown size={12} color={c.textDim} strokeWidth={2} />
                        </Pressable>
                    </View>

                    <View style={styles.searchWrap}>
                        <Search size={14} color={c.textFaint} strokeWidth={2} />
                        <TextInput
                            value={keyword}
                            onChangeText={setKeyword}
                            placeholder="搜索节点"
                            placeholderTextColor={c.textFaint}
                            style={styles.searchInput}
                        />
                    </View>

                    <ScrollView contentContainerStyle={styles.list}>
                        {rows.length === 0 ? <Text style={styles.empty}>没有匹配的节点</Text> : null}
                        {rows.map((n) => {
                            const uri = resolveImage(n);
                            const Icon = TYPE_ICON[n.type] ?? Type;
                            const on = selectedIds.includes(n.id);
                            return (
                                <Pressable
                                    key={n.id}
                                    onPress={() => onLocate(n.id)}
                                    style={[styles.row, on ? { backgroundColor: c.accentSoft } : null]}
                                >
                                    <View style={styles.rowIcon}>
                                        {uri ? (
                                            <Image source={{ uri }} style={{ width: 40, height: 40 }} />
                                        ) : (
                                            <Icon size={16} color={c.textDim} strokeWidth={1.8} />
                                        )}
                                    </View>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text style={styles.rowTitle} numberOfLines={1}>
                                            {n.title || NODE_LABEL[n.type]}
                                        </Text>
                                        <Text style={styles.rowType}>{NODE_LABEL[n.type]}</Text>
                                    </View>
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                </View>
            ) : null}

            {tab === "assets" ? (
                <ScrollView contentContainerStyle={styles.grid}>
                    {assets.length === 0 && libraryItems.length === 0 ? <Text style={styles.empty}>画布上还没有图片素材</Text> : null}
                    {assets.map((n) => {
                        const uri = resolveImage(n);
                        return (
                            <Pressable key={n.id} onPress={() => onLocate(n.id)} style={styles.gridCell}>
                                {uri ? <Image source={{ uri }} style={styles.gridImg} /> : null}
                                <Text style={styles.gridLabel} numberOfLines={1}>
                                    {n.title || NODE_LABEL[n.type]}
                                </Text>
                            </Pressable>
                        );
                    })}
                    {libraryItems.map((item) => (
                        <Pressable key={item.id} onPress={() => onInsertAsset?.(item.coverUrl || item.url, item.title)} style={styles.gridCell}>
                            {item.coverUrl || item.url ? <Image source={{ uri: item.coverUrl || item.url }} style={styles.gridImg} /> : null}
                            <Text style={styles.gridLabel} numberOfLines={1}>
                                {item.title || "素材"}
                            </Text>
                        </Pressable>
                    ))}
                </ScrollView>
            ) : null}

            {tab === "prompts" ? (
                <ScrollView contentContainerStyle={styles.list}>
                    {prompts.length === 0 ? <Text style={styles.empty}>提示词库是空的</Text> : null}
                    {prompts.map((p) => (
                        <Pressable key={p.id} onPress={() => onInsertPrompt?.(p.prompt)} style={styles.promptRow}>
                            <Text style={styles.rowTitle} numberOfLines={1}>
                                {p.title || "未命名提示词"}
                            </Text>
                            <Text style={styles.promptText} numberOfLines={2}>
                                {p.prompt}
                            </Text>
                        </Pressable>
                    ))}
                </ScrollView>
            ) : null}
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: {
        position: "absolute",
        left: 0,
        top: 0,
        bottom: 0,
        zIndex: 20,
        elevation: 20,
        backgroundColor: c.surface,
        borderRightWidth: 1,
        borderRightColor: c.border,
    },
    resizeHandle: { position: "absolute", right: -6, top: 0, bottom: 0, width: 16, alignItems: "center", justifyContent: "center", zIndex: 30 },
    resizeBar: { width: 3, height: 48, borderRadius: 2, backgroundColor: c.border },
    tabs: { flexDirection: "row", alignItems: "center", gap: 18, paddingHorizontal: 16, paddingTop: 14 },
    tabBtn: { paddingBottom: 6 },
    tabText: { color: c.text, fontSize: font.md, fontWeight: "600" },
    tabUnderline: { position: "absolute", left: 0, right: 0, bottom: 0, height: 2, borderRadius: 1, backgroundColor: c.accent },
    closeBtn: { padding: 4, marginBottom: 6 },
    elHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 10, paddingTop: 4 },
    elLabel: { color: c.textDim, fontSize: font.xs, fontWeight: "500" },
    elCount: { color: c.textFaint, fontSize: font.xs },
    filterChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: radius.sm,
    },
    filterText: { color: c.textDim, fontSize: font.xs },
    searchWrap: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        marginHorizontal: 12,
        marginBottom: 10,
        paddingHorizontal: 10,
        height: 34,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    searchInput: { flex: 1, color: c.text, fontSize: font.sm, padding: 0 },
    list: { paddingHorizontal: 8, paddingBottom: 24, gap: 6 },
    empty: { color: c.textFaint, fontSize: font.xs, padding: gap.md },
    row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, paddingHorizontal: 8, borderRadius: radius.sm },
    rowIcon: {
        width: 40,
        height: 40,
        borderRadius: 6,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.surfaceAlt,
    },
    rowTitle: { color: c.text, fontSize: font.sm, fontWeight: "500" },
    rowType: { color: c.textFaint, fontSize: 11, marginTop: 1 },
    grid: { flexDirection: "row", flexWrap: "wrap", padding: 12, gap: 8 },
    gridCell: { width: 128, gap: 4 },
    gridImg: { width: 128, height: 96, borderRadius: radius.sm, backgroundColor: c.surfaceAlt },
    gridLabel: { color: c.textDim, fontSize: 10 },
    promptRow: { paddingVertical: 8, paddingHorizontal: 8, gap: 2, borderBottomWidth: 1, borderBottomColor: c.borderSoft },
    promptText: { color: c.textFaint, fontSize: 11, lineHeight: 15 },
}));
