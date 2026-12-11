import { useCallback, useState } from "react";
import { useRouter } from "expo-router";
import {
    ActivityIndicator,
    FlatList,
    Image,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
    useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { generateImages, type ImageGenItem } from "../lib/api";
import { useAppStore } from "../lib/store";
import { radius, makeStyles, useColors, gap, font } from "../lib/theme";

const SIZES = ["1024x1024", "1024x1536", "1536x1024"] as const;
const COUNTS = [1, 2, 4] as const;
const MODELS = ["gpt-image-1", "gpt-image-2"] as const;

export default function ImageScreen() {
    const styles = useStyles();
    const c = useColors();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);

    const [prompt, setPrompt] = useState("");
    const [size, setSize] = useState<(typeof SIZES)[number]>("1024x1024");
    const [count, setCount] = useState<(typeof COUNTS)[number]>(1);
    const [model, setModel] = useState<(typeof MODELS)[number]>("gpt-image-1");
    const [busy, setBusy] = useState(false);
    const [items, setItems] = useState<ImageGenItem[]>([]);
    const [error, setError] = useState<string | null>(null);

    const run = useCallback(async () => {
        if (!prompt.trim()) {
            setError("先写提示词");
            return;
        }
        if (!fitKey) {
            setError("还没填 GouGouAPI 令牌，先去设置");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const data = await generateImages({
                fitBaseUrl,
                fitKey,
                prompt: prompt.trim(),
                model,
                size,
                n: count,
            });
            setItems(data);
            if (!data.length) setError("接口没返回图片");
        } catch (e) {
            setError(e instanceof Error ? e.message : "生成失败");
        } finally {
            setBusy(false);
        }
    }, [count, fitBaseUrl, fitKey, model, prompt, size]);

    const cardSize = Math.max(120, (width - 16 * 2 - 12) / 2);

    return (
        <KeyboardAvoidingView
            style={{ flex: 1, backgroundColor: c.bg }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
            <FlatList
                data={items}
                keyExtractor={(_, index) => String(index)}
                numColumns={2}
                columnWrapperStyle={{ gap: 12 }}
                contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}
                ListHeaderComponent={
                    <View style={{ gap: 12, marginBottom: 4 }}>
                        <View style={styles.card}>
                            <Text style={styles.label}>提示词</Text>
                            <TextInput
                                style={[styles.input, styles.textarea]}
                                value={prompt}
                                onChangeText={setPrompt}
                                multiline
                                placeholder="描述画面：主体、风格、构图、光线和用途"
                                placeholderTextColor={c.textFaint}
                            />

                            <Text style={styles.label}>模型</Text>
                            <View style={styles.chips}>
                                {MODELS.map((m) => (
                                    <Pressable
                                        key={m}
                                        onPress={() => setModel(m)}
                                        style={[styles.chip, model === m && styles.chipActive]}
                                    >
                                        <Text style={[styles.chipText, model === m && styles.chipTextActive]}>{m}</Text>
                                    </Pressable>
                                ))}
                            </View>

                            <Text style={styles.label}>尺寸</Text>
                            <View style={styles.chips}>
                                {SIZES.map((s) => (
                                    <Pressable
                                        key={s}
                                        onPress={() => setSize(s)}
                                        style={[styles.chip, size === s && styles.chipActive]}
                                    >
                                        <Text style={[styles.chipText, size === s && styles.chipTextActive]}>{s}</Text>
                                    </Pressable>
                                ))}
                            </View>

                            <Text style={styles.label}>张数</Text>
                            <View style={styles.chips}>
                                {COUNTS.map((c) => (
                                    <Pressable
                                        key={c}
                                        onPress={() => setCount(c)}
                                        style={[styles.chip, count === c && styles.chipActive]}
                                    >
                                        <Text style={[styles.chipText, count === c && styles.chipTextActive]}>
                                            {c} 张
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>

                            <Pressable
                                style={[styles.primaryBtn, busy && styles.btnDisabled]}
                                onPress={() => void run()}
                                disabled={busy}
                            >
                                {busy ? (
                                    <ActivityIndicator color={c.accentText} />
                                ) : (
                                    <Text style={styles.primaryBtnText}>开始生成</Text>
                                )}
                            </Pressable>

                            {error ? <Text style={styles.error}>{error}</Text> : null}
                            <Text style={styles.hint}>
                                令牌：{fitKey ? "已配置" : "未配置"} · 服务器 {serverUrl.replace(/^https?:\/\//, "")}
                            </Text>
                            {!fitKey ? (
                                <Pressable onPress={() => router.push("/settings")} style={styles.linkRow}>
                                    <Text style={styles.link}>去设置里填令牌 →</Text>
                                </Pressable>
                            ) : null}
                        </View>

                        {items.length ? <Text style={styles.sectionTitle}>结果 · {items.length} 张</Text> : null}
                    </View>
                }
                ListEmptyComponent={
                    busy ? undefined : (
                        <View style={styles.emptyWrap}>
                            <Text style={styles.emptyTitle}>还没有结果</Text>
                            <Text style={styles.emptyText}>
                                填好提示词后点开始生成。图片直接由这台手机请求 GouGouAPI，不经画布服务器。
                            </Text>
                        </View>
                    )
                }
                renderItem={({ item }) => (
                    <View style={{ width: cardSize }}>
                        <Image
                            source={{ uri: item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url }}
                            style={{ width: cardSize, height: cardSize, borderRadius: radius.md, backgroundColor: c.surfaceAlt }}
                            resizeMode="cover"
                        />
                    </View>
                )}
            />
            <View style={{ height: insets.bottom }} />
        </KeyboardAvoidingView>
    );
}

const useStyles = makeStyles((c) => ({
    card: {
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        padding: 14,
        gap: 8,
    },
    label: { color: c.textDim, fontSize: 12, fontWeight: "600", marginTop: 4 },
    input: {
        backgroundColor: c.bg,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        color: c.text,
        fontSize: 15,
        paddingHorizontal: 12,
        paddingVertical: 11,
    },
    textarea: { minHeight: 96, textAlignVertical: "top" },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    chipActive: { backgroundColor: c.accentSoft, borderColor: c.accent },
    chipText: { color: c.textDim, fontSize: 12 },
    chipTextActive: { color: c.accent, fontWeight: "700" },
    primaryBtn: {
        marginTop: 10,
        backgroundColor: c.accent,
        borderRadius: radius.md,
        paddingVertical: 13,
        alignItems: "center",
    },
    btnDisabled: { opacity: 0.6 },
    primaryBtnText: { color: c.accentText, fontSize: 15, fontWeight: "700" },
    error: { color: c.danger, fontSize: 12, lineHeight: 18 },
    hint: { color: c.textFaint, fontSize: 11 },
    linkRow: { paddingVertical: 6 },
    link: { color: c.accent, fontSize: 13, fontWeight: "600" },
    sectionTitle: { color: c.textDim, fontSize: 12, fontWeight: "600", marginTop: 4 },
    emptyWrap: { alignItems: "center", paddingVertical: 36, gap: 8 },
    emptyTitle: { color: c.text, fontSize: 16, fontWeight: "600" },
    emptyText: { color: c.textDim, fontSize: 12, lineHeight: 19, textAlign: "center", maxWidth: 300 },
}));
