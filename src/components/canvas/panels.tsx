import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronDown, Library, Maximize2, Settings2 } from "lucide-react-native";

import { fetchPrompts, type PromptItem } from "../../lib/api-extra";
import { ImageSettingsContent } from "./gen-settings";
import { PromptChipEditor, type PromptChipEditorHandle } from "./prompt-chip-editor";
import {
    activeAspectOf,
    alignDimension,
    ASPECT_OPTIONS,
    imageFormatLabel,
    imageQualityLabel,
    imageSizeLabel,
    OUTPUT_FORMATS,
    QUALITY_OPTIONS,
    readSizeDimensions,
} from "../../lib/image-settings";
import { useAppStore } from "../../lib/store";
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
    onSubmit: (opts: { ratio: string; duration: string; count: number; quality: string; size: string; format: string }) => void;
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
    const serverUrl = useAppStore((s) => s.serverUrl);
    const [duration, setDuration] = useState("5s");
    // 图像设置：与官方 image-settings-panel 同字段（质量 / 尺寸 / 输出格式 / 生成张数）
    const [quality, setQuality] = useState("auto");
    const [size, setSize] = useState("auto");
    const [count, setCount] = useState(1);
    const [format, setFormat] = useState("");
    const [snap16, setSnap16] = useState(true);
    const [modelOpen, setModelOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [libraryOpen, setLibraryOpen] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [libraryItems, setLibraryItems] = useState<PromptItem[]>([]);
    const promptInputRef = useRef<PromptChipEditorHandle>(null);
    const [editorHeight, setEditorHeight] = useState(0);
    const [mentionQuery, setMentionQuery] = useState<string | null>(null);
    const [previewUri, setPreviewUri] = useState<string | null>(null);
    const [hiddenRefIds, setHiddenRefIds] = useState<Set<string>>(new Set());

    useEffect(() => {
        if (!visible) return;
        const timer = setTimeout(() => promptInputRef.current?.focus(), 350);
        return () => clearTimeout(timer);
    }, [visible]);

    const visibleReferences = useMemo(
        () =>
            references
                .map((r, i) => ({ ...r, number: i + 1 }))
                .filter((r) => !hiddenRefIds.has(r.id)),
        [hiddenRefIds, references],
    );
    const promptRefs = useMemo(
        () => visibleReferences.map((r) => ({ label: r.label, uri: r.uri ?? "" })),
        [visibleReferences],
    );
    const mentionMatches = useMemo(() => {
        const q = (mentionQuery ?? "").trim().toLowerCase();
        return promptRefs.filter((r) => !q || r.label.toLowerCase().includes(q));
    }, [mentionQuery, promptRefs]);

    const activeAspect = activeAspectOf(size) ?? ASPECT_OPTIONS[0];
    const dims = readSizeDimensions(size, activeAspect);
    const showSize = mode !== "panorama";
    const showSettings = mode === "image" || mode === "panorama";

    const setDimension = (key: "width" | "height", raw: string) => {
        const value = Math.max(1, Math.floor(Number(raw.replace(/[^\d]/g, "")) || dims[key]));
        const width = key === "width" ? value : dims.width;
        const height = key === "height" ? value : dims.height;
        setSize(`${alignDimension(width, snap16)}x${alignDimension(height, snap16)}`);
    };

    const insertRef = (label: string) => {
        promptInputRef.current?.insertRef(label);
    };
    const removeRefCitation = (number: number) => {
        onPromptChange(prompt.replace(new RegExp(`@图片\\s*${number}(?!\\d)`, "g"), ""));
    };

    const openLibrary = () => {
        setLibraryOpen(true);
        if (libraryItems.length) return;
        fetchPrompts(serverUrl, { pageSize: 40 })
            .then((res) => setLibraryItems((res as { items?: PromptItem[] }).items ?? []))
            .catch(() => setLibraryItems([]));
    };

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
                    <Pressable
                        style={styles.refAdd}
                        onPress={() => {
                            setHiddenRefIds(new Set());
                            promptInputRef.current?.focus();
                        }}
                    >
                        <Text style={styles.refAddText}>＋</Text>
                        <Text style={styles.refAddLabel}>添加参考</Text>
                    </Pressable>
                    {visibleReferences.map((r) => (
                        <View key={r.id} style={styles.refItem}>
                            <Pressable style={styles.refPress} onPress={() => insertRef(r.label)}>
                                {r.uri ? (
                                    <Image source={{ uri: r.uri }} style={styles.refImg} />
                                ) : (
                                    <View style={[styles.refImg, styles.refImgEmpty]} />
                                )}
                            </Pressable>
                            <View pointerEvents="none" style={styles.refBadge}>
                                <Text style={styles.refBadgeText}>@{r.number}</Text>
                            </View>
                            <Pressable
                                style={styles.refRemove}
                                hitSlop={8}
                                onPress={() => {
                                    setHiddenRefIds((prev) => new Set(prev).add(r.id));
                                    removeRefCitation(r.number);
                                }}
                            >
                                <Text style={styles.refRemoveText}>×</Text>
                            </Pressable>
                        </View>
                    ))}
                </ScrollView>

                {mentionQuery !== null ? (
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={styles.sheetMentionRow}
                    >
                        {mentionMatches.map((r) => (
                            <Pressable
                                key={r.label}
                                style={styles.sheetMentionItem}
                                onPress={() => {
                                    insertRef(r.label);
                                    setMentionQuery(null);
                                }}
                            >
                                {r.uri ? <Image source={{ uri: r.uri }} style={styles.sheetMentionThumb} /> : null}
                                <Text style={styles.sheetMentionText}>{r.label}</Text>
                            </Pressable>
                        ))}
                    </ScrollView>
                ) : null}

                <View
                    style={styles.promptEditorWrap}
                    onLayout={(event) => {
                        const next = Math.round(event.nativeEvent.layout.height);
                        if (next > 0 && Math.abs(next - editorHeight) > 1) setEditorHeight(next);
                    }}
                >
                    {editorHeight > 0 ? (
                        <PromptChipEditor
                            ref={promptInputRef}
                            value={prompt}
                            refs={promptRefs}
                            palette={c}
                            height={editorHeight}
                            placeholder="描述你要的画面或镜头，可以用 @图片 1 引用上面的参考图"
                            onChange={onPromptChange}
                            onMentionChange={setMentionQuery}
                            onImagePreview={(uri) => setPreviewUri(uri)}
                        />
                    ) : null}
                </View>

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

                <View style={styles.footerRow}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.footerLeft} keyboardShouldPersistTaps="handled">
                        <Pressable style={styles.iconSquare} hitSlop={8} onPress={() => setExpanded(true)}>
                            <Maximize2 size={15} color={c.text} strokeWidth={2} />
                        </Pressable>
                        <Pressable style={styles.iconSquare} hitSlop={8} onPress={openLibrary}>
                            <Library size={15} color={c.text} strokeWidth={2} />
                        </Pressable>
                        <Pressable style={styles.modelChip} onPress={() => setModelOpen(true)}>
                            <Text style={styles.optText} numberOfLines={1}>
                                {model || "选择模型"}
                            </Text>
                            <ChevronDown size={13} color={c.textDim} strokeWidth={2} />
                        </Pressable>
                        {showSettings ? (
                            <Pressable style={styles.settingsChip} onPress={() => setSettingsOpen(true)}>
                                <Settings2 size={13} color={c.text} strokeWidth={2} />
                                <Text style={styles.settingsText} numberOfLines={1}>
                                    {imageQualityLabel(quality)}
                                    {showSize ? ` · ${imageSizeLabel(size)}` : ""}
                                    {count > 0 ? ` · ${count} 张` : ""}
                                </Text>
                            </Pressable>
                        ) : mode === "video" ? (
                            <Pressable style={styles.settingsChip} onPress={() => setDuration(duration === "5s" ? "10s" : "5s")}>
                                <Text style={styles.settingsText}>{duration}</Text>
                            </Pressable>
                        ) : null}
                    </ScrollView>
                    <View style={styles.footerRight}>
                        <Text style={styles.creditsText}>⚡{Math.round(credits)}</Text>
                        <Pressable
                            style={[styles.sendBtn, busy && { opacity: 0.6 }]}
                            onPress={() => onSubmit({ ratio: "自动", duration, count, quality, size, format })}
                            disabled={busy}
                        >
                            <Text style={styles.sendText}>{busy ? "…" : "↑"}</Text>
                        </Pressable>
                    </View>
                </View>

                <Pressable style={styles.voiceBar} onPress={() => notify("语音输入需要系统听写，长按键盘上的麦克风即可")}>
                    <Text style={styles.voiceText}>🎙 长按说话</Text>
                </Pressable>

            {/* 浮层：点按钮向上展开，点外部收起（对齐官方 Popover placement=topLeft） */}
            {modelOpen || settingsOpen || libraryOpen ? (
                <Pressable style={styles.popScrim} onPress={() => { setModelOpen(false); setSettingsOpen(false); setLibraryOpen(false); }} />
            ) : null}

            {modelOpen ? (
                <View style={styles.popCard}>
                    <Text style={styles.pickerTitle}>选择模型</Text>
                    <ScrollView style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled">
                        {models.length === 0 ? <Text style={styles.pickerEmpty}>没有可选模型，先去设置里填令牌</Text> : null}
                        {models.map((m) => (
                            <Pressable
                                key={m}
                                style={styles.pickerRow}
                                onPress={() => {
                                    onModelChange(m);
                                    setModelOpen(false);
                                }}
                            >
                                <Text style={[styles.pickerRowText, m === model ? { color: c.accent } : null]} numberOfLines={1}>
                                    {m}
                                </Text>
                                {m === model ? <Text style={{ color: c.accent }}>✓</Text> : null}
                            </Pressable>
                        ))}
                    </ScrollView>
                </View>
            ) : null}

            {settingsOpen ? (
                <View style={[styles.popCard, { maxHeight: 480 }]}>
                    <Text style={styles.pickerTitle}>图像设置</Text>
                    <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 6 }} keyboardShouldPersistTaps="handled">
                        <ImageSettingsContent
                            quality={quality}
                            size={size}
                            count={count}
                            format={format}
                            snap16={snap16}
                            showSize={showSize}
                            showCount
                            onQuality={setQuality}
                            onSize={setSize}
                            onCount={setCount}
                            onFormat={setFormat}
                            onSnap16={setSnap16}
                        />
                    </ScrollView>
                </View>
            ) : null}

            {libraryOpen ? (
                <View style={[styles.popCard, { maxHeight: 340 }]}>
                    <Text style={styles.pickerTitle}>提示词库</Text>
                    <ScrollView keyboardShouldPersistTaps="handled">
                        {libraryItems.length === 0 ? <Text style={styles.pickerEmpty}>提示词库是空的</Text> : null}
                        {libraryItems.map((p) => (
                            <Pressable
                                key={p.id}
                                style={styles.pickerRow}
                                onPress={() => {
                                    onPromptChange(`${prompt}${prompt && !prompt.endsWith(" ") ? " " : ""}${p.prompt}`);
                                    setLibraryOpen(false);
                                }}
                            >
                                <Text style={styles.pickerRowText} numberOfLines={2}>
                                    {p.title || p.prompt.slice(0, 30)}
                                </Text>
                            </Pressable>
                        ))}
                    </ScrollView>
                </View>
            ) : null}

            </View>
            {/* 放大编辑 */}
            <Modal visible={expanded} animationType="slide" onRequestClose={() => setExpanded(false)}>
                <View style={[styles.settingsRoot, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }]}>
                    <View style={styles.settingsHead}>
                        <Text style={styles.settingsTitle}>编辑提示词</Text>
                        <Pressable onPress={() => setExpanded(false)} hitSlop={10} style={styles.roundBtn}>
                            <Text style={styles.roundBtnText}>×</Text>
                        </Pressable>
                    </View>
                    <TextInput
                        value={prompt}
                        onChangeText={onPromptChange}
                        multiline
                        autoFocus
                        placeholder="描述你要的画面或镜头"
                        placeholderTextColor={c.textFaint}
                        style={styles.expandedInput}
                    />
                </View>
            </Modal>
            <Modal visible={!!previewUri} transparent animationType="fade" onRequestClose={() => setPreviewUri(null)}>
                <Pressable style={styles.sheetPreviewBackdrop} onPress={() => setPreviewUri(null)}>
                    {previewUri ? <Image source={{ uri: previewUri }} style={styles.sheetPreviewImage} resizeMode="contain" /> : null}
                </Pressable>
            </Modal>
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
        width: 56,
        height: 56,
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
    refItem: {
        width: 56,
        height: 56,
        borderRadius: radius.md,
        backgroundColor: c.surfaceAlt,
        borderWidth: 2,
        borderColor: "transparent",
    },
    refPress: { flex: 1, borderRadius: radius.md - 2, overflow: "hidden" },
    refImg: { width: "100%", height: "100%" },
    refImgEmpty: { backgroundColor: c.surface },
    refBadge: {
        position: "absolute",
        left: 3,
        top: 3,
        backgroundColor: "rgba(0,0,0,0.55)",
        borderRadius: 4,
        paddingHorizontal: 4,
        paddingVertical: 1,
        zIndex: 2,
    },
    refBadgeText: { color: "#ffffff", fontSize: 9, lineHeight: 12, fontWeight: "700" },
    refRemove: {
        position: "absolute",
        right: -5,
        top: -5,
        width: 18,
        height: 18,
        borderRadius: 9,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0,0,0,0.72)",
        zIndex: 3,
    },
    refRemoveText: { color: "#ffffff", fontSize: 14, lineHeight: 16, marginTop: -1, fontWeight: "600" },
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
    promptEditorWrap: {
        flex: 1,
        marginHorizontal: 14,
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        overflow: "hidden",
    },
    sheetMentionRow: {
        paddingHorizontal: 14,
        paddingBottom: 8,
        gap: 8,
        alignItems: "center",
    },
    sheetMentionItem: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 8,
        height: 32,
        borderRadius: 16,
        backgroundColor: c.surfaceAlt,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    sheetMentionThumb: { width: 22, height: 22, borderRadius: 5, backgroundColor: c.surface },
    sheetMentionText: { color: c.text, fontSize: 12, fontWeight: "500" },
    sheetPreviewBackdrop: {
        flex: 1,
        backgroundColor: "rgba(0, 0, 0, 0.86)",
        alignItems: "center",
        justifyContent: "center",
        padding: 18,
    },
    sheetPreviewImage: { width: "100%", height: "80%" },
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
    footerRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingTop: 8 },
    footerLeft: { alignItems: "center", gap: 8, paddingRight: 8 },
    footerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
    iconSquare: {
        width: 34,
        height: 34,
        borderRadius: 10,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.surfaceAlt,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    modelChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 34,
        maxWidth: 172,
        paddingHorizontal: 12,
        borderRadius: 999,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    settingsChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 34,
        maxWidth: 190,
        paddingHorizontal: 12,
        borderRadius: 999,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    settingsText: { color: c.text, fontSize: 12, fontWeight: "600" },
    creditsText: { color: c.textDim, fontSize: 12, fontVariant: ["tabular-nums"] },
    backdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.overlay },
    popScrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 24 },
    popCard: {
        position: "absolute",
        left: 12,
        right: 12,
        bottom: 104,
        zIndex: 25,
        padding: 14,
        borderRadius: 18,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.16,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
        elevation: 14,
    },
    pickerSheet: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.lg,
        borderTopRightRadius: radius.lg,
        paddingTop: 14,
        paddingHorizontal: 14,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    pickerTitle: { color: c.text, fontSize: 16, fontWeight: "700", marginBottom: 8 },
    pickerEmpty: { color: c.textFaint, fontSize: 12, paddingVertical: 16, textAlign: "center" },
    pickerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.borderSoft },
    pickerRowText: { color: c.text, fontSize: 13, flex: 1 },
    settingsRoot: { flex: 1, backgroundColor: c.bg },
    settingsHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingBottom: 8 },
    settingsTitle: { color: c.text, fontSize: 18, fontWeight: "700" },
    settingsBody: { paddingHorizontal: 14, paddingBottom: 40, gap: 10 },
    groupHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    pillGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    pill: {
        minWidth: 78,
        height: 38,
        paddingHorizontal: 14,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
    },
    pillText: { color: c.text, fontSize: 13, fontWeight: "600" },
    snapRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    snapLabel: { color: c.textDim, fontSize: 11 },
    dimRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    dimBox: {
        flex: 1,
        height: 40,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 12,
        backgroundColor: c.surfaceAlt,
        paddingHorizontal: 10,
        gap: 6,
    },
    dimPrefix: { color: c.textDim, fontSize: 12, width: 14 },
    dimInput: { flex: 1, color: c.text, fontSize: 14, padding: 0 },
    dimArrow: { color: c.textDim, fontSize: 16 },
    aspectGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    aspectCell: {
        width: "23%",
        height: 72,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
    },
    aspectAuto: { color: c.textDim, fontSize: 12, height: 26, textAlignVertical: "center" },
    aspectLabel: { color: c.text, fontSize: 12 },
    settingsDone: { marginTop: 8, height: 46, borderRadius: 999, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" },
    settingsDoneText: { color: c.accentText, fontSize: 15, fontWeight: "700" },
    expandedInput: {
        flex: 1,
        margin: 14,
        padding: 14,
        borderRadius: radius.lg,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        color: c.text,
        fontSize: 15,
        lineHeight: 22,
        textAlignVertical: "top",
    },
}));
