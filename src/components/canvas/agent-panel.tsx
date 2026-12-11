import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { chatCompletion, pickTextModels, type Catalog, type ChatMessage } from "../../lib/api-extra";
import { useHaptics } from "../../lib/haptics";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

type Msg = { id: string; role: "user" | "assistant"; text: string; busy?: boolean };

const SYSTEM = `你是「无限画布」的画布助手，运行在手机里。规则：
1. 用中文回答，先给方案，再给英文图片提示词（每条以 PROMPT: 开头）；
2. 需要往画布写内容时，输出 JSON 代码块：{"tool":"insert_text","title":"…","content":"…"} 或 {"tool":"insert_image","title":"…","prompt":"…"}；
3. 一次最多 3 个操作，不要输出表格。`;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export type AgentTool = { tool: string; title?: string; content?: string; prompt?: string };

function extractTools(text: string): AgentTool[] {
    const out: AgentTool[] = [];
    const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
    let m: RegExpExecArray | null;
    while ((m = fence.exec(text))) {
        try {
            const parsed = JSON.parse(m[1].trim());
            if (parsed && typeof parsed.tool === "string") out.push(parsed);
        } catch {
            /* 跳过坏 JSON */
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
                /* ignore */
            }
        }
    }
    return out.slice(0, 3);
}

/** 画布内右侧 Agent 面板（对齐网页端的创作 Agent 侧栏） */
export function CanvasAgentPanel({
    visible,
    onClose,
    catalog,
    fitBaseUrl,
    fitKey,
    onApply,
}: {
    visible: boolean;
    onClose: () => void;
    catalog: Catalog | null;
    fitBaseUrl: string;
    fitKey: string;
    onApply: (tool: AgentTool) => Promise<void>;
}) {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const [msgs, setMsgs] = useState<Msg[]>([]);
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [model, setModel] = useState("");
    const listRef = useRef<FlatList<Msg>>(null);

    const models = useMemo(() => {
        const list = pickTextModels(catalog);
        const chosen = model || (list[0] ?? "gpt-4o-mini");
        return { list: list.length ? list : ["gpt-4o-mini"], chosen };
    }, [catalog, model]);

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text) return;
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "设置里填上 GouGouAPI 令牌。");
            return;
        }
        const user: Msg = { id: uid(), role: "user", text };
        const pending: Msg = { id: uid(), role: "assistant", text: "", busy: true };
        setMsgs((m) => [...m, user, pending]);
        setInput("");
        setBusy(true);

        const history: ChatMessage[] = [
            { role: "system", content: SYSTEM },
            ...msgs.filter((m) => !m.busy).slice(-8).map((m) => ({ role: m.role, content: m.text } as ChatMessage)),
            { role: "user", content: text },
        ];

        try {
            const reply = await chatCompletion({ fitBaseUrl, fitKey, model: models.chosen, messages: history });
            const tools = extractTools(reply);
            const notes: string[] = [];
            for (const t of tools) {
                try {
                    await onApply(t);
                    notes.push(t.tool === "insert_image" ? `已生成图片节点「${t.title ?? ""}」` : `已写入文本节点「${t.title ?? ""}」`);
                } catch (e) {
                    notes.push(`执行失败：${e instanceof Error ? e.message : "未知"}`);
                }
            }
            const suffix = notes.length ? `\n\n—— 画布操作 ——\n${notes.join("\n")}` : "";
            setMsgs((m) => m.map((x) => (x.id === pending.id ? { ...x, text: (reply || "（空回复）") + suffix, busy: false } : x)));
            if (notes.length) h.success();
        } catch (e) {
            setMsgs((m) =>
                m.map((x) => (x.id === pending.id ? { ...x, text: `失败：${e instanceof Error ? e.message : "未知"}`, busy: false } : x)),
            );
        } finally {
            setBusy(false);
            setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 150);
        }
    }, [busy, fitBaseUrl, fitKey, h, input, models.chosen, msgs, onApply]);

    if (!visible) return null;

    return (
        <View style={styles.root}>
            <View style={styles.head}>
                <Text style={styles.headTitle}>创作 Agent</Text>
                <Pressable onPress={onClose} hitSlop={8}>
                    <Text style={styles.headClose}>×</Text>
                </Pressable>
            </View>

            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.modelScroll}
                contentContainerStyle={styles.modelRow}
            >
                {models.list.slice(0, 6).map((m) => (
                    <Pressable
                        key={m}
                        onPress={() => setModel(m)}
                        style={[styles.modelChip, models.chosen === m && styles.modelChipActive]}
                    >
                        <Text style={[styles.modelText, models.chosen === m && { color: c.accent }]} numberOfLines={1}>
                            {m}
                        </Text>
                    </Pressable>
                ))}
            </ScrollView>

            <FlatList
                ref={listRef}
                data={msgs}
                keyExtractor={(m) => m.id}
                contentContainerStyle={{ padding: gap.md, gap: gap.sm }}
                ListEmptyComponent={
                    <View style={{ paddingTop: gap.xl, gap: gap.sm, alignItems: "center" }}>
                        <Text style={styles.emptyTitle}>从一个想法开始</Text>
                        <Text style={styles.emptyText}>描述故事、宣传片或现有素材，Agent 会与你沟通并直接操作当前画布</Text>
                    </View>
                }
                renderItem={({ item }) => (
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
                    </View>
                )}
            />

            <View style={styles.inputBar}>
                <TextInput
                    value={input}
                    onChangeText={setInput}
                    placeholder="描述创作目标，或让我继续操作画布"
                    placeholderTextColor={c.textFaint}
                    multiline
                    style={styles.input}
                />
                <Pressable style={[styles.sendBtn, busy && { opacity: 0.5 }]} onPress={() => void send()} disabled={busy}>
                    <Text style={styles.sendText}>↑</Text>
                </Pressable>
            </View>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        width: 320,
        backgroundColor: c.surface,
        borderLeftWidth: 1,
        borderLeftColor: c.border,
        paddingTop: gap.md,
    },
    head: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.md,
        paddingBottom: gap.sm,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    headTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    headClose: { color: c.textDim, fontSize: font.lg },
    modelScroll: { maxHeight: 42, flexGrow: 0 },
    modelRow: { paddingHorizontal: gap.md, paddingVertical: 6, gap: gap.sm, alignItems: "center" },
    modelChip: {
        paddingHorizontal: gap.md,
        paddingVertical: 6,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
        maxWidth: 150,
        alignSelf: "center",
    },
    modelChipActive: { borderColor: c.accent, backgroundColor: c.accentSoft },
    modelText: { color: c.textDim, fontSize: font.xs },
    bubble: { borderRadius: radius.lg, padding: gap.md, maxWidth: "96%" },
    bubbleUser: { alignSelf: "flex-end", backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.accent },
    bubbleBot: { alignSelf: "flex-start", backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.border },
    bubbleText: { color: c.text, fontSize: font.sm, lineHeight: 19 },
    emptyTitle: { color: c.text, fontSize: font.lg, fontWeight: "700", textAlign: "center" },
    emptyText: { color: c.textDim, fontSize: font.xs, lineHeight: 18, textAlign: "center", paddingHorizontal: gap.md },
    inputBar: {
        flexDirection: "row",
        alignItems: "flex-end",
        gap: gap.sm,
        padding: gap.md,
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
    },
    input: {
        flex: 1,
        minHeight: 42,
        maxHeight: 110,
        backgroundColor: c.bg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        color: c.text,
        fontSize: font.sm,
        paddingHorizontal: gap.md,
        paddingVertical: 9,
    },
    sendBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
    sendText: { color: c.accentText, fontSize: font.lg, fontWeight: "800" },
}));
