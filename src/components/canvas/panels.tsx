import { useMemo, useState } from "react";
import { FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NODE_LABEL, type CanvasNodeData } from "../../lib/types";
import { radius, makeStyles, useColors, gap, font } from "../../lib/theme";

function thumb(node: CanvasNodeData, resolve: (n: CanvasNodeData) => string | null) {
    return resolve(node);
}

function metaLine(node: CanvasNodeData) {
    const meta = node.metadata ?? {};
    const parts: string[] = [];
    if (typeof meta.durationMs === "number" && meta.durationMs > 0) {
        const s = Math.round(meta.durationMs / 1000);
        parts.push(`00:${String(s % 60).padStart(2, "0")}`);
    }
    if (typeof meta.mediaDurationMs === "number" && meta.mediaDurationMs > 0) {
        const s = Math.round(meta.mediaDurationMs / 1000);
        parts.push(`00:${String(s % 60).padStart(2, "0")}`);
    }
    if (meta.naturalWidth && meta.naturalHeight) parts.push(`${meta.naturalWidth}x${meta.naturalHeight}`);
    if (!parts.length) parts.push(NODE_LABEL[node.type] ?? node.type);
    return parts.join(" · ");
}

/** 图四：全屏「所有节点」抽屉 */
export function NodeListDrawer({
    visible,
    nodes,
    onClose,
    onLocate,
    resolveImage,
}: {
    visible: boolean;
    nodes: CanvasNodeData[];
    onClose: () => void;
    onLocate: (nodeId: string) => void;
    resolveImage: (node: CanvasNodeData) => string | null;
}) {
    const styles = useStyles();
    const c = useColors();
    const insets = useSafeAreaInsets();
    const [keyword, setKeyword] = useState("");

    const filtered = useMemo(() => {
        const k = keyword.trim().toLowerCase();
        if (!k) return nodes;
        return nodes.filter(
            (n) => (n.title ?? "").toLowerCase().includes(k) || (NODE_LABEL[n.type] ?? "").toLowerCase().includes(k),
        );
    }, [keyword, nodes]);

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            <View style={[styles.drawer, { paddingTop: insets.top + 8 }]}>
                <View style={styles.drawerHead}>
                    <Pressable onPress={onClose} style={styles.roundBtn} hitSlop={8}>
                        <Text style={styles.roundBtnText}>×</Text>
                    </Pressable>
                    <Text style={styles.drawerTitle}>所有节点</Text>
                    <View style={{ width: 36 }} />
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

                <Text style={styles.groupLabel}>未分组</Text>

                <FlatList
                    data={filtered}
                    keyExtractor={(n) => n.id}
                    contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
                    renderItem={({ item }) => {
                        const uri = thumb(item, resolveImage);
                        return (
                            <Pressable
                                style={({ pressed }) => [styles.nodeRow, pressed && { backgroundColor: c.surfaceAlt }]}
                                onPress={() => {
                                    onLocate(item.id);
                                    onClose();
                                }}
                            >
                                {uri ? (
                                    <Image source={{ uri }} style={styles.nodeThumb} />
                                ) : (
                                    <View style={[styles.nodeThumb, styles.nodeThumbEmpty]}>
                                        <Text style={styles.nodeThumbText}>{NODE_LABEL[item.type]?.[0] ?? "N"}</Text>
                                    </View>
                                )}
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.nodeTitle} numberOfLines={1}>
                                        {item.title || NODE_LABEL[item.type]}
                                    </Text>
                                    <Text style={styles.nodeMeta}>{metaLine(item)}</Text>
                                </View>
                                <Text style={styles.locate}>◎</Text>
                            </Pressable>
                        );
                    }}
                    ListEmptyComponent={
                        <Text style={{ color: c.textFaint, fontSize: 12, padding: 16 }}>没有匹配的节点</Text>
                    }
                />
            </View>
        </Modal>
    );
}

const SIZES = ["自动", "1:1", "16:9", "9:16", "3:4", "4:3"];

/** 图七：提示词面板 */
export function PromptSheet({
    visible,
    onClose,
    onSubmit,
    busy,
    credits,
    references,
    mode,
    onModeChange,
    model,
    models,
    onModelChange,
    prompt,
    onPromptChange,
    onPolish,
    polishing,
    notify,
}: {
    visible: boolean;
    onClose: () => void;
    onSubmit: (opts: { ratio: string; duration: string; count: number }) => void;
    busy: boolean;
    credits: number;
    references: { id: string; uri: string | null; label: string }[];
    mode: "image" | "video" | "audio" | "text" | "panorama";
    onModeChange: (mode: "image" | "video" | "audio" | "text" | "panorama") => void;
    model: string;
    models: string[];
    onModelChange: (m: string) => void;
    prompt: string;
    onPromptChange: (v: string) => void;
    onPolish: () => void;
    polishing: boolean;
    notify: (msg: string) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const insets = useSafeAreaInsets();
    const [ratio, setRatio] = useState("自动");
    const [duration, setDuration] = useState("5s");
    const [count, setCount] = useState(1);

    const insertRef = (label: string) => onPromptChange(`${prompt}${prompt && !prompt.endsWith(" ") ? " " : ""}@${label} `);

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            <View style={[styles.promptRoot, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }]}>
                <View style={styles.promptHead}>
                    <Pressable onPress={onClose} style={styles.roundBtn} hitSlop={8}>
                        <Text style={styles.roundBtnText}>×</Text>
                    </Pressable>
                    <Pressable style={styles.polishBtn} onPress={onPolish} disabled={polishing}>
                        <Text style={styles.polishText}>{polishing ? "优化中…" : "优化提示词"}</Text>
                    </Pressable>
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.refRow}>
                    <View style={styles.refAdd}>
                        <Text style={styles.refAddText}>＋</Text>
                        <Text style={styles.refAddLabel}>添加参考</Text>
                    </View>
                    {references.map((r) => (
                        <Pressable key={r.id} style={styles.refItem} onPress={() => insertRef(r.label)}>
                            {r.uri ? <Image source={{ uri: r.uri }} style={styles.refImg} /> : <View style={[styles.refImg, styles.refImgEmpty]} />}
                            <View style={styles.refBadge}>
                                <Text style={styles.refBadgeText}>@{r.label}</Text>
                            </View>
                        </Pressable>
                    ))}
                </ScrollView>

                <TextInput
                    value={prompt}
                    onChangeText={onPromptChange}
                    placeholder="描述你要的画面或镜头，可以用 @图片1 引用上面的参考图"
                    placeholderTextColor={c.textFaint}
                    multiline
                    style={styles.promptInput}
                />

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.modeRow}>
                    {(
                        [
                            { key: "image", label: "图片" },
                            { key: "panorama", label: "全景" },
                            { key: "video", label: "视频" },
                            { key: "audio", label: "音频" },
                            { key: "text", label: "文本" },
                        ] as { key: "image" | "panorama" | "video" | "audio" | "text"; label: string }[]
                    ).map((m) => (
                        <Pressable
                            key={m.key}
                            onPress={() => onModeChange(m.key)}
                            style={[styles.modeChip, mode === m.key ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                        >
                            <Text style={[styles.modeText, mode === m.key ? { color: c.accentText } : null]}>{m.label}</Text>
                        </Pressable>
                    ))}
                </ScrollView>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.optRow}>
                    <Pressable style={styles.opt} onPress={() => {
                        const idx = models.indexOf(model);
                        const next = models[(idx + 1) % Math.max(1, models.length)] ?? model;
                        onModelChange(next);
                    }}>
                        <Text style={styles.optText} numberOfLines={1}>
                            {model || "模型"}
                        </Text>
                    </Pressable>
                    <Pressable style={styles.opt} onPress={() => {
                        const idx = SIZES.indexOf(ratio);
                        setRatio(SIZES[(idx + 1) % SIZES.length]);
                    }}>
                        <Text style={styles.optText}>{ratio}</Text>
                    </Pressable>
                    <Pressable style={styles.opt} onPress={() => setDuration(duration === "5s" ? "10s" : "5s")}>
                        <Text style={styles.optText}>{duration}</Text>
                    </Pressable>
                    {mode === "image" || mode === "panorama" ? (
                        <Pressable style={styles.opt} onPress={() => setCount(count === 1 ? 2 : count === 2 ? 4 : 1)}>
                            <Text style={styles.optText}>{count} 张</Text>
                        </Pressable>
                    ) : null}
                    <Pressable style={styles.opt} onPress={() => notify("参考图用上面的缩略图，点一下会插进提示词")}>                        <Text style={styles.optText}>@</Text>
                    </Pressable>
                    <View style={styles.opt}>
                        <Text style={styles.optText}>⚡{Math.round(credits)}</Text>
                    </View>
                    <Pressable style={[styles.sendBtn, busy && { opacity: 0.6 }]} onPress={() => onSubmit({ ratio, duration, count })} disabled={busy}>
                        <Text style={styles.sendText}>{busy ? "…" : "↑"}</Text>
                    </Pressable>
                </ScrollView>

                <Pressable style={styles.voiceBar} onPress={() => notify("语音输入需要系统听写，长按键盘上的麦克风即可")}>
                    <Text style={styles.voiceText}>🎙 长按说话</Text>
                </Pressable>
            </View>
        </Modal>
    );
}

const useStyles = makeStyles((c) => ({
    drawer: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 14 },
    drawerHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 12 },
    drawerTitle: { color: c.text, fontSize: 17, fontWeight: "700" },
    roundBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: c.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    roundBtnText: { color: c.text, fontSize: 18 },
    searchBox: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        backgroundColor: c.surface,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        paddingHorizontal: 12,
        paddingVertical: 9,
    },
    searchIcon: { color: c.textFaint, fontSize: 14 },
    searchInput: { flex: 1, color: c.text, fontSize: 14, padding: 0 },
    groupLabel: { color: c.textFaint, fontSize: 12, paddingVertical: 12 },
    nodeRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderRadius: radius.md, paddingHorizontal: 6 },
    nodeThumb: { width: 54, height: 40, borderRadius: 8, backgroundColor: c.surfaceAlt },
    nodeThumbEmpty: { alignItems: "center", justifyContent: "center" },
    nodeThumbText: { color: c.textDim, fontSize: 14 },
    nodeTitle: { color: c.text, fontSize: 14, fontWeight: "600" },
    nodeMeta: { color: c.textFaint, fontSize: 11, marginTop: 2 },
    locate: { color: c.textDim, fontSize: 16 },
    promptRoot: { flex: 1, backgroundColor: c.bg, justifyContent: "space-between" },
    promptHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14 },
    polishBtn: {
        backgroundColor: c.surface,
        borderRadius: 999,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    polishText: { color: c.text, fontSize: 13, fontWeight: "600" },
    refRow: { paddingHorizontal: 14, paddingVertical: 12, gap: 10, alignItems: "center" },
    refAdd: {
        width: 64,
        height: 64,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        backgroundColor: c.surface,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
    },
    refAddText: { color: c.textDim, fontSize: 18 },
    refAddLabel: { color: c.textFaint, fontSize: 9 },
    refItem: { width: 64, height: 64, borderRadius: radius.md, overflow: "hidden", backgroundColor: c.surfaceAlt },
    refImg: { width: "100%", height: "100%" },
    refImgEmpty: { backgroundColor: c.surface },
    refBadge: {
        position: "absolute",
        left: 3,
        bottom: 3,
        backgroundColor: "rgba(0,0,0,0.6)",
        borderRadius: 4,
        paddingHorizontal: 4,
        paddingVertical: 1,
    },
    refBadgeText: { color: c.text, fontSize: 9 },
    promptInput: {
        flex: 1,
        marginHorizontal: 14,
        color: c.text,
        fontSize: 15,
        lineHeight: 22,
        textAlignVertical: "top",
        padding: 12,
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    optRow: { paddingHorizontal: 12, paddingVertical: 10, gap: 8, alignItems: "center" },
    modeRow: { paddingHorizontal: 12, paddingVertical: 8, gap: 8, alignItems: "center" },
    modeChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    modeText: { color: c.textDim, fontSize: 12, fontWeight: "600" },
    opt: {
        backgroundColor: c.surface,
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        maxWidth: 140,
    },
    optText: { color: c.text, fontSize: 12, fontWeight: "600" },
    sendBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
    sendText: { color: c.accentText, fontSize: 17, fontWeight: "800" },
    voiceBar: { marginHorizontal: 14, paddingVertical: 10, alignItems: "center", backgroundColor: c.surface, borderRadius: 999 },
    voiceText: { color: c.textDim, fontSize: 12 },
}));
