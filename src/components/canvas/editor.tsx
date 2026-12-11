import { useCallback, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import * as Sharing from "expo-sharing";
import * as VideoThumbnails from "expo-video-thumbnails";
import { VideoView, useVideoPlayer } from "expo-video";
import {
    ActivityIndicator,
    Alert,
    Image,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
    useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NODE_LABEL, type CanvasNodeData } from "../../lib/types";
import { radius, makeStyles, useColors, gap, font } from "../../lib/theme";
import { BottomSheet, SheetList } from "./sheets";

function VideoPlayer({ uri }: { uri: string }) {
    const styles = useStyles();
    const c = useColors();
    const player = useVideoPlayer(uri, (p) => {
        p.loop = true;
        p.play();
    });
    return <VideoView style={styles.media} player={player} nativeControls contentFit="contain" />;
}

export function NodeEditorModal({
    node,
    uri,
    visible,
    onClose,
    onDelete,
    onRename,
    onPromptChange,
    onPolish,
    polishing,
    onRegenerate,
    onAddNode,
}: {
    node: CanvasNodeData | null;
    uri: string | null;
    visible: boolean;
    onClose: () => void;
    onDelete: () => void;
    onRename: (title: string) => void;
    onPromptChange: (text: string) => void;
    onPolish: () => void;
    polishing: boolean;
    onRegenerate: () => void;
    onAddNode: () => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const [sheet, setSheet] = useState<null | "frame" | "clip" | "audio" | "crop" | "isolate">(null);
    const [busy, setBusy] = useState(false);

    const isVideo = node?.type === "video" || node?.type === "director";
    const prompt = String(node?.metadata?.prompt ?? "");

    const grabFrame = useCallback(async () => {
        if (!uri) {
            Alert.alert("没有可截取的画面", "这个节点还没有成片地址。");
            return;
        }
        setBusy(true);
        try {
            const { uri: frame } = await VideoThumbnails.getThumbnailAsync(uri, { time: 1000, quality: 1 });
            const perm = await MediaLibrary.requestPermissionsAsync();
            if (perm.granted) await MediaLibrary.createAssetAsync(frame);
            Alert.alert("已截取首帧", perm.granted ? "帧图已存进相册。" : "帧图已生成，相册权限没开。");
        } catch (e) {
            Alert.alert("截取失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [uri]);

    const share = useCallback(async () => {
        if (!uri) return;
        try {
            if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri);
        } catch (e) {
            Alert.alert("分享失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [uri]);

    const download = useCallback(async () => {
        if (!uri) return;
        try {
            const perm = await MediaLibrary.requestPermissionsAsync();
            if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
            await MediaLibrary.createAssetAsync(uri);
            Alert.alert("已保存", "进了系统相册。");
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [uri]);

    const tools = [
        { key: "new", label: "新建节点", glyph: "＋", onPress: onAddNode },
        { key: "frame", label: "截取帧", glyph: "▣", onPress: () => void grabFrame() },
        { key: "clip", label: "截取片段", glyph: "✂", onPress: () => setSheet("clip") },
        { key: "isolate", label: "报错隔离", glyph: "⚠", onPress: () => setSheet("isolate") },
        { key: "polish", label: "提示词润色", glyph: "✎", onPress: onPolish },
        { key: "audio", label: "音频分离", glyph: "♪", onPress: () => setSheet("audio") },
        { key: "crop", label: "画面裁剪", glyph: "⛶", onPress: () => setSheet("crop") },
    ];

    if (!visible || !node) return null;

    return (
        <Modal visible animationType="slide" onRequestClose={onClose}>
            <View style={[styles.root, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }]}>
                <View style={styles.head}>
                    <Pressable onPress={onClose} style={styles.roundBtn} hitSlop={8}>
                        <Text style={styles.roundBtnText}>‹</Text>
                    </Pressable>
                    <Pressable
                        style={styles.titleBtn}
                        onPress={() =>
                            Alert.prompt?.("重命名节点", node.title, (text) => {
                                if (text?.trim()) onRename(text.trim());
                            })
                        }
                    >
                        <Text style={styles.title} numberOfLines={1}>
                            {node.title || NODE_LABEL[node.type]}
                        </Text>
                        <Text style={styles.chev}>⌄</Text>
                    </Pressable>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                        <Pressable onPress={() => void download()} style={styles.roundBtn} hitSlop={8}>
                            <Text style={styles.smallIcon}>↓</Text>
                        </Pressable>
                        <Pressable onPress={() => void share()} style={styles.roundBtn} hitSlop={8}>
                            <Text style={styles.smallIcon}>↗</Text>
                        </Pressable>
                    </View>
                </View>

                <View style={{ flex: 1, justifyContent: "center" }}>
                    {busy ? (
                        <ActivityIndicator color={c.accent} />
                    ) : uri ? (
                        isVideo ? (
                            <VideoPlayer uri={uri} />
                        ) : (
                            <Image source={{ uri }} style={styles.media} resizeMode="contain" />
                        )
                    ) : (
                        <View style={[styles.media, styles.emptyMedia]}>
                            <Text style={{ color: c.textFaint, fontSize: 12 }}>这个节点还没有画面</Text>
                        </View>
                    )}
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44 }} contentContainerStyle={styles.promptBar}>
                    <Pressable style={styles.promptChip} onPress={() => onPromptChange(prompt)}>
                        <Text style={styles.promptChipText} numberOfLines={1}>
                            {prompt || "还没有提示词，点一下编辑"}
                        </Text>
                    </Pressable>
                    <Pressable style={styles.regenBtn} onPress={onRegenerate}>
                        <Text style={styles.regenText}>重新生成</Text>
                    </Pressable>
                </ScrollView>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolRow}>
                    {tools.map((t) => (
                        <Pressable key={t.key} style={styles.tool} onPress={t.onPress}>
                            <Text style={styles.toolGlyph}>{t.glyph}</Text>
                            <Text style={styles.toolLabel}>{t.label}</Text>
                        </Pressable>
                    ))}
                    <Pressable style={styles.tool} onPress={onDelete}>
                        <Text style={[styles.toolGlyph, { color: c.danger }]}>🗑</Text>
                        <Text style={[styles.toolLabel, { color: c.danger }]}>删除</Text>
                    </Pressable>
                </ScrollView>
            </View>

            <BottomSheet visible={sheet !== null} onClose={() => setSheet(null)} title={sheet === "clip" ? "截取片段" : sheet === "audio" ? "音频分离" : sheet === "crop" ? "画面裁剪" : "报错隔离"}>
                <SheetList
                    onClose={() => setSheet(null)}
                    items={
                        sheet === "clip"
                            ? [
                                  { key: "a", label: "截取前 3 秒", subtitle: "生成一个短视频节点，需要服务端转码" },
                                  { key: "b", label: "截取当前播放位置后 3 秒", subtitle: "同上" },
                                  { key: "c", label: "整段另存为新节点", subtitle: "复制当前视频地址到新节点" },
                              ]
                            : sheet === "audio"
                              ? [
                                    { key: "a", label: "提取音轨为新音频节点", subtitle: "需要服务端转码；手机端只做节点占位" },
                                    { key: "b", label: "静音播放", subtitle: "播放时关掉声音" },
                                ]
                              : sheet === "crop"
                                ? [
                                      { key: "a", label: "1:1 居中", subtitle: "写入节点尺寸，出图时按这个比例" },
                                      { key: "b", label: "16:9 居中", subtitle: "同上" },
                                      { key: "c", label: "9:16 居中", subtitle: "同上" },
                                  ]
                                : [
                                      { key: "a", label: "标记为失败并跳过下游", subtitle: "节点标红，连线保留" },
                                      { key: "b", label: "只在这个节点重试", subtitle: "按当前提示词重新生成" },
                                  ]
                    }
                />
            </BottomSheet>
        </Modal>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: "#000" },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, gap: 8 },
    roundBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: "rgba(255,255,255,0.12)",
        alignItems: "center",
        justifyContent: "center",
    },
    roundBtnText: { color: c.text, fontSize: 20, marginTop: -2 },
    smallIcon: { color: c.text, fontSize: 15 },
    titleBtn: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1, justifyContent: "center" },
    title: { color: c.text, fontSize: 15, fontWeight: "600", maxWidth: 180 },
    chev: { color: c.textDim, fontSize: 12 },
    media: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" },
    emptyMedia: { alignItems: "center", justifyContent: "center" },
    promptBar: { paddingHorizontal: 12, paddingVertical: 8, gap: 8, alignItems: "center" },
    promptChip: {
        maxWidth: 240,
        backgroundColor: "rgba(255,255,255,0.1)",
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 8,
    },
    promptChipText: { color: c.textDim, fontSize: 11 },
    regenBtn: { backgroundColor: c.accent, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
    regenText: { color: c.accentText, fontSize: 12, fontWeight: "700" },
    toolRow: { paddingHorizontal: 10, paddingBottom: 6, gap: 6 },
    tool: { alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, minWidth: 62 },
    toolGlyph: { color: c.text, fontSize: 18 },
    toolLabel: { color: c.textDim, fontSize: 10 },
}));
