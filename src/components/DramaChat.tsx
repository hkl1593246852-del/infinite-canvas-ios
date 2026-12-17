import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    Text,
    View,
} from "react-native";

import {
    chatCompletion,
    fetchCatalog,
    pickTextModels,
    type Catalog,
    type ChatMessage,
} from "../lib/api-extra";
import {
    ALL_DRAMA_STYLES,
    DRAMA_STYLES,
    buildDramaChatSystemPrompt,
    type DramaStyle,
} from "../lib/drama";
import { useHaptics } from "../lib/haptics";
import { useAppStore, useCatalogEndpoints, useTextBase, useTextKey } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Input } from "../lib/ui";
import StylePicker from "./StylePicker";

type Msg = {
    id: string;
    role: "user" | "assistant";
    text: string;
    busy?: boolean;
};

const uid = (p = "m") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const DEFAULT_STYLE =
    DRAMA_STYLES.find((s) => s.styleId === "1779094923772_style") ?? DRAMA_STYLES[0];

const OPENING =
    "我是短剧编剧 Agent。把故事想法发给我，可以同时说题材、画面风格和集数，例如「现代都市，外卖员捡到会说话的猫，1 集」。我会先给故事设定，你确认后再写分集大纲和第 1 集正文。";

function initialMessages(): Msg[] {
    return [{ id: uid("a"), role: "assistant", text: OPENING }];
}

export default function DramaChat() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const textBase = useTextBase();
    const textKey = useTextKey();
    const catalogEndpoints = useCatalogEndpoints();
    const customModels = useAppStore((s) => s.customModels);

    const listRef = useRef<FlatList<Msg>>(null);
    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [textModel, setTextModel] = useState("");
    const [messages, setMessages] = useState<Msg[]>(initialMessages);
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [style, setStyle] = useState<DramaStyle>(DEFAULT_STYLE);
    const [styleOpen, setStyleOpen] = useState(false);

    useEffect(() => {
        let alive = true;
        fetchCatalog(catalogEndpoints)
            .then((res) => {
                if (!alive) return;
                setCatalog(res);
                const list = pickTextModels(res);
                if (list.length) setTextModel((prev) => prev || list[0]);
                else setTextModel((prev) => prev || "gpt-4o-mini");
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [catalogEndpoints]);

    const textModels = useMemo(() => {
        const list = pickTextModels(catalog);
        const manual = customModels
            .split(/[,，\s]+/)
            .map((x) => x.trim())
            .filter(Boolean);
        const merged = [...new Set([...list, ...manual])];
        return merged.length ? merged : [textModel || "gpt-4o-mini"];
    }, [catalog, customModels, textModel]);

    const scrollToEnd = useCallback(() => {
        setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
    }, []);

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || busy) return;
        if (!textBase || !textKey) {
            Alert.alert("先配置文本接口", "到设置页填写文本 API 地址与 Key。");
            return;
        }
        const model = textModel || textModels[0] || "gpt-4o-mini";
        const found =
            ALL_DRAMA_STYLES.find((s) => text.includes(s.label)) ??
            ALL_DRAMA_STYLES.find((s) => text.includes(s.officialTitle));
        const styleForTurn = found ?? style;
        if (found) setStyle(found);
        const userMessage: Msg = { id: uid("u"), role: "user", text };
        const placeholder: Msg = { id: uid("a"), role: "assistant", text: "", busy: true };
        const baseMessages = [...messages, userMessage];
        setMessages([...baseMessages, placeholder]);
        setInput("");
        setBusy(true);
        scrollToEnd();
        try {
            const history: ChatMessage[] = [];
            let historyChars = 0;
            const source = baseMessages.filter((m) => !m.busy);
            for (let i = source.length - 1; i >= 0; i -= 1) {
                const m = source[i];
                if (history.length && historyChars + m.text.length > 12000) break;
                history.unshift({ role: m.role, content: m.text });
                historyChars += m.text.length;
            }
            const reply = await chatCompletion({
                fitBaseUrl: textBase,
                fitKey: textKey,
                model,
                messages: [{ role: "system", content: buildDramaChatSystemPrompt(styleForTurn) }, ...history],
                temperature: 0.85,
            });
            const normalized = reply.trim();
            if (!normalized) throw new Error("文本模型返回空内容");
            setMessages((prev) =>
                prev.map((m) => (m.id === placeholder.id ? { ...m, text: normalized, busy: false } : m)),
            );
            h.success();
        } catch (e) {
            setMessages((prev) =>
                prev.map((m) =>
                    m.id === placeholder.id
                        ? {
                              ...m,
                              text: `请求失败：${e instanceof Error ? e.message : "检查文本模型配置"}`,
                              busy: false,
                          }
                        : m,
                ),
            );
        } finally {
            setBusy(false);
            scrollToEnd();
        }
    }, [busy, h, input, messages, scrollToEnd, style, textBase, textKey, textModel, textModels]);

    return (
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={styles.topBar}>
                <Pressable style={styles.styleChip} onPress={() => setStyleOpen(true)}>
                    <Text style={styles.styleChipText} numberOfLines={1}>
                        画面风格：{style.label}
                    </Text>
                    <Text style={styles.styleChipAction}>更换</Text>
                </Pressable>
                <Text style={styles.modelText} numberOfLines={1}>
                    {textModel || "默认模型"}
                </Text>
            </View>

            <FlatList
                ref={listRef}
                data={messages}
                keyExtractor={(m) => m.id}
                style={styles.list}
                contentContainerStyle={styles.listContent}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={scrollToEnd}
                renderItem={({ item }) => (
                    <View style={[styles.bubble, item.role === "user" ? styles.userBubble : styles.botBubble]}>
                        {item.busy ? (
                            <View style={styles.thinking}>
                                <ActivityIndicator size="small" color={c.accent} />
                                <Text style={styles.bubbleText}>思考中…</Text>
                            </View>
                        ) : (
                            <Text selectable style={styles.bubbleText}>
                                {item.text}
                            </Text>
                        )}
                    </View>
                )}
            />

            <View style={styles.inputBar}>
                <Input
                    value={input}
                    onChangeText={setInput}
                    placeholder="说说你想写的短剧，或回复 Agent 的问题…"
                    multiline
                    style={styles.input}
                />
                <View style={{ width: 78 }}>
                    <Button
                        title="发送"
                        busy={busy}
                        disabled={!input.trim() || busy}
                        onPress={() => void send()}
                    />
                </View>
            </View>

            <StylePicker
                visible={styleOpen}
                value={style}
                onClose={() => setStyleOpen(false)}
                onSelect={setStyle}
            />
        </KeyboardAvoidingView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    topBar: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        paddingHorizontal: gap.md,
        paddingVertical: gap.xs,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    styleChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.xs,
        flex: 1,
        minWidth: 0,
        paddingHorizontal: gap.sm,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    styleChipText: { color: c.text, fontSize: font.xs, flexShrink: 1 },
    styleChipAction: { color: c.accent, fontSize: font.xs, fontWeight: "600" },
    modelText: { color: c.textDim, fontSize: font.xs, maxWidth: "38%" },
    list: { flex: 1 },
    listContent: { padding: gap.md, gap: gap.sm, paddingBottom: gap.lg },
    bubble: { borderRadius: radius.lg, padding: gap.md, maxWidth: "92%" },
    userBubble: { alignSelf: "flex-end", backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.accent },
    botBubble: { alignSelf: "flex-start", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
    bubbleText: { color: c.text, fontSize: font.md, lineHeight: 22 },
    thinking: { flexDirection: "row", alignItems: "center", gap: gap.sm },
    inputBar: {
        flexDirection: "row",
        alignItems: "flex-end",
        gap: gap.sm,
        paddingHorizontal: gap.md,
        paddingVertical: gap.sm,
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
        backgroundColor: c.bg,
    },
    input: { flex: 1, minHeight: 44, maxHeight: 130 },
}));
