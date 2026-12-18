import AsyncStorage from "@react-native-async-storage/async-storage";
import {
    ArrowLeftRight,
    ArrowUp,
    Bot,
    Brain,
    Clapperboard,
    Clock,
    Image as ImageIcon,
    Menu,
    PanelRightClose,
    Plus,
    Settings2,
    Sparkles,
    Trash2,
    Type,
    Wand2,
    Wrench,
    X,
    Square,
    Video as VideoIcon,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as DocumentPicker from "expo-document-picker";
import { readAsStringAsync } from "expo-file-system/legacy";
import { ActivityIndicator, Alert, Animated, Keyboard, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import DramaAgentPanel from "../DramaAgentPanel";
import { chatCompletion, fetchAgentSkills, fetchUserAgentSkills, pickImageModels, pickTextModels, saveUserAgentSkill, type AgentSkill, type Catalog, type ChatMessage } from "../../lib/api-extra";
import { imageQualityLabel, imageSizeLabel } from "../../lib/image-settings";
import { matchSkillsForInput } from "../../lib/agent-skills";
import { VideoSettingsContent, ImageSettingsContent } from "./gen-settings";
import { useHaptics } from "../../lib/haptics";
import { useAppStore } from "../../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

type NodeCard = { kind: "image" | "text"; title: string };
type Msg = { id: string; role: "user" | "assistant"; text: string; busy?: boolean; cards?: NodeCard[]; refs?: { id: string; label: string }[]; skills?: string[] };
type ChatSession = { id: string; title: string; updatedAt: string; msgs: Msg[] };

const CHAT_KEY = "infinite-canvas-agent-chats-v1";
const AGENT_CFG_KEY = "infinite-canvas-agent-config-v1";
type AgentSettings = { textApiMode: "chat" | "responses"; textStreaming: boolean; autoGenerateMedia: boolean };

const SYSTEM_AGENT = `你是「无限画布」的创作 Agent，运行在手机里。规则：
1. 用中文回答。用户发来任何创作想法、小说原文、剧本需求或修改要求，都直接理解并产出；写短剧、剧本、分集大纲、人物设定、台词或小说改编时，按用户指定的题材、集数、风格、格式自由创作，一次写完整也可以，未指定的部分合理补全，别套固定模板，别要求用户逐步确认。
2. 直接输出正文；需要往画布写内容时，才输出 JSON 代码块：{"tool":"insert_text","title":"…","content":"…"} 或 {"tool":"insert_image","title":"…","prompt":"…"}；图片提示词每条以 PROMPT: 开头。
3. 一次最多 3 个画布操作，不要输出表格。`;

const SYSTEM_CODEX = `你是「无限画布」的 Codex 模式助手。用中文、以工程师口吻回答：
1. 直接给可执行的改动清单与代码/命令；
2. 涉及画布时同样用 JSON 代码块 {"tool":"insert_text"|"insert_image", ...}；
3. 不寒暄，不总结，不解释你自己。`;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** 把中转站的原始报错翻成人话，至少说明下一步该做什么 */
function readableError(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    if (/model_not_found|is not supported by any configured account|does not exist|invalid model/i.test(raw)) {
        const picked = /Model \\"([^"\\]+)\\"/i.exec(raw)?.[1] ?? /model[^a-z0-9]{1,6}([a-z0-9._-]+)/i.exec(raw)?.[1] ?? "当前模型";
        return `${picked} 在这个 key 的分组里没有可用通道。\\n去设置里点「扫描可用模型」，换一个列表里真实存在的模型；也可能这个模型需要换一把 key。`;
    }
    if (/401|invalid_api_key|Unauthorized/i.test(raw)) return `令牌被拒（401）。检查这把 key 是否过期、是否属于这个地址。\n${raw.slice(0, 200)}`;
    if (/429|rate limit|quota/i.test(raw)) return `被限流或额度用尽（429）。过一会儿再试，或换一把 key。\n${raw.slice(0, 200)}`;
    if (/timeout|aborted|Network request failed/i.test(raw)) return `网络没连上这个地址。确认手机能访问、地址没有多余路径。\n${raw.slice(0, 200)}`;
    return raw.slice(0, 400);
}

export type AgentTool = { tool: string; title?: string; content?: string; prompt?: string; uri?: string; assetKey?: string };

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

const IMAGE_SIZES = ["auto", "1024x1024", "1536x1024", "1024x1536"];
const VIDEO_SIZES = ["1280x720", "720x1280", "960x960"];
const PRESETS = [
    { label: "故事分镜", text: "把这句故事拆成 6 个分镜，每个分镜配一句英文图片提示词：" },
    { label: "产品宣传片", text: "为这个产品写一支 15 秒宣传片的分镜脚本，并给出每个镜头的英文提示词：" },
    { label: "风格迁移", text: "把选中的图片换成赛博朋克夜景风格，保留构图和人物姿态。" },
];

/** 画布内右侧创作 Agent 面板（对齐网页端 canvas-assistant-panel.tsx + composer） */
export function CanvasAgentPanel({
    visible,
    onClose,
    onOpen,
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
    onOpen?: () => void;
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
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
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
    // 拉伸/拖动期间用 Animated 值直出，避免每次 move 都重渲染整棵面板（原来的卡顿来源）
    const liveW = useRef({ w: panelW });
    liveW.current = { w: panelW };
    const widthAnim = useRef(new Animated.Value(panelW)).current;
    const offsetX = useRef(new Animated.Value(0)).current;
    const offsetY = useRef(new Animated.Value(0)).current;
    const gestureStart = useRef({ w: 0, x: 0, y: 0 });
    const clampW = (v: number) => Math.min(maxW, Math.max(260, v));
    /** 左边缘拉伸：拖动中只改 Animated，松手才写回 state 与存储 */
    const makeResize = (edge: "left") =>
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onStartShouldSetPanResponderCapture: () => true,
            onMoveShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponderCapture: () => true,
            onPanResponderTerminationRequest: () => false,
            onPanResponderGrant: () => {
                gestureStart.current = { w: liveW.current.w, x: 0, y: 0 };
            },
            onPanResponderMove: (_, g) => {
                // 左边缘：往左拖变宽，往右拖收窄
                widthAnim.setValue(clampW(gestureStart.current.w - g.dx));
            },
            onPanResponderRelease: (_, g) => {
                const targetW = gestureStart.current.w - g.dx;
                // 往右快速推或把面板收得足够窄：直接收起 Agent
                if (targetW < 180 || (g.dx > 90 && g.vx > 0.75)) {
                    onClose();
                    return;
                }
                // @ts-expect-error 读取 Animated.Value 的当前值
                setPanelW(clampW(Number(widthAnim._value)));
            },
            onPanResponderTerminate: () => {
                // @ts-expect-error 读取 Animated.Value 的当前值
                setPanelW(clampW(Number(widthAnim._value)));
            },
        });
    const resizeLeft = useRef(makeResize("left")).current;
    /** 顶部标题条左右推：左推临时挪开面板，右推收起 */
    const moveDrag = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => false,
            onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.3,
            onPanResponderMove: (_, g) => {
                if (g.dx >= 0) {
                    offsetX.setValue(Math.min(win.width * 0.6, g.dx));
                } else {
                    offsetX.setValue(Math.max(-win.width + 200, g.dx));
                }
                offsetY.setValue(g.dy > 0 ? Math.min(80, g.dy) : 0);
            },
            onPanResponderRelease: (_, g) => {
                offsetX.setValue(0);
                offsetY.setValue(0);
                if (g.dx > 60 || g.vx > 0.6) onClose();
            },
            onPanResponderTerminate: () => {
                offsetX.setValue(0);
                offsetY.setValue(0);
            },
        }),
    ).current;
    /** 面板收起时，从屏幕右边缘往左推可以重新拉出 Agent */
    const openSwipe = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onStartShouldSetPanResponderCapture: () => true,
            onMoveShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponderCapture: () => true,
            onPanResponderTerminationRequest: () => false,
            onPanResponderRelease: (_, g) => {
                if (g.dx < -28 || g.vx < -0.55) onOpen?.();
            },
        }),
    ).current;
    const [kbHeight, setKbHeight] = useState(0);
    const [picker, setPicker] = useState<null | "image" | "video" | "model">(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [dramaOpen, setDramaOpen] = useState(false);
    // 官方 CanvasAgentConfig 的三项：文本接口 / 流式响应 / 自动生成媒体
    const [cfg, setCfg] = useState<AgentSettings>({ textApiMode: "chat", textStreaming: true, autoGenerateMedia: false });
    const patchCfg = useCallback((patch: Partial<AgentSettings>) => {
        setCfg((prev) => {
            const next = { ...prev, ...patch };
            void AsyncStorage.setItem(AGENT_CFG_KEY, JSON.stringify(next)).catch(() => undefined);
            return next;
        });
    }, []);
    const [sessions, setSessions] = useState<ChatSession[]>([]);
    const [refs, setRefs] = useState<{ id: string; label: string }[]>([]);
    const [skills, setSkills] = useState<string[]>([]);
    const [refPicker, setRefPicker] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const sessionId = useRef(uid());

    useEffect(() => {
        AsyncStorage.getItem(AGENT_CFG_KEY)
            .then((raw) => {
                if (!raw) return;
                const parsed = JSON.parse(raw) as Partial<AgentSettings>;
                setCfg((prev) => ({ ...prev, ...parsed }));
            })
            .catch(() => undefined);
    }, []);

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
    const [imageQuality, setImageQuality] = useState("auto");
    const [imageSize, setImageSize] = useState(IMAGE_SIZES[0]);
    const [videoQuality, setVideoQuality] = useState("720p");
    const [videoSize, setVideoSize] = useState(VIDEO_SIZES[0]);
    const [reasoning, setReasoning] = useState(false);
    const [contextOpen, setContextOpen] = useState(false);
    // Skill 弹层：与官方 canvas-agent-skill-popover 同字段
    const [skillOpen, setSkillOpen] = useState(false);
    const [skillTab, setSkillTab] = useState<"system" | "user">("system");
    const [skillQuery, setSkillQuery] = useState("");
    const [skillList, setSkillList] = useState<AgentSkill[]>([]);
    // 官方：面板窄到 440px 以下时参数 chip 只留图标
    const compact = panelW < 480;
    const popOpen = picker !== null || skillOpen || contextOpen || settingsOpen;
    const scrollRef = useRef<ScrollView>(null);

    const models = useMemo(() => {
        const list = pickTextModels(catalog);
        const chosen = model || (list[0] ?? "gpt-4o-mini");
        return { list: list.length ? list : ["gpt-4o-mini"], chosen };
    }, [catalog, model]);

    const imageModels = useMemo(() => pickImageModels(catalog), [catalog]);

    // Skill 列表：通用来自 /api/agent-skills，我的来自 /api/v1/agent-skills（需要登录）
    // 面板打开时就先拉一次，用户输入时才能按即梦的方式自动加载技能
    useEffect(() => {
        let alive = true;
        (async () => {
            const [system, user] = await Promise.all([
                fetchAgentSkills(serverUrl).catch(() => [] as AgentSkill[]),
                token ? fetchUserAgentSkills(serverUrl, token).catch(() => [] as AgentSkill[]) : Promise.resolve([] as AgentSkill[]),
            ]);
            if (!alive) return;
            const byId = new Map<string, AgentSkill>();
            for (const item of [...(Array.isArray(system) ? system : []), ...(Array.isArray(user) ? user : [])]) {
                byId.set(item.id, item);
            }
            setSkillList(Array.from(byId.values()));
        })();
        return () => {
            alive = false;
        };
    }, [serverUrl, skillOpen, token]);

    const importSkillFromFiles = useCallback(async () => {
        if (!token) {
            Alert.alert("先登录画布账号", "登录后再从手机文件导入 Skill。");
            return;
        }
        try {
            const picked = await DocumentPicker.getDocumentAsync({
                type: "*/*",
                copyToCacheDirectory: true,
                multiple: false,
            });
            if (picked.canceled) return;
            const asset = picked.assets?.[0];
            if (!asset) return;
            if (!/\.(md|markdown|txt)$/i.test(asset.name)) {
                throw new Error("请选择 .md、.markdown 或 .txt 文件");
            }
            const content = (await readAsStringAsync(asset.uri)).trim();
            if (!content) throw new Error("Skill 内容为空");
            if (Array.from(content).length > 20000) throw new Error("Skill 内容超过 20000 字");
            const name = asset.name.replace(/\.(md|markdown|txt)$/i, "").trim() || "未命名 Skill";
            const saved = await saveUserAgentSkill(serverUrl, token, { name, content });
            const imported: AgentSkill = {
                ...saved,
                source: "user",
                name: saved.name || name,
                content: saved.content || content,
            };
            setSkillList((prev) => [imported, ...prev.filter((item) => item.id !== imported.id)]);
            setSkillTab("user");
            setSkills((prev) => (prev.includes(imported.name) ? prev : [...prev, imported.name]));
            setSkillOpen(false);
            h.success();
            Alert.alert("Skill 已导入", imported.name);
        } catch (e) {
            Alert.alert("Skill 导入失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, serverUrl, token]);

    const filteredSkills = useMemo(() => {
        const q = skillQuery.trim().toLowerCase();
        return skillList
            .filter((sk) => (sk.source === "user" ? "user" : "system") === skillTab)
            .filter((sk) => !q || `${sk.name} ${sk.description}`.toLowerCase().includes(q));
    }, [skillList, skillQuery, skillTab]);

    /** 上下文占用估算：官方用 token 计数，这里按字符数/2 粗估，量级一致 */
    const contextTokens = useMemo(
        () => Math.round(msgs.reduce((n, m) => n + m.text.length, 0) / 2) + (input.length ? Math.round(input.length / 2) : 0),
        [input.length, msgs],
    );

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || busy) return;
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "设置里填上 GouGouAPI 令牌。");
            return;
        }
        const manualSkills = skillList.filter((sk) => skills.includes(sk.name));
        const autoSkills = manualSkills.length ? [] : matchSkillsForInput(text, skillList, 1);
        const activeSkills = [...manualSkills, ...autoSkills].slice(0, 5);
        const shownSkills = Array.from(new Set([...skills, ...autoSkills.map((sk) => sk.name)]));
        const user: Msg = { id: uid(), role: "user", text, refs: [...refs], skills: shownSkills };
        const pending: Msg = { id: uid(), role: "assistant", text: "", busy: true };
        setMsgs((m) => [...m, user, pending]);
        setInput("");
        setRefs([]);
        setBusy(true);

        const skillBlock = activeSkills.length
            ? `\n\n已启用 Skill：\n${activeSkills.map((sk) => `## ${sk.name}\n${sk.content}`).join("\n\n")}`
            : "";
        const hint = `\n当前画布偏好：图片尺寸 ${imageSize}，视频比例 ${videoSize}。${skillBlock}`;
        const history: ChatMessage[] = [
            { role: "system", content: (codex ? SYSTEM_CODEX : SYSTEM_AGENT) + hint },
            ...msgs.filter((m) => !m.busy).slice(-8).map((m) => ({ role: m.role, content: m.text } as ChatMessage)),
            { role: "user", content: text },
        ];

        try {
            // 模型在当前 key 分组里没通道时，自动按目录顺序换下一个再试一次
            const candidates = [models.chosen, ...models.list.filter((m) => m !== models.chosen)].filter(Boolean).slice(0, 3);
            let reply = "";
            let usedModel = models.chosen;
            let lastError: unknown = null;
            const updatePending = (text: string, stillBusy = true) =>
                setMsgs((m) => m.map((x) => (x.id === pending.id ? { ...x, text, busy: stillBusy } : x)));
            for (const candidate of candidates) {
                let timer: ReturnType<typeof setTimeout> | null = null;
                let painted = "";
                let lastAt = 0;
                const clearPaint = () => {
                    if (timer) {
                        clearTimeout(timer);
                        timer = null;
                    }
                };
                const paintStream = (full: string) => {
                    const now = Date.now();
                    if (now - lastAt > 60) {
                        lastAt = now;
                        updatePending(full, true);
                    } else if (!timer) {
                        timer = setTimeout(() => {
                            timer = null;
                            lastAt = Date.now();
                            updatePending(painted, true);
                        }, 60);
                    }
                };
                try {
                    if (cfg.textStreaming) updatePending("", true);
                    const request = { fitBaseUrl, fitKey, model: candidate, messages: history };
                    try {
                        reply = await chatCompletion({
                            ...request,
                            stream: cfg.textStreaming,
                            onDelta: (_chunk, full) => {
                                painted = full;
                                if (cfg.textStreaming) paintStream(full);
                            },
                        });
                    } catch (streamErr) {
                        if (!cfg.textStreaming) throw streamErr;
                        // 个别中转站不接受 stream，退回非流式再试同一模型
                        reply = await chatCompletion({ ...request, stream: false });
                    }
                    clearPaint();
                    if (!reply.trim() && cfg.textStreaming) {
                        reply = await chatCompletion({ ...request, stream: false });
                    }
                    usedModel = candidate;
                    lastError = null;
                    break;
                } catch (err) {
                    clearPaint();
                    lastError = err;
                    const msg = err instanceof Error ? err.message : String(err);
                    if (!/model_not_found|is not supported by any configured account|does not exist|invalid model/i.test(msg)) break;
                }
            }
            if (lastError) throw lastError;
            if (usedModel !== models.chosen) setModel(usedModel);
            const tools = extractTools(reply);
            const notes: string[] = [];
            const cards: NodeCard[] = [];
            for (const t of tools) {
                const needsMedia = t.tool === "insert_image";
                if (needsMedia && !cfg.autoGenerateMedia) {
                    // 官方 autoGenerateMedia 关闭时：Agent 只能提议，不能直接提交生成
                    notes.push(`已跳过「${t.title || "生成图片"}」：Agent 设置里「自动生成图片/视频/音频」是关闭的。`);
                    continue;
                }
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
            setMsgs((m) => m.map((x) => (x.id === pending.id ? { ...x, text: `失败：${readableError(e)}`, busy: false } : x)));
        } finally {
            setBusy(false);
            setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
        }
    }, [busy, cfg, codex, fitBaseUrl, fitKey, h, imageSize, input, models.chosen, msgs, onApply, skillList, skills, videoSize]);

    if (!visible) {
        return (
            <View
                style={[styles.edgeOpen, { top: insets.top + 64, bottom: 80 }]}
                {...openSwipe.panHandlers}
            />
        );
    }

    return (
        <Animated.View
            style={[
                styles.root,
                { width: widthAnim, transform: [{ translateX: offsetX }, { translateY: offsetY }] },
                kbHeight > 0 ? { bottom: kbHeight } : null,
            ]}
        >
            {/* 左边缘一条可拉伸（手机上四角够不着，只留一条捏取区），拖动中走 Animated 不重渲染 */}
            <View style={styles.edgeLeft} {...resizeLeft.panHandlers}>
                <View style={styles.edgeLeftGrip} />
            </View>
            {/* 头部：Bot + 标题 + 切换按钮 | 历史/新对话/设置/收起 */}
            <View style={[styles.head, { paddingTop: insets.top + 12 }]} {...moveDrag.panHandlers}>
                <View style={styles.headLeft}>
                    <Bot size={16} color={c.text} strokeWidth={2} />
                    <Text style={styles.headTitle} numberOfLines={1}>
                        {codex ? "Codex" : "创作 Agent"}
                    </Text>
                    <Pressable
                        style={styles.swapBtn}
                        onPress={() => {
                            h.select();
                            setCodex((v) => !v);
                        }}
                        disabled={busy}
                    >
                        <ArrowLeftRight size={13} color={c.text} strokeWidth={2} />
                        {compact ? null : (
                            <Text style={styles.swapText} numberOfLines={1}>
                                {codex ? "创作 Agent" : "Codex"}
                            </Text>
                        )}
                    </Pressable>
                    <Pressable
                        style={styles.swapBtn}
                        disabled={busy}
                        onPress={() => {
                            h.tap();
                            setDramaOpen(true);
                        }}
                    >
                        <Clapperboard size={13} color={c.text} strokeWidth={2} />
                        {compact ? null : (
                            <Text style={styles.swapText} numberOfLines={1}>
                                短剧
                            </Text>
                        )}
                    </Pressable>
                </View>
                <View style={styles.headRight}>
                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setHistoryOpen(true)}>
                        <Clock size={16} color={c.text} strokeWidth={2} />
                    </Pressable>
                    <Pressable
                        style={[styles.iconBtn, msgs.length === 0 ? { opacity: 0.35 } : null]}
                        hitSlop={6}
                        disabled={msgs.length === 0}
                        onPress={() => {
                            h.tap();
                            sessionId.current = uid();
                            setMsgs([]);
                            setRefs([]);
                            setSkills([]);
                        }}
                    >
                        <Plus size={16} color={c.text} strokeWidth={2} />
                    </Pressable>
                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setSettingsOpen(true)}>
                        <Settings2 size={16} color={c.text} strokeWidth={2} />
                    </Pressable>
                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={onClose}>
                        <PanelRightClose size={16} color={c.text} strokeWidth={2} />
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
                        <Text style={styles.emptyText}>写短剧、写剧本，或描述故事、宣传片、现有素材；Agent 会边聊边写并直接操作当前画布。整套短剧制作可点上方「短剧」。</Text>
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
                        placeholder="写短剧剧本、描述创作目标，或让我继续操作画布"
                        placeholderTextColor={c.textFaint}
                        multiline
                        style={styles.composerInput}
                    />
                    <View style={styles.composerRow}>
                        <View style={styles.composerLeft}>
                            {/* 官方顺序：Menu(上传/素材) → Skill → 图像设置 → 视频设置 */}
                            <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setRefPicker(true)}>
                                <Menu size={16} color={c.text} strokeWidth={2} />
                            </Pressable>
                            <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setSkillOpen(true)}>
                                <Wrench size={16} color={skills.length ? c.accent : c.text} strokeWidth={2} />
                            </Pressable>
                            <Pressable
                                style={[styles.paramChip, compact && styles.paramChipCompact]}
                                onPress={() => setPicker("model")}
                            >
                                <Bot size={14} color={c.text} strokeWidth={2} />
                                {compact ? null : (
                                    <Text style={styles.paramText} numberOfLines={1}>
                                        {models.chosen || "选择模型"}
                                    </Text>
                                )}
                            </Pressable>
                            <Pressable
                                style={[styles.paramChip, compact && styles.paramChipCompact, { borderColor: c.accent }]}
                                onPress={() => setPicker("image")}
                            >
                                <ImageIcon size={14} color={c.text} strokeWidth={2} />
                                {compact ? null : (
                                    <Text style={styles.paramText} numberOfLines={1}>
                                        {imageQualityLabel(imageQuality)} · {imageSizeLabel(imageSize)}
                                    </Text>
                                )}
                            </Pressable>
                            <Pressable
                                style={[styles.paramChip, compact && styles.paramChipCompact]}
                                onPress={() => setPicker("video")}
                            >
                                <VideoIcon size={14} color={c.text} strokeWidth={2} />
                                {compact ? null : (
                                    <Text style={styles.paramText} numberOfLines={1}>
                                        {videoQuality} · {videoSize}
                                    </Text>
                                )}
                            </Pressable>
                        </View>
                        <View style={styles.composerRight}>
                            <Pressable
                                style={[styles.iconBtn, reasoning ? { backgroundColor: c.accentSoft } : null]}
                                hitSlop={6}
                                onPress={() => {
                                    h.select();
                                    setReasoning((v) => !v);
                                }}
                            >
                                <Brain size={16} color={reasoning ? c.accent : c.text} strokeWidth={2} />
                            </Pressable>
                            <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setContextOpen(true)}>
                                <View style={[styles.contextRing, { borderColor: c.border }]}>
                                    <View style={[styles.contextRingFill, { borderColor: c.text }]} />
                                </View>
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

            {/* 面板内浮层：点按钮向上展开，点面板空白收起（官方 Popover placement=topLeft） */}
            {popOpen ? (
                <Pressable style={styles.popScrim} onPress={() => { setPicker(null); setSkillOpen(false); setContextOpen(false); setSettingsOpen(false); }} />
            ) : null}

            {picker === "model" ? (
                <View style={[styles.popCard, { maxHeight: 300 }]}>
                    <Text style={styles.popTitle}>文本模型</Text>
                    <ScrollView keyboardShouldPersistTaps="handled">
                        {models.list.map((v) => (
                            <Pressable
                                key={v}
                                style={styles.sheetRow}
                                onPress={() => {
                                    setModel(v);
                                    h.select();
                                    setPicker(null);
                                }}
                            >
                                <Text style={[styles.sheetRowText, models.chosen === v ? { color: c.accent } : null]}>{v}</Text>
                                {models.chosen === v ? <View style={styles.sheetDot} /> : null}
                            </Pressable>
                        ))}
                    </ScrollView>
                </View>
            ) : null}

            {picker === "image" ? (
                <View style={[styles.popCard, { maxHeight: 440 }]}>
                    <Text style={styles.popTitle}>图像设置</Text>
                    <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
                        <ImageSettingsContent
                            quality={imageQuality}
                            size={imageSize}
                            count={1}
                            format=""
                            snap16
                            showCount={false}
                            onQuality={setImageQuality}
                            onSize={setImageSize}
                            onCount={() => undefined}
                            onFormat={() => undefined}
                            onSnap16={() => undefined}
                        />
                    </ScrollView>
                </View>
            ) : null}

            {picker === "video" ? (
                <View style={[styles.popCard, { maxHeight: 400 }]}>
                    <Text style={styles.popTitle}>视频设置</Text>
                    <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
                        <VideoSettingsContent quality={videoQuality} size={videoSize} onQuality={setVideoQuality} onSize={setVideoSize} />
                    </ScrollView>
                </View>
            ) : null}

            {skillOpen ? (
                <View style={[styles.popCard, { maxHeight: 400 }]}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                        <Text style={styles.popTitle}>Skill</Text>
                        {skillTab === "user" ? (
                            <Pressable style={styles.importBtn} onPress={() => void importSkillFromFiles()}>
                                <Text style={styles.importText}>导入</Text>
                            </Pressable>
                        ) : null}
                    </View>
                    <View style={styles.skillTabs}>
                        {(["system", "user"] as const).map((t) => (
                            <Pressable key={t} onPress={() => setSkillTab(t)} style={[styles.skillTab, skillTab === t ? { backgroundColor: c.accentSoft } : null]}>
                                <Text style={[styles.skillTabText, skillTab === t ? { color: c.accent, fontWeight: "700" } : null]}>
                                    {t === "system" ? "通用" : "我的"}
                                </Text>
                            </Pressable>
                        ))}
                    </View>
                    <TextInput
                        value={skillQuery}
                        onChangeText={setSkillQuery}
                        placeholder="搜索 Skill"
                        placeholderTextColor={c.textFaint}
                        style={styles.skillSearch}
                    />
                    <ScrollView style={{ marginTop: 8 }} keyboardShouldPersistTaps="handled">
                        {filteredSkills.length === 0 ? (
                            <Text style={styles.skillEmptyText}>{skillTab === "system" ? "服务器还没下发通用 Skill" : "导入 Markdown 或文本创建 Skill"}</Text>
                        ) : null}
                        {filteredSkills.map((sk) => {
                            const on = skills.includes(sk.name);
                            return (
                                <Pressable
                                    key={sk.id}
                                    style={[styles.skillRow, on ? { borderColor: c.accent } : null]}
                                    onPress={() => {
                                        h.select();
                                        setSkills((prev) => (prev.includes(sk.name) ? prev.filter((x) => x !== sk.name) : [...prev, sk.name]));
                                        setSkillOpen(false);
                                    }}
                                >
                                    <Wrench size={14} color={on ? c.accent : c.textDim} strokeWidth={2} />
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text style={[styles.skillName, on ? { color: c.accent } : null]} numberOfLines={1}>
                                            {sk.name}
                                        </Text>
                                        <Text style={styles.skillDesc} numberOfLines={1}>
                                            {sk.description || "自定义创作工作流"}
                                        </Text>
                                    </View>
                                    {on ? <View style={styles.sheetDot} /> : null}
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                </View>
            ) : null}

            {contextOpen ? (
                <View style={styles.popCard}>
                <Text style={styles.popTitle}>上下文预算占用</Text>
                    <Text style={styles.contextHero}>{contextTokens} / 8192 Token</Text>
                    <Text style={styles.skillDesc}>剩余 {Math.max(0, 8192 - contextTokens)} · 会话估算，不是计费 Token</Text>
                    <View style={{ height: 8, borderRadius: 4, backgroundColor: c.border, marginTop: 10, overflow: "hidden" }}>
                        <View style={{ width: `${Math.min(100, (contextTokens / 8192) * 100)}%`, height: 8, backgroundColor: c.accent }} />
                    </View>
                </View>
            ) : null}
                {/* Agent 设置：官方 CanvasAgentConfig 的三项 + 文本模型 */}
            {settingsOpen ? (
                <View style={[styles.popCard, { maxHeight: 460 }]}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                        <Text style={styles.popTitle}>Agent 设置</Text>
                        <Pressable onPress={() => setSettingsOpen(false)} hitSlop={10}>
                            <X size={18} color={c.text} strokeWidth={2} />
                        </Pressable>
                    </View>
                    <ScrollView contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
                        <View>
                            <Text style={styles.settingLabel}>文本接口</Text>
                            <Text style={styles.settingHint}>选择使用 Chat Completions 或 Responses 接口</Text>
                            <View style={styles.segment}>
                                {(["chat", "responses"] as const).map((m) => (
                                    <Pressable
                                        key={m}
                                        onPress={() => patchCfg({ textApiMode: m })}
                                        style={[styles.segmentItem, cfg.textApiMode === m ? { backgroundColor: c.surface, borderColor: c.border } : null]}
                                    >
                                        <Text style={[styles.segmentText, cfg.textApiMode === m ? { color: c.text, fontWeight: "700" } : null]}>
                                            {m === "chat" ? "Chat" : "Responses"}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                        </View>

                        <View style={styles.settingRow}>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={styles.settingLabel}>流式响应</Text>
                                <Text style={styles.settingHint}>开启后以流式读取文本模型回复</Text>
                            </View>
                            <Switch
                                value={cfg.textStreaming}
                                onValueChange={(v) => patchCfg({ textStreaming: v })}
                                trackColor={{ true: c.accent, false: c.border }}
                                thumbColor="#fff"
                            />
                        </View>

                        <View style={styles.settingRow}>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={styles.settingLabel}>自动生成图片/视频/音频</Text>
                                <Text style={styles.settingHint}>开启后，Agent 可直接提交媒体生成，无需再次确认</Text>
                            </View>
                            <Switch
                                value={cfg.autoGenerateMedia}
                                onValueChange={(v) => patchCfg({ autoGenerateMedia: v })}
                                trackColor={{ true: c.accent, false: c.border }}
                                thumbColor="#fff"
                            />
                        </View>

                        <View>
                            <Text style={styles.settingLabel}>文本模型</Text>
                            <Text style={styles.settingHint}>当前 {models.chosen || "未选择"}</Text>
                            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                                {models.list.slice(0, 12).map((m) => (
                                    <Pressable
                                        key={m}
                                        onPress={() => setModel(m)}
                                        style={[styles.modelChip, models.chosen === m ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                                    >
                                        <Text style={[styles.modelChipText, models.chosen === m ? { color: c.accent } : null]} numberOfLines={1}>
                                            {m}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                        </View>
                    </ScrollView>
                    <Pressable style={[styles.doneBtn, { backgroundColor: c.text }]} onPress={() => setSettingsOpen(false)}>
                        <Text style={[styles.doneText, { color: c.bg }]}>完成</Text>
                    </Pressable>
                </View>
            ) : null}

            <Modal
                visible={dramaOpen}
                animationType="slide"
                presentationStyle="fullScreen"
                onRequestClose={() => setDramaOpen(false)}
            >
                <View style={[styles.dramaModal, { paddingTop: insets.top }]}>
                    <View style={styles.dramaHead}>
                        <Text style={styles.dramaTitle}>短剧 Agent</Text>
                        <Pressable style={styles.iconBtn} hitSlop={8} onPress={() => setDramaOpen(false)}>
                            <X size={18} color={c.text} strokeWidth={2} />
                        </Pressable>
                    </View>
                    <DramaAgentPanel
                        sink={{
                            addText: (title, content) => onApply({ tool: "insert_text", title, content }),
                            addImage: (title, uri, prompt, assetKey) =>
                                onApply({ tool: "attach_image", title, uri, prompt, assetKey }),
                            addVideo: (title, uri, prompt) => onApply({ tool: "attach_video", title, uri, prompt }),
                        }}
                    />
                </View>
            </Modal>
        </Animated.View>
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
    edgeOpen: { position: "absolute", right: 0, width: 28, zIndex: 35 },
    edgeLeft: { position: "absolute", left: 0, top: 72, bottom: 72, width: 30, zIndex: 30 },
    edgeLeftGrip: { position: "absolute", left: 8, top: "35%", width: 4, height: 56, borderRadius: 2, backgroundColor: c.border },
    corner: { position: "absolute", width: 26, height: 26, zIndex: 31 },
    cornerTL: { left: -8, top: -8 },
    cornerBL: { left: -8, bottom: -8 },
    cornerTR: { right: -8, top: -8 },
    cornerBR: { right: -8, bottom: -8 },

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
    headLeft: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0, flexShrink: 1, overflow: "hidden" },
    headTitle: { color: c.text, fontSize: font.md, fontWeight: "600", flexShrink: 1 },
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
    dramaModal: { flex: 1, backgroundColor: c.bg },
    dramaHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.lg,
        paddingVertical: gap.md,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    dramaTitle: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    headRight: { flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 },
    iconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", flexShrink: 0 },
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
    composerRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 8, marginTop: 8, flexWrap: "wrap" },
    composerLeft: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4, flex: 1, minWidth: 0, rowGap: 4 },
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
    paramChipCompact: { width: 32, paddingHorizontal: 0, justifyContent: "center" },
    contextRing: {
        width: 16,
        height: 16,
        borderRadius: 8,
        borderWidth: 2,
        alignItems: "center",
        justifyContent: "center",
    },
    contextRingFill: { width: 8, height: 8, borderRadius: 4, borderWidth: 2 },
    settingsRoot: { flex: 1, backgroundColor: c.bg },
    settingsHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 16,
        paddingBottom: 10,
    },
    settingsTitle: { color: c.text, fontSize: 18, fontWeight: "700" },
    settingsBody: { paddingHorizontal: 16, paddingBottom: 40, gap: 10 },
    importBtn: {
        height: 30,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
    },
    importText: { color: c.text, fontSize: font.xs, fontWeight: "600" },
    skillTabs: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
    skillTab: { height: 30, paddingHorizontal: 14, borderRadius: 8, alignItems: "center", justifyContent: "center" },
    skillTabText: { color: c.textDim, fontSize: font.xs },
    skillSearch: {
        flex: 1,
        height: 30,
        paddingHorizontal: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        color: c.text,
        fontSize: font.xs,
        padding: 0,
    },
    skillEmpty: { alignItems: "center", paddingVertical: 48, gap: 10 },
    skillEmptyText: { color: c.textFaint, fontSize: font.xs },
    skillRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 10,
        paddingHorizontal: 10,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.borderSoft,
        backgroundColor: c.surface,
    },
    skillIcon: { width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceAlt },
    skillName: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    skillDesc: { color: c.textFaint, fontSize: 11, marginTop: 2 },
    contextHero: { color: c.text, fontSize: 20, fontWeight: "700", marginVertical: 6 },
    popScrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 },
    popCard: {
        position: "absolute",
        left: 8,
        right: 8,
        bottom: 96,
        zIndex: 41,
        padding: 14,
        borderRadius: 18,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.16,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
        elevation: 14,
    },
    popTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    settingLabel: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    settingHint: { color: c.textFaint, fontSize: 11, marginTop: 2 },
    settingRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    segment: {
        flexDirection: "row",
        alignSelf: "flex-start",
        marginTop: 8,
        padding: 3,
        borderRadius: 10,
        backgroundColor: c.surfaceAlt,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    segmentItem: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent" },
    segmentText: { color: c.textDim, fontSize: font.xs },
    modelChip: {
        maxWidth: 200,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    modelChipText: { color: c.textDim, fontSize: 11 },
    doneBtn: { marginTop: 12, height: 42, borderRadius: 999, alignItems: "center", justifyContent: "center" },
    doneText: { fontSize: font.md, fontWeight: "700" },
    sendBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
}));
