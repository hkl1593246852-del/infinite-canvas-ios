import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, ScrollView, Text, TextInput, View } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";

import { fetchCatalog, pickTextModels } from "../lib/api-extra";
import type { DramaNodeSink } from "../lib/drama-production";
import {
    novelAgentGetThread,
    novelAgentStop,
    novelAgentSubmit,
    novelAgentSubscribe,
    type NovelAgentEvent,
    type NovelAgentThread,
} from "../lib/novel-agent";
import { useAppStore, useCatalogEndpoints, useTextBase, useTextKey } from "../lib/store";
import { gap, makeStyles, useColors } from "../lib/theme";
import { Button } from "../lib/ui";

const THREAD_KEY = "infinite-canvas:novel-agent-thread";
const TOOL_LABELS: Record<string, string> = {
    load_skill: "加载剧本技能",
    sandbox_read: "读取工作区",
    novel_script_manage: "保存剧本设置",
    novel_script_generate_story_outline: "写故事设定",
    novel_script_generate_episode_synopses: "写分集梗概",
    novel_script_generate_episode: "写单集正文",
    check_credit_quote: "计算积分报价",
    novel_script: "拆解角色场景与故事板",
    recommend_novel_style: "推荐制作风格",
    novel_setting_tool: "保存风格画幅",
    design_storyboard: "设计分镜与视频节点",
    run_node: "生成图片/视频节点",
};

type AgentToolStep = { id: string; name: string; status: "running" | "ok" | "failed" };
type ChatItem = { id: string; role: "user" | "assistant"; text: string; tools?: AgentToolStep[] };
type AgentNode = {
    id?: string;
    kind?: string;
    title?: string;
    url?: string;
    status?: string;
    prompt?: string;
    error?: string;
    generation?: Record<string, unknown>;
    [key: string]: unknown;
};
type AgentAsset = {
    id?: string;
    kind?: string;
    title?: string;
    content?: string;
    path?: string;
    [key: string]: unknown;
};
type StyleOption = { title?: string; category?: string; prompt?: string };

const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

function AgentVideo({ uri }: { uri: string }) {
    const player = useVideoPlayer(uri, (p) => {
        p.loop = true;
    });
    return <VideoView style={{ width: 170, height: 96, borderRadius: 8, backgroundColor: "#000" }} player={player} nativeControls contentFit="cover" />;
}

export default function DramaAgentPanel({ sink }: { sink?: DramaNodeSink }) {
    const c = useColors();
    const styles = useStyles();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const catalogEndpoints = useCatalogEndpoints();
    const textBase = useTextBase();
    const textKey = useTextKey();
    const modelText = useAppStore((s) => s.modelText);
    const [fallbackModel, setFallbackModel] = useState("");
    const [threadId, setThreadId] = useState("");
    const [threadStyle, setThreadStyle] = useState("");
    const [chat, setChat] = useState<ChatItem[]>([]);
    const [assets, setAssets] = useState<AgentAsset[]>([]);
    const [nodes, setNodes] = useState<AgentNode[]>([]);
    const [styleOptions, setStyleOptions] = useState<StyleOption[]>([]);
    const [creditUsed, setCreditUsed] = useState(0);
    const [ratioChoice, setRatioChoice] = useState("9:16");
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState("");
    const [error, setError] = useState("");
    const alive = useRef(true);
    const liveId = useRef("");
    const runId = useRef("");
    const scrollRef = useRef<ScrollView>(null);
    const syncedAssets = useRef<Set<string>>(new Set());
    const syncedNodes = useRef<Set<string>>(new Set());
    const sinkRef = useRef(sink);
    sinkRef.current = sink;

    const dolaBase = useMemo(() => {
        const base = serverUrl.trim().replace(/\/+$/, "");
        return base ? `${base}/api/dola` : "";
    }, [serverUrl]);
    const textModel = modelText.trim() || fallbackModel;
    const ready = Boolean(dolaBase && textBase && textKey && textModel);

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
        };
    }, []);

    useEffect(() => {
        if (modelText.trim()) {
            setFallbackModel("");
            return;
        }
        let gone = false;
        void fetchCatalog(catalogEndpoints)
            .then((catalog) => {
                if (gone) return;
                setFallbackModel(pickTextModels(catalog)[0] ?? "");
            })
            .catch(() => undefined);
        return () => {
            gone = true;
        };
    }, [catalogEndpoints, modelText]);

    const rebuiltChat = (thread: NovelAgentThread): ChatItem[] => {
        const out: ChatItem[] = [];
        for (const item of (thread.messages ?? []).slice(-24)) {
            const text = String(item.content ?? "");
            if (!text || text.startsWith("工具结果：")) continue;
            if (item.role === "assistant" && text.trim().startsWith("{")) {
                try {
                    const parsed = JSON.parse(text) as { tool?: string };
                    if (parsed.tool) continue;
                } catch {
                    /* keep */
                }
            }
            out.push({ id: uid(item.role === "user" ? "u" : "a"), role: item.role === "user" ? "user" : "assistant", text });
        }
        return out;
    };

    const syncNewArtifacts = useCallback((thread: NovelAgentThread, addNew: boolean) => {
        const assetsNow = (thread.assets ?? []) as AgentAsset[];
        const nodesNow = (thread.nodes ?? []) as AgentNode[];
        if (!addNew) {
            for (const a of assetsNow) if (a.id) syncedAssets.current.add(String(a.id));
            for (const n of nodesNow) if (n.id && n.url) syncedNodes.current.add(String(n.id));
            return;
        }
        const sinkNow = sinkRef.current;
        for (const a of assetsNow) {
            const id = String(a.id ?? "");
            if (!id || syncedAssets.current.has(id)) continue;
            syncedAssets.current.add(id);
            const content = String(a.content ?? "");
            if (content && sinkNow?.addText) {
                void Promise.resolve(sinkNow.addText(String(a.title ?? "短剧产物"), content)).catch(() => undefined);
            }
        }
        for (const n of nodesNow) {
            const id = String(n.id ?? "");
            const url = String(n.url ?? "");
            if (!id || !url || syncedNodes.current.has(id)) continue;
            syncedNodes.current.add(id);
            if (n.kind === "image" && sinkNow?.addImage) {
                void Promise.resolve(sinkNow.addImage(String(n.title ?? "短剧形象图"), url, String(n.prompt ?? ""), id)).catch(() => undefined);
            }
            if (n.kind === "video" && sinkNow?.addVideo) {
                void Promise.resolve(sinkNow.addVideo(String(n.title ?? "短剧视频"), url, String(n.prompt ?? ""))).catch(() => undefined);
            }
        }
    }, []);

    const applyThread = useCallback(
        (thread: NovelAgentThread, addNew: boolean) => {
            setAssets((thread.assets ?? []) as AgentAsset[]);
            setNodes((thread.nodes ?? []) as AgentNode[]);
            setCreditUsed(Number(thread.credit_used ?? 0));
            setThreadStyle(String((thread.settings ?? {}).style_title ?? ""));
            setRatioChoice(String((thread.settings ?? {}).ratio ?? "9:16"));
            syncNewArtifacts(thread, addNew);
        },
        [syncNewArtifacts],
    );

    useEffect(() => {
        if (!dolaBase) return;
        let gone = false;
        void AsyncStorage.getItem(THREAD_KEY)
            .then(async (stored) => {
                if (!stored || gone) return;
                setThreadId(stored);
                try {
                    const thread = await novelAgentGetThread(dolaBase, "", stored);
                    if (gone) return;
                    applyThread(thread, false);
                    setChat((prev) => (prev.length ? prev : rebuiltChat(thread)));
                } catch {
                    /* 旧线程取不到时保留输入，下一轮会建新线程 */
                }
            })
            .catch(() => undefined);
        return () => {
            gone = true;
        };
        // 只在初始挂载或 base 变化时读取一次线程
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dolaBase]);

    const handleEvent = useCallback((event: NovelAgentEvent, assistantId: string) => {
        if (!alive.current) return;
        const updateAssistant = (updater: (item: ChatItem) => ChatItem) => {
            setChat((prev) => prev.map((item) => (item.id === assistantId ? updater(item) : item)));
        };
        if (event.type === "tool_call") {
            const step: AgentToolStep = {
                id: String(event.call_id ?? uid("call")),
                name: String(event.name ?? ""),
                status: "running",
            };
            updateAssistant((item) => ({ ...item, tools: [...(item.tools ?? []), step] }));
            setStatus(`${TOOL_LABELS[step.name] ?? step.name}…`);
        } else if (event.type === "tool_result") {
            const id = String(event.call_id ?? "");
            const failed = event.ok === false;
            updateAssistant((item) => ({
                ...item,
                tools: (item.tools ?? []).map((t) => (t.id === id ? { ...t, status: failed ? "failed" : "ok" } : t)),
            }));
        } else if (event.type === "message_delta") {
            const text = typeof event.text === "string" ? event.text : String(event.delta ?? "");
            updateAssistant((item) => ({ ...item, text }));
        } else if (event.type === "message") {
            updateAssistant((item) => ({ ...item, text: String(event.text ?? item.text) }));
            setStatus("已完成");
        } else if (event.type === "style_options") {
            const data = event.data as { styles?: StyleOption[]; ratios?: string[] } | undefined;
            if (Array.isArray(data?.styles)) setStyleOptions(data.styles.filter((s) => s?.title));
        } else if (event.type === "asset") {
            const asset = event.asset as AgentAsset | undefined;
            if (asset?.id) {
                setAssets((prev) => {
                    const exists = prev.some((a) => a.id === asset.id);
                    return exists ? prev.map((a) => (a.id === asset.id ? { ...a, ...asset } : a)) : [...prev, asset];
                });
            }
        } else if (event.type === "node") {
            const node = event.node as AgentNode | undefined;
            if (node?.id) {
                setNodes((prev) => {
                    const exists = prev.some((n) => n.id === node.id);
                    return exists ? prev.map((n) => (n.id === node.id ? { ...n, ...node } : n)) : [...prev, node];
                });
            }
        } else if (event.type === "run_finished") {
            if (event.status === "failed") {
                setError(String(event.error ?? "Agent 运行失败"));
            } else if (event.status === "cancelled") {
                setStatus("已取消");
            }
        }
    }, []);

    const sendMessage = useCallback(
        async (override?: string) => {
            const message = (override ?? input).trim();
            if (!message || busy) return;
            if (!dolaBase) {
                setError("先在设置里填写画布服务器地址");
                return;
            }
            if (!textBase || !textKey || !textModel) {
                setError("先在设置里配置文本接口和文本模型");
                return;
            }
            setError("");
            setStatus("提交短剧任务…");
            setBusy(true);
            setInput("");
            setStyleOptions([]);
            const userId = uid("u");
            const assistantId = uid("a");
            liveId.current = assistantId;
            setChat((prev) => [
                ...prev,
                { id: userId, role: "user", text: message },
                { id: assistantId, role: "assistant", text: "", tools: [] },
            ]);
            setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
            try {
                const submitted = await novelAgentSubmit(dolaBase, "", {
                    ...(threadId ? { thread_id: threadId } : null),
                    message,
                    text_base_url: textBase,
                    text_api_key: textKey,
                    text_model: textModel,
                    api_mode: "chat",
                });
                if (!alive.current) return;
                setThreadId(submitted.thread_id);
                runId.current = submitted.run_id;
                await AsyncStorage.setItem(THREAD_KEY, submitted.thread_id);
                await novelAgentSubscribe(dolaBase, "", submitted.run_id, (event) => handleEvent(event, assistantId));
                if (!alive.current) return;
                const thread = await novelAgentGetThread(dolaBase, "", submitted.thread_id);
                if (!alive.current) return;
                applyThread(thread, true);
                setStatus("");
                setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
            } catch (e) {
                if (!alive.current) return;
                const msg = e instanceof Error ? e.message : "Agent 请求失败";
                setError(msg);
                setStatus("");
                setChat((prev) =>
                    prev.map((item) =>
                        item.id === assistantId && !item.text ? { ...item, text: `请求失败：${msg}` } : item,
                    ),
                );
            } finally {
                if (alive.current) setBusy(false);
            }
        },
        [applyThread, busy, dolaBase, handleEvent, input, textBase, textKey, textModel, threadId],
    );

    const newConversation = useCallback(() => {
        if (busy && runId.current && dolaBase) {
            void novelAgentStop(dolaBase, "", runId.current).catch(() => undefined);
        }
        setThreadId("");
        setBusy(false);
        setStatus("");
        setError("");
        setChat([]);
        setAssets([]);
        setNodes([]);
        setStyleOptions([]);
        setThreadStyle("");
        setCreditUsed(0);
        liveId.current = "";
        runId.current = "";
        syncedAssets.current.clear();
        syncedNodes.current.clear();
        void AsyncStorage.removeItem(THREAD_KEY).catch(() => undefined);
    }, [busy, dolaBase]);

    const showStylePicker = styleOptions.length > 0 && !busy && !threadStyle;

    return (
        <View style={styles.root}>
            <View style={styles.topbar}>
                <View style={{ flex: 1 }}>
                    <Text style={styles.topTitle}>服务端短剧 Agent</Text>
                    <Text style={styles.topSub} numberOfLines={1}>
                        {busy ? status || "运行中…" : `剧本 → 分析 → 风格 → 分镜 → 视频 · 已用积分 ${creditUsed}`}
                    </Text>
                </View>
                <Button title="新对话" variant="ghost" onPress={newConversation} />
            </View>
            {!ready ? (
                <View style={styles.notice}>
                    <Text style={styles.noticeText}>
                        {!dolaBase ? "先在设置里填写画布服务器地址" : "先在设置里配置文本接口、Key 和文本模型"}
                    </Text>
                </View>
            ) : null}
            <ScrollView
                ref={scrollRef}
                style={styles.chat}
                contentContainerStyle={styles.chatContent}
                onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
            >
                {chat.length === 0 ? (
                    <View style={styles.welcome}>
                        <Text style={styles.welcomeTitle}>短剧 Agent</Text>
                        <Text style={styles.welcomeText}>
                            把故事想法或小说原文发给我，我会按需要调用剧本技能、拆解角色场景、推荐风格、设计分镜并生成图片/视频节点。整套流程由服务端 Agent 工具循环执行，产物同步到当前画布。
                        </Text>
                    </View>
                ) : null}
                {chat.map((item) => (
                    <View key={item.id} style={item.role === "user" ? styles.userBubble : styles.assistantBubble}>
                        {item.role === "assistant" && item.tools?.length ? (
                            <View style={styles.tools}>
                                {item.tools.map((tool) => (
                                    <View key={tool.id} style={styles.toolRow}>
                                        {tool.status === "running" ? (
                                            <ActivityIndicator size="small" color={c.accent} />
                                        ) : (
                                            <Text style={[styles.toolDot, { color: tool.status === "failed" ? c.danger : c.success }]}>
                                                {tool.status === "failed" ? "✕" : "✓"}
                                            </Text>
                                        )}
                                        <Text style={styles.toolText}>
                                            {TOOL_LABELS[tool.name] ?? tool.name}
                                            {tool.status === "failed" ? " · 失败" : ""}
                                        </Text>
                                    </View>
                                ))}
                            </View>
                        ) : null}
                        {item.text ? (
                            <Text style={item.role === "user" ? styles.userText : styles.assistantText}>{item.text}</Text>
                        ) : !item.text && busy ? (
                            <Text style={styles.dots}>…</Text>
                        ) : null}
                    </View>
                ))}
                {assets.length ? (
                    <View style={styles.artifactBlock}>
                        <Text style={styles.blockTitle}>文字产物</Text>
                        {assets.slice(-8).map((asset, idx) => (
                            <View key={String(asset.id ?? idx)} style={styles.assetCard}>
                                <Text style={styles.assetTitle}>{String(asset.title ?? "剧本产物")}</Text>
                                <Text style={styles.assetExcerpt} numberOfLines={4}>
                                    {String(asset.content ?? "内容保存在画布节点里").replace(/\s+/g, " ").slice(0, 220)}
                                </Text>
                            </View>
                        ))}
                    </View>
                ) : null}
                {nodes.length ? (
                    <View style={styles.artifactBlock}>
                        <Text style={styles.blockTitle}>节点产物</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.nodeRow}>
                            {nodes.slice(-16).map((node, idx) => (
                                <View key={String(node.id ?? idx)} style={styles.nodeCard}>
                                    <Text style={styles.nodeTitle} numberOfLines={1}>
                                        {String(node.title ?? node.kind ?? "节点")}
                                    </Text>
                                    {node.url && node.kind === "image" ? (
                                        <Image source={{ uri: String(node.url) }} style={styles.nodeImage} />
                                    ) : null}
                                    {node.url && node.kind === "video" ? <AgentVideo uri={String(node.url)} /> : null}
                                    <Text style={styles.nodeStatus} numberOfLines={2}>
                                        {String(node.status ?? "")}
                                        {node.url ? " · 已生成" : ""}
                                        {node.error ? ` · ${String(node.error).slice(0, 40)}` : ""}
                                    </Text>
                                </View>
                            ))}
                        </ScrollView>
                    </View>
                ) : null}
                {showStylePicker ? (
                    <View style={styles.artifactBlock}>
                        <Text style={styles.blockTitle}>选择制作风格</Text>
                        <View style={styles.ratioRow}>
                            {["9:16", "16:9"].map((ratio) => (
                                <View key={ratio} style={styles.ratioChip}>
                                    <Text
                                        style={[styles.ratioText, ratioChoice === ratio ? { color: c.accent, fontWeight: "700" } : null]}
                                        onPress={() => setRatioChoice(ratio)}
                                    >
                                        {ratio}
                                    </Text>
                                </View>
                            ))}
                        </View>
                        {styleOptions.map((style, idx) => (
                            <View key={`${style.title}-${idx}`} style={styles.styleOption}>
                                <Text style={styles.styleTitle}>{style.title}</Text>
                                <Text style={styles.stylePrompt} numberOfLines={2}>
                                    {style.category ? `${style.category} · ` : ""}
                                    {style.prompt ?? ""}
                                </Text>
                                <Text
                                    style={styles.stylePick}
                                    onPress={() =>
                                        void sendMessage(`制作风格选择：${style.title}，画幅 ${ratioChoice}。`)
                                    }
                                >
                                    选择这个风格
                                </Text>
                            </View>
                        ))}
                    </View>
                ) : null}
                {error ? <Text style={styles.error}>{error}</Text> : null}
            </ScrollView>
            <View style={styles.composer}>
                <TextInput
                    value={input}
                    onChangeText={setInput}
                    placeholder="描述故事想法，或输入制作指令…"
                    placeholderTextColor={c.textFaint}
                    multiline
                    style={styles.input}
                />
                <Button
                    title="发送"
                    busy={busy}
                    disabled={!ready || !input.trim() || busy}
                    onPress={() => void sendMessage()}
                />
            </View>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    topbar: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
        backgroundColor: c.surface,
    },
    topTitle: { color: c.text, fontSize: 15, fontWeight: "700" },
    topSub: { color: c.textDim, fontSize: 12, marginTop: 3 },
    notice: { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: c.accentSoft },
    noticeText: { color: c.accent, fontSize: 12 },
    chat: { flex: 1 },
    chatContent: { padding: 14, gap: 12, paddingBottom: 24 },
    welcome: { padding: 16, borderRadius: 14, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
    welcomeTitle: { color: c.text, fontSize: 18, fontWeight: "700", marginBottom: 8 },
    welcomeText: { color: c.textDim, fontSize: 13, lineHeight: 21 },
    userBubble: {
        alignSelf: "flex-end",
        maxWidth: "88%",
        backgroundColor: c.accentSoft,
        borderRadius: 14,
        paddingHorizontal: 12,
        paddingVertical: 9,
    },
    assistantBubble: {
        alignSelf: "stretch",
        backgroundColor: c.surface,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: c.border,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 8,
    },
    userText: { color: c.text, fontSize: 14, lineHeight: 21 },
    assistantText: { color: c.text, fontSize: 14, lineHeight: 22 },
    dots: { color: c.textFaint, fontSize: 18 },
    tools: { gap: 5 },
    toolRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    toolDot: { fontSize: 13, fontWeight: "700", width: 14, textAlign: "center" },
    toolText: { color: c.textDim, fontSize: 12 },
    artifactBlock: { gap: 8, marginTop: 4 },
    blockTitle: { color: c.text, fontSize: 13, fontWeight: "700" },
    assetCard: {
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 12,
        padding: 10,
    },
    assetTitle: { color: c.text, fontSize: 13, fontWeight: "600", marginBottom: 4 },
    assetExcerpt: { color: c.textDim, fontSize: 12, lineHeight: 18 },
    nodeRow: { gap: 10, paddingVertical: 2 },
    nodeCard: {
        width: 178,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 12,
        padding: 8,
        gap: 6,
    },
    nodeTitle: { color: c.text, fontSize: 12, fontWeight: "600" },
    nodeImage: { width: 160, height: 96, borderRadius: 8, backgroundColor: c.bg },
    nodeStatus: { color: c.textFaint, fontSize: 11, lineHeight: 15 },
    ratioRow: { flexDirection: "row", gap: 8 },
    ratioChip: {
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
    },
    ratioText: { color: c.textDim, fontSize: 12 },
    styleOption: {
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 12,
        padding: 10,
        gap: 4,
    },
    styleTitle: { color: c.text, fontSize: 13, fontWeight: "600" },
    stylePrompt: { color: c.textDim, fontSize: 11, lineHeight: 16 },
    stylePick: { color: c.accent, fontSize: 12, fontWeight: "700", marginTop: 2 },
    error: { color: c.danger, fontSize: 12, lineHeight: 18 },
    composer: {
        flexDirection: "row",
        alignItems: "flex-end",
        gap: gap.sm,
        padding: 10,
        borderTopWidth: 1,
        borderTopColor: c.border,
        backgroundColor: c.surface,
    },
    input: {
        flex: 1,
        minHeight: 48,
        maxHeight: 130,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: c.border,
        paddingHorizontal: 12,
        paddingVertical: 10,
        color: c.text,
        fontSize: 14,
        backgroundColor: c.bg,
    },
}));
