import AsyncStorage from "@react-native-async-storage/async-storage";
import {
    ArrowLeftRight,
    ArrowUp,
    Bot,
    Clock,
    Image as ImageIcon,
    Menu,
    PanelRightClose,
    Settings2,
    Sparkles,
    Trash2,
    Type,
    X,
    Square,
    Video as VideoIcon,
    Wand2,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Keyboard, Modal, PanResponder, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { chatCompletion, pickImageModels, pickTextModels, type Catalog, type ChatMessage } from "../../lib/api-extra";
import { useHaptics } from "../../lib/haptics";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

type NodeCard = { kind: "image" | "text"; title: string };
type Msg = { id: string; role: "user" | "assistant"; text: string; busy?: boolean; cards?: NodeCard[]; refs?: { id: string; label: string }[]; skills?: string[] };
type ChatSession = { id: string; title: string; updatedAt: string; msgs: Msg[] };

const CHAT_KEY = "infinite-canvas-agent-chats-v1";

const SYSTEM_AGENT = `你是「无限画布」的创作 Agent，运行在手机里。规则：
1. 用中文回答，先给方案，再给英文图片提示词（每条以 PROMPT: 开头）；
2. 需要往画布写内容时，输出 JSON 代码块：{"tool":"insert_text","title":"…","content":"…"} 或 {"tool":"insert_image","title":"…","prompt":"…"}；
3. 一次最多 3 个操作，不要输出表格。`;

const SYSTEM_CODEX = `你是「无限画布」的 Codex 模式助手。用中文、以工程师口吻回答：
1. 直接给可执行的改动清单与代码/命令；
2. 涉及画布时同样用 JSON 代码块 {"tool":"insert_text"|"insert_image", ...}；
3. 不寒暄，不总结，不解释你自己。`;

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

const IMAGE_SIZES = ["1:1", "16:9", "9:16", "4:3"];
const VIDEO_SIZES = ["16:9", "9:16", "1:1"];
const IMAGE_OPTS = ["1:1", "16:9", "9:16", "4:3", "3:4", "横图 1792×1024", "竖图 1024×1792"];
const VIDEO_OPTS = ["16:9", "9:16", "1:1", "4:3", "5s", "10s"];
const PRESETS = [
    { label: "故事分镜", text: "把这句故事拆成 6 个分镜，每个分镜配一句英文图片提示词：" },
    { label: "产品宣传片", text: "为这个产品写一支 15 秒宣传片的分镜脚本，并给出每个镜头的英文提示词：" },
    { label: "风格迁移", text: "把选中的图片换成赛博朋克夜景风格，保留构图和人物姿态。" },
];

/** 画布内右侧创作 Agent 面板（对齐网页端 canvas-assistant-panel.tsx + composer） */
export function CanvasAgentPanel({
    visible,
    onClose,
    catalog,
    fitBaseUrl,
    fitKey,
    onApply,
    onUpload,
    onOpenAssets,
    availableRefs = [],
}: {
    visible: boolean;
    onClose: () => void;
    catalog: Catalog | null;
    fitBaseUrl: string;
    fitKey: string;
    onApply: (tool: AgentTool) => Promise<void>;
    onUpload?: () => void;
    onOpenAssets?: () => void;
    availableRefs?: { id: string; label: string }[];
}) {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const insets = useSafeAreaInsets();
    const win = useWindowDimensions();
    const maxW = Math.round(win.width * 0.96);
    const [panelW, setPanelW] = useState(Math.min(420, Math.round(win.width * 0.94)));
    useEffect(() => {
        AsyncStorage.getItem("infinite-canvas:agent-width")
            .then((raw) => {
                const n = Number(raw);
                if (Number.isFinite(n) && n >= 280) setPanelW(Math.min(n, maxW));
            })
            .catch(() => undefined);
    }, [maxW]);
    useEffect(() => {
        const id = setTimeout(() => {
            void AsyncStorage.setItem("infinite-canvas:agent-width", String(Math.round(panelW))).catch(() => undefined);
        }, 400);
        return () => clearTimeout(id);
    }, [panelW]);
    const liveW = useRef({ w: panelW });
    liveW.current = { w: panelW };
    const resizeDrag = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => true,
            onPanResponderMove: (_, g) => {
                setPanelW(Math.min(maxW, Math.max(280, liveW.current.w - g.dx)));
            },
        }),
    ).current;
    const [kbHeight, setKbHeight] = useState(0);
    const [picker, setPicker] = useState<null | "image" | "video" | "model">(null);
    const [sessions, setSessions] = useState<ChatSession[]>([]);
    const [refs, setRefs] = useState<{ id: string; label: string }[]>([]);
    const [skills, setSkills] = useState<string[]>([]);
    const [refPicker, setRefPicker] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const sessionId = useRef(uid());

    useEffect(() => {
        AsyncStorage.getItem(CHAT_KEY)
            .then((raw) => {
                if (!raw) return;
                const parsed = JSON.parse(raw) as ChatSession[];
                if (Array.isArray(parsed)) setSessions(parsed);
            })
            .catch(() => undefined);
    }, []);

    // 自己跟随键盘：KAV 的 padding 不会挪动绝对定位的面板，只能靠键盘高度顶起来
    useEffect(() => {
        const show = Keyboard.addListener("keyboardWillShow", (e) => setKbHeight(e.endCoordinates.height));
        const hide = Keyboard.addListener("keyboardWillHide", () => setKbHeight(0));
        return () => {
            show.remove();
            hide.remove();
        };
    }, []);
    const [msgs, setMsgs] = useState<Msg[]>([]);
    useEffect(() => {
        if (!msgs.length) return;
        const first = msgs.find((m) => m.role === "user");
        const title = (first?.text ?? "新对话").slice(0, 24);
        const id = sessionId.current;
        setSessions((prev) => {
            const next = [{ id, title, updatedAt: new Date().toISOString(), msgs }, ...prev.filter((x) => x.id !== id)].slice(0, 30);
            void AsyncStorage.setItem(CHAT_KEY, JSON.stringify(next)).catch(() => undefined);
            return next;
        });
    }, [msgs]);

    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [codex, setCodex] = useState(false);
    const [model, setModel] = useState("");
    const [imageSize, setImageSize] = useState(IMAGE_SIZES[0]);
    const [videoSize, setVideoSize] = useState(VIDEO_SIZES[0]);
    const scrollRef = useRef<ScrollView>(null);

    const models = useMemo(() => {
        const list = pickTextModels(catalog);
        const chosen = model || (list[0] ?? "gpt-4o-mini");
        return { list: list.length ? list : ["gpt-4o-mini"], chosen };
    }, [catalog, model]);

    const imageModels = useMemo(() => pickImageModels(catalog), [catalog]);

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || busy) return;
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "设置里填上 GouGouAPI 令牌。");
            return;
        }
        const user: Msg = { id: uid(), role: "user", text, refs: [...refs], skills: [...skills] };
        const pending: Msg = { id: uid(), role: "assistant", text: "", busy: true };
        setMsgs((m) => [...m, user, pending]);
        setInput("");
        setRefs([]);
        setBusy(true);

        const hint = `\n当前画布偏好：图片尺寸 ${imageSize}，视频比例 ${videoSize}。`;
        const history: ChatMessage[] = [
            { role: "system", content: (codex ? SYSTEM_CODEX : SYSTEM_AGENT) + hint },
            ...msgs.filter((m) => !m.busy).slice(-8).map((m) => ({ role: m.role, content: m.text } as ChatMessage)),
            { role: "user", content: text },
        ];

        try {
            const reply = await chatCompletion({ fitBaseUrl, fitKey, model: models.chosen, messages: history });
            const tools = extractTools(reply);
            const notes: string[] = [];
            const cards: NodeCard[] = [];
            for (const t of tools) {
                try {
                    await onApply(t);
                    cards.push({ kind: t.tool === "insert_image" ? "image" : "text", title: t.title || (t.tool === "insert_image" ? "未命名图片" : "未命名文本") });
                } catch (e) {
                    notes.push(`执行失败：${e instanceof Error ? e.message : "未知"}`);
                }
            }
            const suffix = notes.length ? `\n\n${notes.join("\n")}` : "";
            setMsgs((m) =>
                m.map((x) => (x.id === pending.id ? { ...x, text: (reply || "（空回复）") + suffix, busy: false, cards } : x)),
            );
            if (notes.length) h.success();
        } catch (e) {
            setMsgs((m) => m.map((x) => (x.id === pending.id ? { ...x, text: `失败：${e instanceof Error ? e.message : "未知"}`, busy: false } : x)));
        } finally {
            setBusy(false);
            setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
        }
    }, [busy, codex, fitBaseUrl, fitKey, h, imageSize, input, models.chosen, msgs, onApply, videoSize]);

    if (!visible) return null;

    return (
        <View style={[styles.root, { width: panelW }, kbHeight > 0 ? { bottom: kbHeight } : null]}>
            <View style={styles.leftResize} {...resizeDrag.panHandlers}>
                <View style={styles.leftResizeBar} />
            </View>
            {/* 头部：Bot + 标题 + 切换按钮 | 设置 + 收起 */}
            <View style={[styles.head, { paddingTop: insets.top + 12 }]}>
                <View style={styles.headLeft}>
                    <Bot size={16} color={c.text} strokeWidth={2} />
                    <Text style={styles.headTitle}>{codex ? "Codex" : "创作 Agent"}</Text>
                    <Pressable
                        style={styles.swapBtn}
                        onPress={() => {
                            h.select();
                            setCodex((v) => !v);
                        }}
                        disabled={busy}
                    >
                        <ArrowLeftRight size={13} color={c.text} strokeWidth={2} />
                        <Text style={styles.swapText}>{codex ? "创作 Agent" : "Codex"}</Text>
                    </Pressable>
                </View>
                <View style={styles.headRight}>
                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setHistoryOpen(true)}>
                        <Clock size={16} color={c.textDim} strokeWidth={2} />
                    </Pressable>
                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setPicker("model")}>
                        <Settings2 size={16} color={c.textDim} strokeWidth={2} />
                    </Pressable>
                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={onClose}>
                        <PanelRightClose size={16} color={c.textDim} strokeWidth={2} />
                    </Pressable>
                </View>
            </View>

            {/* 正文 */}
            <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={styles.body}>
                {msgs.length === 0 ? (
                    <View style={styles.empty}>
                        <View style={styles.emptyIcon}>
                            <Sparkles size={20} color={c.textDim} strokeWidth={1.8} />
                        </View>
                        <Text style={styles.emptyTitle}>从一个想法开始</Text>
                        <Text style={styles.emptyText}>描述故事、宣传片或现有素材，Agent 会与你沟通并直接操作当前画布</Text>
                    </View>
                ) : (
                    msgs.map((m) => (
                        <View key={m.id} style={[styles.bubble, m.role === "user" ? styles.bubbleUser : styles.bubbleBot]}>
                            {m.busy ? (
                                <View style={{ flexDirection: "row", alignItems: "center", gap: gap.sm }}>
                                    <ActivityIndicator color={c.accent} size="small" />
                                    <Text style={styles.bubbleText}>思考中…</Text>
                                </View>
                            ) : (
                                <View style={{ gap: 6 }}>
                                    {m.refs?.length || m.skills?.length ? (
                                        <View style={styles.msgChips}>
                                            {(m.refs ?? []).map((r) => (
                                                <View key={r.id} style={styles.msgChip}>
                                                    <ImageIcon size={11} color={c.textDim} strokeWidth={2} />
                                                    <Text style={styles.msgChipText} numberOfLines={1}>
                                                        {r.label}
                                                    </Text>
                                                </View>
                                            ))}
                                            {(m.skills ?? []).map((sk) => (
                                                <View key={sk} style={[styles.msgChip, { borderColor: c.accent }]}>
                                                    <Sparkles size={11} color={c.accent} strokeWidth={2} />
                                                    <Text style={[styles.msgChipText, { color: c.accent }]}>{sk}</Text>
                                                </View>
                                            ))}
                                        </View>
                                    ) : null}
                                    <Text style={styles.bubbleText} selectable>
                                        {m.text}
                                    </Text>
                                    {(m.cards ?? []).map((cd, i) => (
                                        <View key={String(i)} style={styles.nodeCard}>
                                            {cd.kind === "image" ? (
                                                <ImageIcon size={14} color={c.accent} strokeWidth={2} />
                                            ) : (
                                                <Type size={14} color={c.textDim} strokeWidth={2} />
                                            )}
                                            <Text style={styles.nodeCardText} numberOfLines={1}>
                                                {cd.title}
                                            </Text>
                                        </View>
                                    ))}
                                </View>
                            )}
                        </View>
                    ))
                )}
            </ScrollView>

            {/* 输入器：网页端 px-2 pb-2 卡片 */}
            <View style={styles.composerOuter}>
                <View style={styles.composerCard}>
                    {refs.length || skills.length ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.composerChips}>
                            {refs.map((r) => (
                                <Pressable key={r.id} style={styles.composerChip} onPress={() => setRefs((prev) => prev.filter((x) => x.id !== r.id))}>
                                    <ImageIcon size={12} color={c.textDim} strokeWidth={2} />
                                    <Text style={styles.composerChipText} numberOfLines={1}>
                                        {r.label}
                                    </Text>
                                    <X size={11} color={c.textFaint} strokeWidth={2.4} />
                                </Pressable>
                            ))}
                            {skills.map((sk) => (
                                <Pressable key={sk} style={[styles.composerChip, { borderColor: c.accent }]} onPress={() => setSkills((prev) => prev.filter((x) => x !== sk))}>
                                    <Sparkles size={12} color={c.accent} strokeWidth={2} />
                                    <Text style={[styles.composerChipText, { color: c.accent }]}>{sk}</Text>
                                    <X size={11} color={c.textFaint} strokeWidth={2.4} />
                                </Pressable>
                            ))}
                        </ScrollView>
                    ) : null}
                    <TextInput
                        value={input}
                        onChangeText={setInput}
                        placeholder="描述创作目标，或让我继续操作画布"
                        placeholderTextColor={c.textFaint}
                        multiline
                        style={styles.composerInput}
                    />
                    <View style={styles.composerRow}>
                        <View style={styles.composerLeft}>
                            <Pressable
                                style={styles.iconBtn}
                                hitSlop={6}
                                onPress={() => setRefPicker(true)}
                            >
                                <Menu size={16} color={c.text} strokeWidth={2} />
                            </Pressable>
                            <Pressable
                                style={styles.iconBtn}
                                hitSlop={6}
                                onPress={() =>
                                    Alert.alert("快捷提示", undefined, [
                                        ...PRESETS.map((p) => ({
                                            text: p.label,
                                            onPress: () => {
                                                setInput(p.text);
                                                setSkills((prev) => (prev.includes(p.label) ? prev : [...prev, p.label]));
                                            },
                                        })),
                                        { text: "取消", style: "cancel" as const },
                                    ])
                                }
                            >
                                <Wand2 size={16} color={c.text} strokeWidth={2} />
                            </Pressable>
                            <Pressable style={styles.paramChip} onPress={() => setPicker("image")}>
                                <ImageIcon size={13} color={c.textDim} strokeWidth={2} />
                                <Text style={styles.paramText}>{imageSize}</Text>
                            </Pressable>
                            <Pressable style={styles.paramChip} onPress={() => setPicker("video")}>
                                <VideoIcon size={13} color={c.textDim} strokeWidth={2} />
                                <Text style={styles.paramText}>{videoSize}</Text>
                            </Pressable>
                        </View>
                        <View style={styles.composerRight}>
                            <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setPicker("model")}>
                                <Settings2 size={16} color={c.textDim} strokeWidth={2} />
                            </Pressable>
                            <Pressable
                                style={[styles.sendBtn, (busy || !input.trim()) && { opacity: 0.45 }]}
                                onPress={() => void send()}
                                disabled={busy || !input.trim()}
                            >
                                {busy ? (
                                    <Square size={14} color={c.accentText} strokeWidth={2.4} />
                                ) : (
                                    <ArrowUp size={16} color={c.accentText} strokeWidth={2.4} />
                                )}
                            </Pressable>
                        </View>
                    </View>
                </View>
            </View>
            <Modal visible={refPicker} transparent animationType="fade" onRequestClose={() => setRefPicker(false)}>
                <Pressable style={styles.sheetBackdrop} onPress={() => setRefPicker(false)}>
                    <View style={styles.sheet}>
                        <Text style={styles.sheetTitle}>引用画布节点</Text>
                        <ScrollView style={{ maxHeight: 380 }}>
                            <Pressable
                                style={styles.sheetRow}
                                onPress={() => {
                                    setRefPicker(false);
                                    onUpload?.();
                                }}
                            >
                                <Text style={styles.sheetRowText}>上传文件</Text>
                            </Pressable>
                            <Pressable
                                style={styles.sheetRow}
                                onPress={() => {
                                    setRefPicker(false);
                                    onOpenAssets?.();
                                }}
                            >
                                <Text style={styles.sheetRowText}>我的素材</Text>
                            </Pressable>
                            {availableRefs.map((r) => (
                                <Pressable
                                    key={r.id}
                                    style={styles.sheetRow}
                                    onPress={() => {
                                        setRefs((prev) => (prev.some((x) => x.id === r.id) ? prev : [...prev, r]));
                                        setRefPicker(false);
                                    }}
                                >
                                    <Text style={styles.sheetRowText} numberOfLines={1}>
                                        {r.label}
                                    </Text>
                                    {refs.some((x) => x.id === r.id) ? <View style={styles.sheetDot} /> : null}
                                </Pressable>
                            ))}
                            {availableRefs.length === 0 ? <Text style={styles.sheetRowText}>画布上还没有图片节点</Text> : null}
                        </ScrollView>
                    </View>
                </Pressable>
            </Modal>

            <Modal visible={historyOpen} transparent animationType="fade" onRequestClose={() => setHistoryOpen(false)}>
                <Pressable style={styles.sheetBackdrop} onPress={() => setHistoryOpen(false)}>
                    <View style={styles.sheet}>
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                            <Text style={styles.sheetTitle}>历史对话</Text>
                            <Pressable
                                onPress={() => {
                                    sessionId.current = uid();
                                    setMsgs([]);
                                    setHistoryOpen(false);
                                }}
                                style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border }}
                            >
                                <Text style={{ color: c.text, fontSize: font.xs }}>新对话</Text>
                            </Pressable>
                        </View>
                        <ScrollView style={{ maxHeight: 420 }}>
                            {sessions.length === 0 ? <Text style={styles.sheetRowText}>还没有历史对话</Text> : null}
                            {sessions.map((item) => (
                                <Pressable
                                    key={item.id}
                                    style={styles.sheetRow}
                                    onPress={() => {
                                        sessionId.current = item.id;
                                        setMsgs(item.msgs);
                                        setHistoryOpen(false);
                                        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 120);
                                    }}
                                >
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.sheetRowText} numberOfLines={1}>
                                            {item.title}
                                        </Text>
                                        <Text style={{ color: c.textFaint, fontSize: 10, marginTop: 2 }}>
                                            {new Date(item.updatedAt).toLocaleString()} · {item.msgs.length} 条
                                        </Text>
                                    </View>
                                    <Pressable
                                        hitSlop={8}
                                        onPress={() =>
                                            setSessions((prev) => {
                                                const next = prev.filter((x) => x.id !== item.id);
                                                void AsyncStorage.setItem(CHAT_KEY, JSON.stringify(next)).catch(() => undefined);
                                                return next;
                                            })
                                        }
                                    >
                                        <Trash2 size={14} color={c.danger} strokeWidth={2} />
                                    </Pressable>
                                </Pressable>
                            ))}
                        </ScrollView>
                    </View>
                </Pressable>
            </Modal>

            <Modal visible={picker !== null} transparent animationType="fade" onRequestClose={() => setPicker(null)}>
                <Pressable style={styles.sheetBackdrop} onPress={() => setPicker(null)}>
                    <View style={styles.sheet}>
                        <Text style={styles.sheetTitle}>
                            {picker === "model" ? "文本模型" : picker === "image" ? "图片参数" : "视频参数"}
                        </Text>
                        <ScrollView style={{ maxHeight: 360 }}>
                            {(picker === "model" ? models.list : picker === "image" ? IMAGE_OPTS : VIDEO_OPTS).map((v) => {
                                const on = picker === "model" ? models.chosen === v : picker === "image" ? imageSize === v : videoSize === v;
                                return (
                                    <Pressable
                                        key={v}
                                        style={styles.sheetRow}
                                        onPress={() => {
                                            if (picker === "model") setModel(v);
                                            else if (picker === "image") setImageSize(v);
                                            else setVideoSize(v);
                                            h.select();
                                            setPicker(null);
                                        }}
                                    >
                                        <Text style={[styles.sheetRowText, on ? { color: c.accent, fontWeight: "600" } : null]}>{v}</Text>
                                        {on ? <View style={styles.sheetDot} /> : null}
                                    </Pressable>
                                );
                            })}
                        </ScrollView>
                    </View>
                </Pressable>
            </Modal>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        backgroundColor: c.surface,
        borderLeftWidth: 1,
        borderLeftColor: c.border,
    },
    leftResize: { position: "absolute", left: -6, top: 0, bottom: 0, width: 16, alignItems: "center", justifyContent: "center", zIndex: 30 },
    leftResizeBar: { width: 3, height: 48, borderRadius: 2, backgroundColor: c.border },
    head: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: gap.sm,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    headLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 },
    headTitle: { color: c.text, fontSize: font.md, fontWeight: "600" },
    swapBtn: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 28,
        paddingHorizontal: 10,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: c.border,
    },
    swapText: { color: c.text, fontSize: font.xs },
    headRight: { flexDirection: "row", alignItems: "center", gap: 4 },
    iconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    body: { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 16, gap: gap.sm },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, paddingTop: 120 },
    emptyIcon: {
        width: 48,
        height: 48,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.surfaceAlt,
    },
    emptyTitle: { color: c.text, fontSize: font.lg, fontWeight: "500", marginTop: 16 },
    emptyText: { color: c.textDim, fontSize: font.sm, lineHeight: 22, textAlign: "center", marginTop: 8, maxWidth: 260 },
    sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.28)", justifyContent: "flex-end" },
    sheet: {
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.lg,
        borderTopRightRadius: radius.lg,
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 24,
        gap: 4,
    },
    sheetTitle: { color: c.textDim, fontSize: font.xs, fontWeight: "600", marginBottom: 6 },
    sheetRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12 },
    sheetRowText: { color: c.text, fontSize: font.md },
    sheetDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
    composerChips: { flexDirection: "row", gap: 6, paddingBottom: 8 },
    composerChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        maxWidth: 180,
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    composerChipText: { color: c.text, fontSize: 11 },
    msgChips: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginBottom: 2 },
    msgChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        maxWidth: 170,
        paddingHorizontal: 7,
        paddingVertical: 3,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
    },
    msgChipText: { color: c.textDim, fontSize: 10 },
    nodeCard: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
    },
    nodeCardText: { color: c.text, fontSize: font.xs, flex: 1 },
    bubble: { borderRadius: radius.lg, padding: gap.md, maxWidth: "96%" },
    bubbleUser: { alignSelf: "flex-end", backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.accent },
    bubbleBot: { alignSelf: "flex-start", backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.border },
    bubbleText: { color: c.text, fontSize: font.sm, lineHeight: 20 },
    composerOuter: { paddingHorizontal: 8, paddingBottom: 8 },
    composerCard: {
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        paddingHorizontal: 12,
        paddingTop: 12,
        paddingBottom: 12,
        gap: 8,
    },
    composerInput: {
        minHeight: 80,
        maxHeight: 220,
        color: c.text,
        fontSize: font.sm,
        lineHeight: 20,
        textAlignVertical: "top",
        paddingHorizontal: 4,
        paddingVertical: 0,
    },
    composerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 },
    composerLeft: { flexDirection: "row", alignItems: "center", gap: 4, flex: 1, minWidth: 0 },
    composerRight: { flexDirection: "row", alignItems: "center", gap: 4 },
    paramChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 32,
        paddingHorizontal: 10,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        maxWidth: 116,
    },
    paramText: { color: c.textDim, fontSize: font.xs },
    sendBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
}));
