import { useCallback, useState } from "react";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library";
import * as Sharing from "expo-sharing";
import { VideoView, useVideoPlayer } from "expo-video";
import { ArrowUpRight, ChevronDown, Download, Share2, X } from "lucide-react-native";
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { CanvasNodeData } from "../../lib/types";
import { makeStyles } from "../../lib/theme";

export type ViewerAction = { key: string; label: string; glyph: string; onPress: () => void };

/**
 * 双击节点后的全屏查看器：图片走 Image、视频走原生播放器（自带进度条）。
 * 底部是提示词摘要 + 一排操作，动作由调用方给，做不了的会说明需要什么接口。
 */
export function MediaViewer({
    visible,
    node,
    uri,
    kind,
    prompt,
    actions,
    onClose,
    onEditPrompt,
}: {
    visible: boolean;
    node: CanvasNodeData | null;
    uri: string | null;
    kind: "image" | "video" | "audio";
    prompt: string;
    actions: ViewerAction[];
    onClose: () => void;
    onEditPrompt: () => void;
}) {
    const styles = useStyles();
    const insets = useSafeAreaInsets();
    const [busy, setBusy] = useState<null | "save" | "share">(null);

    const player = useVideoPlayer(kind === "video" && uri && visible ? uri : null, (p) => {
        p.loop = false;
        p.play();
    });

    const saveToAlbum = useCallback(async () => {
        if (!uri) return;
        setBusy("save");
        try {
            const perm = await MediaLibrary.requestPermissionsAsync();
            if (!perm.granted) {
                Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
                return;
            }
            if (uri.startsWith("data:")) {
                const base64 = uri.slice(uri.indexOf(",") + 1);
                const ext = kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png";
                const path = `${FileSystem.cacheDirectory}canvas-${Date.now()}.${ext}`;
                await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
                await MediaLibrary.createAssetAsync(path);
            } else if (uri.startsWith("http")) {
                const ext = kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png";
                const path = `${FileSystem.cacheDirectory}canvas-${Date.now()}.${ext}`;
                await FileSystem.downloadAsync(uri, path);
                await MediaLibrary.createAssetAsync(path);
            } else {
                await MediaLibrary.createAssetAsync(uri);
            }
            Alert.alert("已保存", "已存进相册。");
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(null);
        }
    }, [kind, uri]);

    const share = useCallback(async () => {
        if (!uri) return;
        setBusy("share");
        try {
            if (!(await Sharing.isAvailableAsync())) {
                Alert.alert("这台设备不支持分享", uri);
                return;
            }
            let path = uri;
            if (uri.startsWith("data:")) {
                const base64 = uri.slice(uri.indexOf(",") + 1);
                const ext = kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png";
                path = `${FileSystem.cacheDirectory}canvas-${Date.now()}.${ext}`;
                await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
            } else if (uri.startsWith("http")) {
                const ext = kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png";
                path = `${FileSystem.cacheDirectory}canvas-${Date.now()}.${ext}`;
                await FileSystem.downloadAsync(uri, path);
            }
            await Sharing.shareAsync(path);
        } catch (e) {
            Alert.alert("分享失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(null);
        }
    }, [kind, uri]);

    if (!node) return null;

    return (
        <Modal visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
                <View style={styles.head}>
                    <Pressable style={styles.headBtn} onPress={onClose} hitSlop={8}>
                        <X size={20} color="#fff" strokeWidth={2} />
                    </Pressable>
                    <Pressable style={styles.titleChip} onPress={onEditPrompt}>
                        <Text style={styles.titleText} numberOfLines={1}>
                            {node.title || "未命名"}
                        </Text>
                        <ChevronDown size={14} color="rgba(255,255,255,0.7)" strokeWidth={2} />
                    </Pressable>
                    <View style={{ flex: 1 }} />
                    <Pressable style={styles.headBtn} onPress={() => void saveToAlbum()} hitSlop={8} disabled={busy !== null}>
                        {busy === "save" ? (
                            <ActivityIndicator color="#fff" size="small" />
                        ) : (
                            <Download size={19} color="#fff" strokeWidth={2} />
                        )}
                    </Pressable>
                    <Pressable style={styles.headBtn} onPress={() => void share()} hitSlop={8} disabled={busy !== null}>
                        {busy === "share" ? (
                            <ActivityIndicator color="#fff" size="small" />
                        ) : (
                            <Share2 size={19} color="#fff" strokeWidth={2} />
                        )}
                    </Pressable>
                </View>

                <View style={styles.stage}>
                    {!uri ? (
                        <Text style={styles.empty}>这个节点还没有内容</Text>
                    ) : kind === "video" ? (
                        <VideoView style={styles.media} player={player} nativeControls contentFit="contain" />
                    ) : kind === "audio" ? (
                        <VideoView style={styles.media} player={player} nativeControls contentFit="contain" />
                    ) : (
                        <ZoomableImage uri={uri} />
                    )}
                    <View style={styles.aiTag}>
                        <Text style={styles.aiTagText}>AI 生成</Text>
                    </View>
                </View>

                <View style={styles.footer}>
                    <Pressable style={styles.promptBar} onPress={onEditPrompt}>
                        <ArrowUpRight size={15} color="rgba(255,255,255,0.75)" strokeWidth={2} />
                        <Text style={styles.promptText} numberOfLines={1}>
                            {prompt || "点这里写提示词"}
                        </Text>
                    </Pressable>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actionRow}>
                        {actions.map((a) => (
                            <Pressable key={a.key} style={styles.action} onPress={a.onPress}>
                                <View style={styles.actionIcon}>
                                    <Text style={styles.actionGlyph}>{a.glyph}</Text>
                                </View>
                                <Text style={styles.actionLabel} numberOfLines={1}>
                                    {a.label}
                                </Text>
                            </Pressable>
                        ))}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

/** 图片全屏查看：iOS ScrollView 原生双指缩放 + 拖动（对齐网页端 FullscreenPreview 的缩放/平移） */
function ZoomableImage({ uri }: { uri: string }) {
    const [box, setBox] = useState({ width: 0, height: 0 });
    return (
        <View
            style={{ flex: 1, width: "100%" }}
            onLayout={(e) => {
                const { width, height } = e.nativeEvent.layout;
                setBox({ width, height });
            }}
        >
            <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center" }}
                minimumZoomScale={1}
                maximumZoomScale={6}
                bouncesZoom
                centerContent
                showsVerticalScrollIndicator={false}
                showsHorizontalScrollIndicator={false}
            >
                {box.width > 0 && box.height > 0 ? (
                    <Image source={{ uri }} style={{ width: box.width, height: box.height }} resizeMode="contain" />
                ) : null}
            </ScrollView>
        </View>
    );
}

const useStyles = makeStyles(() => ({
    root: { flex: 1, backgroundColor: "#0b0b0c" },
    head: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14 },
    headBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(255,255,255,0.10)",
    },
    titleChip: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 220, paddingHorizontal: 4 },
    titleText: { color: "#fff", fontSize: 15, fontWeight: "600" },
    stage: { flex: 1, alignItems: "center", justifyContent: "center", marginTop: 8 },
    media: { width: "100%", height: "100%" },
    empty: { color: "rgba(255,255,255,0.5)", fontSize: 13 },
    aiTag: {
        position: "absolute",
        left: 16,
        top: 10,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(255,255,255,0.35)",
    },
    aiTagText: { color: "rgba(255,255,255,0.8)", fontSize: 11 },
    footer: { paddingHorizontal: 12, gap: 10 },
    promptBar: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        height: 46,
        paddingHorizontal: 14,
        borderRadius: 999,
        backgroundColor: "rgba(255,255,255,0.08)",
    },
    promptText: { flex: 1, color: "rgba(255,255,255,0.85)", fontSize: 13 },
    actionRow: { gap: 18, paddingVertical: 4, paddingHorizontal: 6 },
    action: { alignItems: "center", gap: 6, width: 62 },
    actionIcon: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
    actionGlyph: { color: "#fff", fontSize: 19 },
    actionLabel: { color: "rgba(255,255,255,0.8)", fontSize: 10 },
}));
