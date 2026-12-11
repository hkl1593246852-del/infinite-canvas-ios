import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as MediaLibrary from "expo-media-library";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Image,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from "react-native";

import { generateImages } from "../lib/api";
import {
    chatCompletion,
    fetchAgentSkills,
    fetchCatalog,
    pickImageModels,
    pickTextModels,
    type AgentSkill,
    type Catalog,
    type ChatMessage,
} from "../lib/api-extra";
import { useAppStore } from "../lib/store";
import { radius, makeStyles, useColors, gap, font } from "../lib/theme";
import { Button, Chip, Field, Input, Section } from "../lib/ui";

type Msg = { id: string; role: "user" | "assistant"; text: string; images?: string[]; busy?: boolean };

const SYSTEM_PROMPT = `你是「无限画布」的创作助理。用户会描述创作目标，你要：
1. 用中文给出可执行的创作方案：主体、风格、构图、光线、色彩、用途；
2. 如果用户需要图片，在最后单独一段给出 1-3 条英文图片提示词，每条一行，以 PROMPT: 开头；
3. 不要输出 Markdown 表格，不要寒暄。`;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function extractPrompts(text: string): string[] {
    const lines = text.split(/\n+/).map((l) => l.trim());
    const tagged = lines.filter((l) => /^PROMPT:/i.test(l)).map((l) => l.replace(/^PROMPT:\s*/i, ""));
    if (tagged.length) return tagged;
    return lines.filter((l) => l.length > 20 && /[a-zA-Z]/.test(l) && !/[\u4e00-\u9fa5]/.test(l)).slice(0, 3);
}

export default function AgentScreen() {
    const styles = useStyles();
    const c = useColors();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [skills, setSkills] = useState<AgentSkill[]>([]);
    const [skillIds, setSkillIds] = useState<string[]>([]);
    const [textModel, setTextModel] = useState("");
    const [imageModel, setImageModel] = useState("gpt-image-1");
    const [input, setInput] = useState("");
    const [msgs, setMsgs] = useState<Msg[]>([]);
    const [busy, setBusy] = useState(false);
    const listRef = useRef<FlatList<Msg>>(null);

    useEffect(() => {
        fetchCatalog(serverUrl)
            .then((c) => {
                setCatalog(c);
                const t = pickTextModels(c);
                const i = pickImageModels(c);
                if (t.length) setTextModel(t[0]);
                if (i.length) setImageModel(i[0]);
            })
            .catch(() => undefined);
        fetchAgentSkills(serverUrl)
            .then((list) => setSkills(Array.isArray(list) ? list.filter((s) => s.enabled) : []))
            .catch(() => undefined);
    }, [serverUrl]);

    const textModels = useMemo(() => {
        const list = pickTextModels(catalog);
        return list.length ? list : [textModel || "gpt-4o-mini"];
    }, [catalog, textModel]);

    const send = useCallback(async () => {
        const content = input.trim();
        if (!content) return;
        if (!fitKey) {
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        const userMsg: Msg = { id: uid(), role: "user", text: content };
        const pending: Msg = { id: uid(), role: "assistant", text: "", busy: true };
        setMsgs((m) => [...m, userMsg, pending]);
        setInput("");
        setBusy(true);

        const selectedSkills = skills.filter((s) => skillIds.includes(s.id));
        const system = selectedSkills.length
            ? `${SYSTEM_PROMPT}\n\n当前启用的 Skill：\n${selectedSkills.map((s) => `- ${s.name}：${s.content.slice(0, 400)}`).join("\n")}`
            : SYSTEM_PROMPT;

        const history: ChatMessage[] = [
            { role: "system", content: system },
            ...msgs
                .filter((m) => !m.busy)
                .slice(-8)
                .map((m) => ({ role: m.role, content: m.text } as ChatMessage)),
            { role: "user", content },
        ];

        try {
            const reply = await chatCompletion({ fitBaseUrl, fitKey, model: textModel, messages: history });
            setMsgs((m) => m.map((x) => (x.id === pending.id ? { ...x, text: reply || "（空回复）", busy: false } : x)));
        } catch (e) {
            setMsgs((m) =>
                m.map((x) =>
                    x.id === pending.id
                        ? { ...x, text: `请求失败：${e instanceof Error ? e.message : "未知错误"}`, busy: false }
                        : x,
                ),
            );
        } finally {
            setBusy(false);
            setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 200);
        }
    }, [fitBaseUrl, fitKey, input, msgs, skillIds, skills, textModel]);

    const drawFrom = useCallback(
        async (msgId: string, prompts: string[]) => {
            if (!prompts.length) return;
            if (!fitKey) {
                Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
                return;
            }
            setBusy(true);
            try {
                const results: string[] = [];
                for (const p of prompts.slice(0, 3)) {
                    const items = await generateImages({
                        fitBaseUrl,
                        fitKey,
                        prompt: p,
                        model: imageModel,
                        size: "1024x1024",
                        n: 1,
                    });
                    for (const item of items) {
                        const uri = item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;
                        if (uri) results.push(uri);
                    }
                }
                setMsgs((m) => m.map((x) => (x.id === msgId ? { ...x, images: [...(x.images ?? []), ...results] } : x)));
            } catch (e) {
                Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
            } finally {
                setBusy(false);
            }
        },
        [fitBaseUrl, fitKey, imageModel],
    );

    const saveToAlbum = useCallback(async (uri: string) => {
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
        try {
            await MediaLibrary.createAssetAsync(uri);
            Alert.alert("已保存", "图片进了系统相册。");
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        }
    }, []);

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44 }} contentContainerStyle={styles.modelRow}>
                {textModels.map((m) => (
                    <Chip key={m} label={m} active={textModel === m} onPress={() => setTextModel(m)} />
                ))}
            </ScrollView>

            {skills.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 40 }} contentContainerStyle={styles.skillRow}>
                    {skills.map((s) => (
                        <Chip
                            key={s.id}
                            label={s.name}
                            active={skillIds.includes(s.id)}
                            onPress={() =>
                                setSkillIds((ids) => (ids.includes(s.id) ? ids.filter((x) => x !== s.id) : [...ids, s.id].slice(0, 5)))
                            }
                        />
                    ))}
                </ScrollView>
            ) : null}

            <FlatList
                ref={listRef}
                data={msgs}
                keyExtractor={(m) => m.id}
                contentContainerStyle={{ padding: 14, paddingBottom: 20, gap: 12 }}
                ListEmptyComponent={
                    <View style={{ gap: 10, paddingTop: 20 }}>
                        <Text style={styles.emptyTitle}>说一句创作目标</Text>
                        <Text style={styles.emptyText}>
                            例如「做一套咖啡店秋季新品海报，暖色调，三点布光，适合小红书」。它会先给方案，再给英文图片提示词，点一下就能出图。
                        </Text>
                    </View>
                }
                renderItem={({ item }) => {
                    const prompts = item.role === "assistant" ? extractPrompts(item.text) : [];
                    return (
                        <View style={[styles.bubble, item.role === "user" ? styles.bubbleUser : styles.bubbleBot]}>
                            {item.busy ? (
                                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                                    <ActivityIndicator color={c.accent} size="small" />
                                    <Text style={styles.bubbleText}>思考中…</Text>
                                </View>
                            ) : (
                                <Text style={styles.bubbleText} selectable>
                                    {item.text}
                                </Text>
                            )}

                            {item.images?.length ? (
                                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                                    {item.images.map((uri, i) => (
                                        <Pressable key={`${item.id}-${i}`} onPress={() => void saveToAlbum(uri)}>
                                            <Image source={{ uri }} style={{ width: 104, height: 104, borderRadius: radius.sm }} />
                                        </Pressable>
                                    ))}
                                </View>
                            ) : null}

                            {prompts.length ? (
                                <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                                    <Button
                                        title={`按这 ${prompts.length} 条提示词出图`}
                                        onPress={() => void drawFrom(item.id, prompts)}
                                        disabled={busy}
                                    />
                                    <Button
                                        title="看提示词"
                                        variant="ghost"
                                        onPress={() =>
                                            Alert.alert("提取到的图片提示词", prompts.join("\n\n").slice(0, 1500))
                                        }
                                    />
                                </View>
                            ) : null}
                        </View>
                    );
                }}
            />

            <View style={styles.inputBar}>
                <Input
                    value={input}
                    onChangeText={setInput}
                    placeholder="描述创作目标，或让我继续操作"
                    multiline
                    style={{ flex: 1, minHeight: 44, maxHeight: 120 }}
                />
                <Button title={busy ? "…" : "发送"} onPress={() => void send()} disabled={busy} />
            </View>
        </KeyboardAvoidingView>
    );
}

const useStyles = makeStyles((c) => ({
    modelRow: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6, gap: 8 },
    skillRow: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
    bubble: { borderRadius: radius.lg, padding: 12, gap: 4, maxWidth: "92%" },
    bubbleUser: { alignSelf: "flex-end", backgroundColor: c.accentSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: c.accent },
    bubbleBot: { alignSelf: "flex-start", backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
    bubbleText: { color: c.text, fontSize: 14, lineHeight: 21 },
    emptyTitle: { color: c.text, fontSize: 17, fontWeight: "700", textAlign: "center" },
    emptyText: { color: c.textDim, fontSize: 12, lineHeight: 19, textAlign: "center", paddingHorizontal: 24 },
    inputBar: {
        flexDirection: "row",
        gap: 8,
        alignItems: "flex-end",
        padding: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: c.borderSoft,
        backgroundColor: c.bg,
    },
}));
