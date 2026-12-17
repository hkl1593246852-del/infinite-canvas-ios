import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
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
    Text,
    View,
} from "react-native";

import { generateImages, listCanvasProjects, saveCanvasProject } from "../lib/api";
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
import { matchSkillsForInput } from "../lib/agent-skills";
import { useHaptics } from "../lib/haptics";
import { useAppStore, useCatalogEndpoints, useImageBase, useImageKey, useTextBase, useTextKey } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Input } from "../lib/ui";

type Msg = { id: string; role: "user" | "assistant"; text: string; images?: string[]; busy?: boolean };
type Session = { id: string; title: string; messages: Msg[]; createdAt: string };
type CanvasLite = { id: string; title: string; nodes?: unknown[]; connections?: unknown[]; updatedAt?: string };

const SESSIONS_KEY = "infinite-canvas-ios-agent-sessions";
const MAX_SKILLS = 5;

const SYSTEM_PROMPT = `你是「无限画布」的创作助理，运行在手机端。规则：
1. 用中文回答，先给可执行方案（主体、风格、构图、光线、色彩、用途），再给英文图片提示词，每条以 PROMPT: 开头；
2. 需要往画布写内容时，在回答末尾输出一个 JSON 代码块，格式：
{"tool":"insert_text","title":"节点标题","content":"要写进画布的文字"}
{"tool":"insert_image","title":"节点标题","prompt":"英文图片提示词"}
3. 一次最多 3 个操作，不要输出 Markdown 表格。`;

const uid = (p = "m") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function extractPrompts(text: string): string[] {
    const lines = text.split(/\n+/).map((l) => l.trim());
    const tagged = lines.filter((l) => /^PROMPT:/i.test(l)).map((l) => l.replace(/^PROMPT:\s*/i, ""));
    if (tagged.length) return tagged;
    return lines.filter((l) => l.length > 20 && /[a-zA-Z]/.test(l) && !/[\u4e00-\u9fa5]/.test(l)).slice(0, 3);
}

/** 解析回答里的 JSON 工具指令 */
function extractTools(text: string): { tool: string; title?: string; content?: string; prompt?: string }[] {
    const out: { tool: string; title?: string; content?: string; prompt?: string }[] = [];
    const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
    let m: RegExpExecArray | null;
    while ((m = fence.exec(text))) {
        try {
            const parsed = JSON.parse(m[1].trim());
            if (parsed && typeof parsed.tool === "string") out.push(parsed);
        } catch {
            // 坏 JSON 跳过
        }
    }
    if (!out.length) {
        const inline = /\{"tool"\s*:\s*"[^"]+"[\s\S]*?\}/g;
        let n: RegExpExecArray | null;
        while ((n = inline.exec(text))) {
            try {
                const parsed = JSON.parse(n[0]);
                if (parsed && typeof parsed.tool === "string") out.push(parsed);
            } catch {
                // ignore
            }
        }
    }
    return out.slice(0, 3);
}

export default function AgentScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const router = useRouter();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const fitBaseUrl = useTextBase();
    const imageBaseUrl = useImageBase();
    const fitKey = useTextKey();
    const imageKey = useImageKey();
    const catalogEndpoints = useCatalogEndpoints();
    const customModels = useAppStore((s) => s.customModels);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [skills, setSkills] = useState<AgentSkill[]>([]);
    const [skillIds, setSkillIds] = useState<string[]>([]);
    const [textModel, setTextModel] = useState("");
    const [imageModel, setImageModel] = useState("gpt-image-1");
    const [input, setInput] = useState("");
    const [sessions, setSessions] = useState<Session[]>([]);
    const [activeId, setActiveId] = useState<string>("");
    const [busy, setBusy] = useState(false);
    const [canvases, setCanvases] = useState<CanvasLite[]>([]);
    const [targetId, setTargetId] = useState<string>("");
    const listRef = useRef<FlatList<Msg>>(null);

    const active = sessions.find((s) => s.id === activeId) ?? null;
    const msgs = active?.messages ?? [];

    const persist = useCallback(async (next: Session[]) => {
        setSessions(next);
        await AsyncStorage.setItem(SESSIONS_KEY, JSON.stringify(next.slice(0, 30)));
    }, []);

    const updateActive = useCallback((fn: (s: Session) => Session) => {
        setSessions((prev) => {
            const next = prev.map((s) => (s.id === activeId ? fn(s) : s));
            void AsyncStorage.setItem(SESSIONS_KEY, JSON.stringify(next.slice(0, 30)));
            return next;
        });
    }, [activeId]);

    useEffect(() => {
        fetchCatalog(catalogEndpoints)
            .then((res) => {
                setCatalog(res);
                const t = pickTextModels(res);
                const i = pickImageModels(res);
                if (t.length) setTextModel(t[0]);
                if (i.length) setImageModel(i[0]);
            })
            .catch(() => undefined);
        fetchAgentSkills(serverUrl)
            .then((list) => setSkills(Array.isArray(list) ? list.filter((s) => s.enabled) : []))
            .catch(() => undefined);
        if (token) {
            listCanvasProjects(serverUrl, token)
                .then((list) => {
                    const lite = (list ?? []) as CanvasLite[];
                    setCanvases(lite);
                    if (lite.length) setTargetId(lite[0].id);
                })
                .catch(() => undefined);
        }
        AsyncStorage.getItem(SESSIONS_KEY)
            .then((raw) => {
                if (!raw) {
                    const first: Session = { id: uid("s"), title: "新会话", messages: [], createdAt: new Date().toISOString() };
                    setSessions([first]);
                    setActiveId(first.id);
                    return;
                }
                const list = JSON.parse(raw) as Session[];
                if (!list.length) return;
                setSessions(list);
                setActiveId(list[0].id);
            })
            .catch(() => undefined);
    }, [fitBaseUrl, fitKey, serverUrl, token]);

    const textModels = useMemo(() => {
        const list = pickTextModels(catalog);
        const manual = customModels.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
        const merged = [...new Set([...list, ...manual])];
        return merged.length ? merged : [textModel || "gpt-4o-mini"];
    }, [catalog, customModels, textModel]);

    const newSession = useCallback(() => {
        const s: Session = { id: uid("s"), title: "新会话", messages: [], createdAt: new Date().toISOString() };
        void persist([s, ...sessions]);
        setActiveId(s.id);
        h.tap();
    }, [h, persist, sessions]);

    const deleteSession = useCallback(
        (id: string) => {
            const next = sessions.filter((s) => s.id !== id);
            h.warn();
            if (!next.length) {
                const s: Session = { id: uid("s"), title: "新会话", messages: [], createdAt: new Date().toISOString() };
                void persist([s]);
                setActiveId(s.id);
                return;
            }
            void persist(next);
            if (activeId === id) setActiveId(next[0].id);
        },
        [activeId, h, persist, sessions],
    );

    const appendNode = useCallback(
        async (node: Record<string, unknown>) => {
            if (!token) {
                Alert.alert("先登录", "写入画布需要登录账号。");
                return false;
            }
            const target = canvases.find((x) => x.id === targetId);
            if (!target) {
                Alert.alert("没有目标画布", "先回首页建一张画布。");
                return false;
            }
            const nodes = (target.nodes ?? []) as unknown[];
            const spot = { x: 32 + (nodes.length % 3) * 178, y: 56 + Math.floor(nodes.length / 3) * 190 };
            const updated = {
                ...target,
                nodes: [...nodes, { ...node, position: spot }],
                connections: target.connections ?? [],
                updatedAt: new Date().toISOString(),
            };
            await saveCanvasProject(serverUrl, token, updated as never);
            setCanvases((list) => list.map((x) => (x.id === target.id ? (updated as CanvasLite) : x)));
            return true;
        },
        [canvases, serverUrl, targetId, token],
    );

    const runTools = useCallback(
        async (tools: { tool: string; title?: string; content?: string; prompt?: string }[]) => {
            const results: string[] = [];
            for (const t of tools) {
                try {
                    if (t.tool === "insert_text") {
                        const ok = await appendNode({
                            id: uid("text"),
                            type: "text",
                            title: (t.title ?? "Agent 文本").slice(0, 24),
                            width: 220,
                            height: 110,
                            metadata: { status: "idle", content: t.content ?? "" },
                        });
                        results.push(ok ? `文本「${t.title ?? "未命名"}」已写入画布` : "写入失败");
                    } else if (t.tool === "insert_image") {
                        if (!fitKey) {
                            results.push("没填令牌，图片没生成");
                            continue;
                        }
                        const items = await generateImages({
                            fitBaseUrl,
                            fitKey,
                            prompt: t.prompt ?? t.content ?? "",
                            model: imageModel,
                            size: "1024x1024",
                            n: 1,
                        });
                        const item = items[0];
                        const uri = item?.b64_json ? `data:image/png;base64,${item.b64_json}` : item?.url;
                        if (!uri) {
                            results.push("图片接口没返回结果");
                            continue;
                        }
                        const ok = await appendNode({
                            id: uid("image"),
                            type: "image",
                            title: (t.title ?? "Agent 图片").slice(0, 24),
                            width: 150,
                            height: 168,
                            metadata: { status: "success", prompt: t.prompt, references: [uri] },
                        });
                        results.push(ok ? `图片「${t.title ?? "未命名"}」已写入画布` : "写入失败");
                    }
                } catch (e) {
                    results.push(`执行失败：${e instanceof Error ? e.message : "未知"}`);
                }
            }
            return results;
        },
        [appendNode, fitBaseUrl, fitKey, imageModel],
    );

    const send = useCallback(async () => {
        const content = input.trim();
        if (!content) return;
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        const userMsg: Msg = { id: uid(), role: "user", text: content };
        const pending: Msg = { id: uid(), role: "assistant", text: "", busy: true };
        updateActive((s) => ({
            ...s,
            title: s.messages.length ? s.title : content.slice(0, 16),
            messages: [...s.messages, userMsg, pending],
        }));
        setInput("");
        setBusy(true);

        const manual = skills.filter((s) => skillIds.includes(s.id));
        const auto = manual.length ? [] : matchSkillsForInput(content, skills, 1);
        const selected = [...manual, ...auto];
        const system = selected.length
            ? `${SYSTEM_PROMPT}\n\n当前启用的 Skill：\n${selected.map((s) => `- ${s.name}：${s.content.slice(0, 2000)}`).join("\n")}`
            : SYSTEM_PROMPT;

        const history: ChatMessage[] = [
            { role: "system", content: system },
            ...msgs
                .filter((m) => !m.busy)
                .slice(-10)
                .map((m) => ({ role: m.role, content: m.text } as ChatMessage)),
            { role: "user", content },
        ];

        try {
            const reply = await chatCompletion({ fitBaseUrl, fitKey, model: textModel, messages: history });
            const tools = extractTools(reply);
            const results = tools.length ? await runTools(tools) : [];
            const suffix = results.length ? `\n\n—— 画布操作 ——\n${results.join("\n")}` : "";
            updateActive((s) => ({
                ...s,
                messages: s.messages.map((m) =>
                    m.id === pending.id ? { ...m, text: (reply || "（空回复）") + suffix, busy: false } : m,
                ),
            }));
            if (results.length) h.success();
        } catch (e) {
            updateActive((s) => ({
                ...s,
                messages: s.messages.map((m) =>
                    m.id === pending.id ? { ...m, text: `请求失败：${e instanceof Error ? e.message : "未知错误"}`, busy: false } : m,
                ),
            }));
            h.error();
        } finally {
            setBusy(false);
            setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 200);
        }
    }, [fitBaseUrl, fitKey, h, imageModel, input, msgs, runTools, skillIds, skills, textModel, updateActive]);

    const drawFrom = useCallback(
        async (msgId: string, prompts: string[]) => {
            if (!prompts.length || !fitKey) return;
            setBusy(true);
            try {
                const results: string[] = [];
                for (const p of prompts.slice(0, 3)) {
                    const items = await generateImages({ fitBaseUrl: imageBaseUrl, fitKey: imageKey, prompt: p, model: imageModel, size: "1024x1024", n: 1 });
                    for (const item of items) {
                        const uri = item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;
                        if (uri) results.push(uri);
                    }
                }
                updateActive((s) => ({
                    ...s,
                    messages: s.messages.map((m) => (m.id === msgId ? { ...m, images: [...(m.images ?? []), ...results] } : m)),
                }));
                h.success();
            } catch (e) {
                Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
            } finally {
                setBusy(false);
            }
        },
        [fitBaseUrl, fitKey, h, imageModel, updateActive],
    );

    const saveToAlbum = useCallback(
        async (uri: string) => {
            const perm = await MediaLibrary.requestPermissionsAsync();
            if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
            try {
                await MediaLibrary.createAssetAsync(uri);
                h.success();
                Alert.alert("已保存", "图片进了系统相册。");
            } catch (e) {
                Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h],
    );

    const targetTitle = canvases.find((x) => x.id === targetId)?.title ?? "未选画布";
    const pickTarget = useCallback(() => {
        if (!canvases.length) {
            Alert.alert("还没有画布", "先回首页新建一张。");
            return;
        }
        Alert.alert("写入哪张画布", targetTitle, [
            ...canvases.slice(0, 4).map((cv) => ({ text: cv.title || "未命名", onPress: () => setTargetId(cv.id) })),
            { text: "取消", style: "cancel" as const },
        ]);
    }, [canvases, targetTitle]);

    return (
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={styles.topRow}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                    <Pressable style={[styles.sessionChip, { borderColor: c.accent }]} onPress={() => router.push("/drama")}>
                        <Text style={[styles.sessionText, styles.sessionTextActive]}>短剧剧本</Text>
                    </Pressable>
                    {sessions.map((s) => (
                        <Pressable
                            key={s.id}
                            onPress={() => {
                                h.select();
                                setActiveId(s.id);
                            }}
                            onLongPress={() => deleteSession(s.id)}
                            style={[styles.sessionChip, s.id === activeId && styles.sessionChipActive]}
                        >
                            <Text style={[styles.sessionText, s.id === activeId && styles.sessionTextActive]} numberOfLines={1}>
                                {s.title || "新会话"}
                            </Text>
                        </Pressable>
                    ))}
                    <Pressable style={styles.sessionChip} onPress={newSession}>
                        <Text style={styles.sessionText}>＋ 新会话</Text>
                    </Pressable>
                </ScrollView>
            </View>

            <View style={styles.topRow}>
                <Pressable style={styles.targetChip} onPress={pickTarget}>
                    <Text style={styles.targetText} numberOfLines={1}>
                        写入：{targetTitle}
                    </Text>
                </Pressable>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                    {textModels.slice(0, 6).map((m) => (
                        <Chip key={m} label={m} active={textModel === m} onPress={() => setTextModel(m)} />
                    ))}
                </ScrollView>
            </View>

            {skills.length ? (
                <View style={styles.topRow}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                        {skills.map((s) => (
                            <Chip
                                key={s.id}
                                label={s.name}
                                active={skillIds.includes(s.id)}
                                onPress={() =>
                                    setSkillIds((ids) =>
                                        ids.includes(s.id) ? ids.filter((x) => x !== s.id) : [...ids, s.id].slice(0, MAX_SKILLS),
                                    )
                                }
                            />
                        ))}
                    </ScrollView>
                </View>
            ) : null}

            <FlatList
                ref={listRef}
                data={msgs}
                keyExtractor={(m) => m.id}
                contentContainerStyle={{ padding: gap.lg, paddingBottom: gap.lg, gap: gap.md }}
                ListEmptyComponent={
                    <View style={{ gap: gap.sm, paddingTop: gap.xl }}>
                        <Text style={styles.emptyTitle}>说一句创作目标</Text>
                        <Text style={styles.emptyText}>
                            它会先给方案与英文提示词，需要往画布写内容时输出 JSON 指令，App 直接执行：写文本节点、生成图片节点并挂到
                            「{targetTitle}」。
                        </Text>
                    </View>
                }
                renderItem={({ item }) => {
                    const prompts = item.role === "assistant" ? extractPrompts(item.text) : [];
                    return (
                        <View style={[styles.bubble, item.role === "user" ? styles.bubbleUser : styles.bubbleBot]}>
                            {item.busy ? (
                                <View style={{ flexDirection: "row", alignItems: "center", gap: gap.sm }}>
                                    <ActivityIndicator color={c.accent} size="small" />
                                    <Text style={styles.bubbleText}>思考中…</Text>
                                </View>
                            ) : (
                                <Text style={styles.bubbleText} selectable>
                                    {item.text}
                                </Text>
                            )}

                            {item.images?.length ? (
                                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: gap.sm, marginTop: gap.sm }}>
                                    {item.images.map((uri, i) => (
                                        <Pressable key={`${item.id}-${i}`} onPress={() => void saveToAlbum(uri)}>
                                            <Image source={{ uri }} style={styles.thumb} />
                                        </Pressable>
                                    ))}
                                </View>
                            ) : null}

                            {prompts.length ? (
                                <View style={{ flexDirection: "row", gap: gap.sm, marginTop: gap.md }}>
                                    <View style={{ flex: 1 }}>
                                        <Button title={`按这 ${prompts.length} 条出图`} onPress={() => void drawFrom(item.id, prompts)} disabled={busy} />
                                    </View>
                                    <View style={{ width: 88 }}>
                                        <Button
                                            title="看提示词"
                                            variant="ghost"
                                            onPress={() => Alert.alert("提取到的提示词", prompts.join("\n\n").slice(0, 1500))}
                                        />
                                    </View>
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
                    placeholder="描述创作目标，或让我继续操作画布"
                    multiline
                    style={styles.input}
                />
                <View style={{ width: 78 }}>
                    <Button title={busy ? "…" : "发送"} onPress={() => void send()} disabled={busy} />
                </View>
            </View>
        </KeyboardAvoidingView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    topRow: { paddingHorizontal: gap.md, paddingTop: gap.sm, gap: gap.sm, flexDirection: "row", alignItems: "center" },
    sessionChip: {
        maxWidth: 140,
        paddingHorizontal: gap.md,
        paddingVertical: 7,
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    sessionChipActive: { backgroundColor: c.accentSoft, borderColor: c.accent },
    sessionText: { color: c.textDim, fontSize: font.xs },
    sessionTextActive: { color: c.accent, fontWeight: "700" },
    targetChip: {
        maxWidth: 160,
        paddingHorizontal: gap.md,
        paddingVertical: 7,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    targetText: { color: c.text, fontSize: font.xs },
    bubble: { borderRadius: radius.lg, padding: gap.md, gap: gap.xs, maxWidth: "94%" },
    bubbleUser: { alignSelf: "flex-end", backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.accent },
    bubbleBot: { alignSelf: "flex-start", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
    bubbleText: { color: c.text, fontSize: font.md, lineHeight: 21 },
    thumb: { width: 104, height: 104, borderRadius: radius.sm },
    emptyTitle: { color: c.text, fontSize: font.lg, fontWeight: "700", textAlign: "center" },
    emptyText: { color: c.textDim, fontSize: font.sm, lineHeight: 19, textAlign: "center", paddingHorizontal: gap.xl },
    inputBar: {
        flexDirection: "row",
        gap: gap.sm,
        alignItems: "flex-end",
        padding: gap.md,
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
        backgroundColor: c.bg,
    },
    input: { flex: 1, minHeight: 44, maxHeight: 120 },
}));
