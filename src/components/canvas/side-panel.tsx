import { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { NODE_LABEL, type CanvasNodeData } from "../../lib/types";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

type Tab = "canvas" | "assets";

/** 左侧面板：元素计数、搜索、节点卡片列表（对齐网页端左栏） */
export function CanvasSidePanel({
    nodes,
    onLocate,
    onPickType,
    resolveImage,
    onClose,
}: {
    nodes: CanvasNodeData[];
    onLocate: (id: string) => void;
    onPickType: (type: "image" | "video" | "audio" | "text" | "panorama") => void;
    resolveImage: (n: CanvasNodeData) => string | null;
    onClose: () => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const [tab, setTab] = useState<Tab>("canvas");
    const [keyword, setKeyword] = useState("");

    const filtered = useMemo(() => {
        const k = keyword.trim().toLowerCase();
        if (!k) return nodes;
        return nodes.filter((n) => (n.title ?? "").toLowerCase().includes(k) || (NODE_LABEL[n.type] ?? "").includes(k));
    }, [keyword, nodes]);

    const counts = useMemo(() => {
        const map: Record<string, number> = {};
        nodes.forEach((n) => {
            map[n.type] = (map[n.type] ?? 0) + 1;
        });
        return map;
    }, [nodes]);

    return (
        <View style={styles.root}>
            <View style={styles.tabs}>
                <Pressable onPress={() => setTab("canvas")} style={[styles.tab, tab === "canvas" && styles.tabActive]}>
                    <Text style={[styles.tabText, tab === "canvas" && styles.tabTextActive]}>画布</Text>
                </Pressable>
                <Pressable onPress={() => setTab("assets")} style={[styles.tab, tab === "assets" && styles.tabActive]}>
                    <Text style={[styles.tabText, tab === "assets" && styles.tabTextActive]}>资产</Text>
                </Pressable>
                <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={8}>
                    <Text style={styles.closeText}>‹</Text>
                </Pressable>
            </View>

            <View style={styles.countRow}>
                <Text style={styles.count}>画布元素 {nodes.length}</Text>
                <Text style={styles.count}>全部 ⌄</Text>
            </View>

            <View style={styles.searchBox}>
                <Text style={styles.searchIcon}>⌕</Text>
                <TextInput
                    value={keyword}
                    onChangeText={setKeyword}
                    placeholder="搜索节点"
                    placeholderTextColor={c.textFaint}
                    style={styles.searchInput}
                />
            </View>

            {tab === "assets" ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeRow}>
                    {(["image", "video", "audio", "text", "panorama"] as const).map((t) => (
                        <Pressable key={t} onPress={() => onPickType(t)} style={styles.typeChip}>
                            <Text style={styles.typeChipText}>
                                {NODE_LABEL[t as keyof typeof NODE_LABEL] ?? t}
                                {counts[t] ? ` · ${counts[t]}` : ""}
                            </Text>
                        </Pressable>
                    ))}
                </ScrollView>
            ) : null}

            <ScrollView contentContainerStyle={{ paddingBottom: gap.xl }}>
                {filtered.length === 0 ? (
                    <Text style={styles.empty}>画布暂无节点</Text>
                ) : (
                    filtered.map((n) => {
                        const uri = resolveImage(n);
                        const glyph =
                            n.type === "image"
                                ? "▣"
                                : n.type === "video"
                                  ? "▶"
                                  : n.type === "audio"
                                    ? "♪"
                                    : n.type === "panorama"
                                      ? "◍"
                                      : "T";
                        return (
                            <Pressable
                                key={n.id}
                                style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                                onPress={() => onLocate(n.id)}
                            >
                                {uri ? (
                                    <Image source={{ uri }} style={styles.iconBox} />
                                ) : (
                                    <View style={styles.iconBox}>
                                        <Text style={styles.iconGlyph}>{glyph}</Text>
                                    </View>
                                )}
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.cardTitle} numberOfLines={1}>
                                        {n.title || NODE_LABEL[n.type]}
                                    </Text>
                                    <Text style={styles.cardMeta}>{NODE_LABEL[n.type]}</Text>
                                </View>
                            </Pressable>
                        );
                    })
                )}
            </ScrollView>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: {
        width: 248,
        backgroundColor: c.surface,
        borderRightWidth: 1,
        borderRightColor: c.border,
        paddingTop: gap.sm,
        paddingHorizontal: gap.sm,
        gap: gap.sm,
    },
    tabs: { flexDirection: "row", alignItems: "center", gap: gap.md, paddingHorizontal: 2 },
    tab: { paddingVertical: 4 },
    tabActive: { borderBottomWidth: 2, borderBottomColor: c.accent },
    tabText: { color: c.textDim, fontSize: font.md, fontWeight: "600" },
    tabTextActive: { color: c.text },
    closeBtn: { marginLeft: "auto", padding: 4 },
    closeText: { color: c.textDim, fontSize: font.lg },
    countRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2 },
    count: { color: c.textFaint, fontSize: font.xs },
    searchBox: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.xs,
        backgroundColor: c.bg,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        paddingHorizontal: gap.sm,
        paddingVertical: 6,
    },
    searchIcon: { color: c.textFaint, fontSize: font.sm },
    searchInput: { flex: 1, color: c.text, fontSize: font.sm, padding: 0 },
    typeRow: { gap: gap.sm, paddingVertical: 2 },
    typeChip: {
        paddingHorizontal: gap.sm,
        paddingVertical: 5,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    typeChipText: { color: c.textDim, fontSize: font.xs },
    empty: { color: c.textFaint, fontSize: font.sm, paddingVertical: gap.xl, textAlign: "center" },
    card: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.md,
        paddingVertical: gap.sm,
        paddingHorizontal: gap.sm,
        borderRadius: radius.md,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.borderSoft,
        marginBottom: 6,
    },
    cardPressed: { borderColor: c.info },
    iconBox: {
        width: 36,
        height: 36,
        borderRadius: radius.sm,
        backgroundColor: c.surface,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: c.border,
    },
    iconGlyph: { color: c.textDim, fontSize: font.lg },
    cardTitle: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    cardMeta: { color: c.textFaint, fontSize: font.xs, marginTop: 2 },
}));
