import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { VideoView, useVideoPlayer } from "expo-video";
import * as ImagePicker from "expo-image-picker";

import { generateImages } from "../lib/api";
import {
    chatCompletion,
    fetchCatalog,
    pickImageModels,
    pickTextModels,
    pickVideoModels,
    pollVideo,
    submitVideo,
    type Catalog,
    type ChatMessage,
} from "../lib/api-extra";
import {
    ALL_DRAMA_STYLES,
    DRAMA_STYLES,
    buildDramaChatSystemPrompt,
    type DramaStyle,
} from "../lib/drama";
import {
    buildAssetExtractionMessages,
    buildStoryboardMessages,
    normalizeDramaAssets,
    normalizeStoryboard,
    parseDramaJson,
    type DramaAsset,
    type DramaAssets,
    type DramaNodeSink,
    type DramaShot,
    type DramaStoryboard,
} from "../lib/drama-production";
import { useHaptics } from "../lib/haptics";
import {
    useAppStore,
    useCatalogEndpoints,
    useImageBase,
    useImageKey,
    useTextBase,
    useTextKey,
    useVideoBase,
    useVideoKey,
} from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Input } from "../lib/ui";
import StylePicker from "./StylePicker";

type Attachment = { uri: string; label: string; assetKey?: string; prompt?: string };
type Msg = {
    id: string;
    role: "user" | "assistant";
    text: string;
    busy?: boolean;
    images?: Attachment[];
    videos?: Attachment[];
};

type ActionKey = "assets" | "images" | "storyboard" | "video";
type CharacterLayout = "standing" | "closeup_three_view" | "closeup_headless_three_view";

const CHARACTER_LAYOUTS: { key: CharacterLayout; label: string }[] = [
    { key: "standing", label: "单人物立绘" },
    { key: "closeup_three_view", label: "特写＋三视图" },
    { key: "closeup_headless_three_view", label: "特写＋无头三视图" },
];

const ASPECT_CHOICES = ["自动", "16:9", "9:16", "4:3", "3:4", "1:1", "21:9"];
const IMAGE_QUALITY_CHOICES = [
    { key: "auto", label: "自动" },
    { key: "low", label: "1K" },
    { key: "medium", label: "2K" },
    { key: "high", label: "4K" },
];
const VIDEO_QUALITY_CHOICES = ["480p", "720p", "1080p"];
const CLIP_SECONDS_CHOICES = [5, 10, 15];
const EPISODE_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

const CN_EPISODE: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
};

const ACTION_ITEMS: { key: ActionKey; label: string; prompt: string; working: string }[] = [
    { key: "assets", label: "拆解资产", prompt: "拆解资产", working: "正在拆解角色与场景…" },
    { key: "images", label: "生成形象图", prompt: "生成形象图", working: "正在生成角色与场景形象图…" },
    { key: "storyboard", label: "设计分镜", prompt: "设计分镜", working: "正在设计分镜…" },
    { key: "video", label: "生成视频", prompt: "生成视频", working: "正在生成片段视频…" },
];

const uid = (p = "m") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const DEFAULT_STYLE =
    DRAMA_STYLES.find((s) => s.styleId === "1779094923772_style") ?? DRAMA_STYLES[0];

const OPENING =
    "我是短剧编剧 Agent。把故事想法发给我，可以同时说题材、画面风格和集数，例如「现代都市，外卖员捡到会说话的猫，1 集」。我会先给故事设定，你确认后再写分集大纲和第 1 集正文。角色与场景图、故事板和视频可以点上方制作按钮，或直接说「拆解资产」「生成形象图」「设计分镜」「生成视频」。画幅、图片/视频模型、角色版式、单段时长、集数和首帧参考在「制作设置」里选；分镜可做第 2 集及后续集。";

function initialMessages(): Msg[] {
    return [{ id: uid("a"), role: "assistant", text: OPENING }];
}

function detectAction(text: string): ActionKey | null {
    const t = text.replace(/\s+/g, "");
    if (/(剧本分析|拆解.*(角色|场景|资产)|(角色|场景|资产).*拆解)/.test(t)) return "assets";
    if (/(生成|出|补|画).*(形象图|角色图|场景图)/.test(t) || /补图/.test(t)) return "images";
    if (/(设计|生成|写).*(分镜|故事板)/.test(t)) return "storyboard";
    if (/(生成|出|做).*(视频|片段)/.test(t) || /试拍/.test(t)) return "video";
    return null;
}

function findMentionedStyle(text: string): DramaStyle | undefined {
    return (
        ALL_DRAMA_STYLES.find((s) => text.includes(s.label)) ??
        ALL_DRAMA_STYLES.find((s) => text.includes(s.officialTitle))
    );
}

function parseEpisodeNumber(text: string): number | null {
    const match = text.replace(/\s+/g, "").match(/第([0-9]+|[一二三四五六七八九十]+)集/);
    if (!match) return null;
    const raw = match[1];
    const n = /^\d+$/.test(raw) ? Number(raw) : CN_EPISODE[raw];
    return n && n >= 1 && n <= 10 ? n : null;
}

function assetNameOf(assetKey: string) {
    const idx = assetKey.indexOf(":");
    return idx >= 0 ? assetKey.slice(idx + 1) : assetKey;
}

function characterSheetText(layout: CharacterLayout) {
    if (layout === "standing") {
        return "角色设定图：单人全身立绘，站姿自然，完整展示服装、体态与识别特征，白色背景。";
    }
    if (layout === "closeup_headless_three_view") {
        return "角色设定图：左侧头肩特写，右侧正面、侧面、背面无头三视图，突出服装造型与身形，白色背景，服装细节统一。";
    }
    return "角色设定图，特写＋三视图：左侧头肩特写，右侧正面、侧面、背面全身三视图，白色背景，人物识别特征统一。";
}

function buildHistory(msgs: Msg[], maxChars = 9000): ChatMessage[] {
    const source = msgs.filter((m) => !m.busy && m.text.trim());
    const picked: ChatMessage[] = [];
    let chars = 0;
    for (let i = source.length - 1; i >= 0; i -= 1) {
        const content = source[i].text;
        if (picked.length && chars + content.length > maxChars) break;
        picked.unshift({ role: source[i].role, content });
        chars += content.length;
    }
    return picked;
}

function buildTranscript(msgs: Msg[], maxChars = 14000): string {
    const source = msgs.filter((m) => !m.busy && m.text.trim());
    let out = "";
    for (let i = source.length - 1; i >= 0; i -= 1) {
        const part = `${source[i].role === "user" ? "用户" : "Agent"}：${source[i].text.trim()}\n\n`;
        if (out && out.length + part.length > maxChars) break;
        out = part + out;
    }
    return out.trim();
}

function characterImagePrompt(style: DramaStyle, asset: DramaAsset, layout: CharacterLayout) {
    return `${style.prompts.character || style.instruction}
${characterSheetText(layout)}
${asset.description}
${asset.visualPrompt}`.trim();
}

function sceneImagePrompt(style: DramaStyle, asset: DramaAsset) {
    return `${style.prompts.scene || style.instruction}
场景设定图，空镜，画面中只有环境与陈设。
${asset.description}
${asset.visualPrompt}`.trim();
}

function assetSummary(assets: DramaAssets) {
    const lines = [
        `已拆解：角色 ${assets.characters.length} 个、场景 ${assets.scenes.length} 个、道具 ${assets.props.length} 个。`,
    ];
    if (assets.characters.length) lines.push(`角色：${assets.characters.map((x) => x.name).join("、")}`);
    if (assets.scenes.length) lines.push(`场景：${assets.scenes.map((x) => x.name).join("、")}`);
    if (assets.props.length) lines.push(`道具：${assets.props.map((x) => x.name).join("、")}`);
    lines.push("下一步点「生成形象图」。");
    return lines.join("\n");
}

function assetNodeText(assets: DramaAssets) {
    const lines: string[] = [];
    if (assets.title) lines.push(`剧名：${assets.title}`);
    assets.characters.forEach((x) => lines.push(`角色·${x.name}：${x.description}；外形：${x.visualPrompt}`));
    assets.scenes.forEach((x) => lines.push(`场景·${x.name}：${x.description}；环境：${x.visualPrompt}`));
    assets.props.forEach((x) => lines.push(`道具·${x.name}：${x.description}；外观：${x.visualPrompt}`));
    return lines.join("\n\n") || "角色与场景资产";
}

function storyboardSummary(storyboard: DramaStoryboard) {
    const head = `${storyboard.title}，共 ${storyboard.shots.length} 个镜头。`;
    const body = storyboard.shots
        .map((shot) => {
            const refs = shot.references.length ? `\n引用：${shot.references.join("、")}` : "";
            return `${shot.index}. ${shot.title}（${shot.durationSeconds} 秒）\n${shot.summary}${refs}`;
        })
        .join("\n\n");
    return `${head}\n\n${body}\n\n下一步点「生成视频」。`;
}

function storyboardNodeText(storyboard: DramaStoryboard) {
    return [
        storyboard.title,
        ...storyboard.shots.map(
            (shot) =>
                `${shot.index}. ${shot.title}（${shot.durationSeconds} 秒）\n摘要：${shot.summary}\n视频提示词：${shot.videoPrompt}\n引用：${
                    shot.references.join("、") || "（空）"
                }`,
        ),
    ].join("\n\n");
}

function VideoBubble({ uri }: { uri: string }) {
    const styles = useStyles();
    const player = useVideoPlayer(uri, (p) => {
        p.loop = true;
    });
    return <VideoView style={styles.video} player={player} nativeControls contentFit="contain" />;
}

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
    const styles = useStyles();
    return (
        <View style={styles.settingSection}>
            <Text style={styles.settingLabel}>{label}</Text>
            {children}
        </View>
    );
}

export default function DramaChat({ sink }: { sink?: DramaNodeSink }) {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const textBase = useTextBase();
    const textKey = useTextKey();
    const imageBase = useImageBase();
    const imageKey = useImageKey();
    const videoBase = useVideoBase();
    const videoKey = useVideoKey();
    const catalogEndpoints = useCatalogEndpoints();
    const customModels = useAppStore((s) => s.customModels);
    const prefImageModel = useAppStore((s) => s.modelImage);
    const prefVideoModel = useAppStore((s) => s.modelVideo);

    const listRef = useRef<FlatList<Msg>>(null);
    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [textModel, setTextModel] = useState("");
    const [imageModel, setImageModel] = useState("");
    const [videoModel, setVideoModel] = useState("");
    const [messages, setMessages] = useState<Msg[]>(initialMessages);
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [style, setStyle] = useState<DramaStyle>(DEFAULT_STYLE);
    const [styleOpen, setStyleOpen] = useState(false);
    const [assets, setAssets] = useState<DramaAssets | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [storyboards, setStoryboards] = useState<Record<number, DramaStoryboard>>({});
    const [episode, setEpisode] = useState(1);
    const [clipSeconds, setClipSeconds] = useState(5);
    const [characterLayout, setCharacterLayout] = useState<CharacterLayout>("closeup_three_view");
    const [aspect, setAspect] = useState("9:16");
    const [imageQuality, setImageQuality] = useState("auto");
    const [videoQuality, setVideoQuality] = useState("720p");
    const [assetImages, setAssetImages] = useState<Record<string, string>>({});
    const [useFirstFrame, setUseFirstFrame] = useState(true);
    const [imageBusyKey, setImageBusyKey] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        fetchCatalog(catalogEndpoints)
            .then((res) => {
                if (!alive) return;
                setCatalog(res);
                const texts = pickTextModels(res);
                const images = pickImageModels(res);
                const videos = pickVideoModels(res);
                setTextModel((prev) => prev || texts[0] || "gpt-4o-mini");
                setImageModel((prev) => prev || prefImageModel || images[0] || "");
                setVideoModel((prev) => prev || prefVideoModel || videos[0] || "");
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [catalogEndpoints, prefImageModel, prefVideoModel]);

    const textModels = useMemo(() => {
        const list = pickTextModels(catalog);
        const manual = customModels
            .split(/[,，\s]+/)
            .map((x) => x.trim())
            .filter(Boolean);
        const merged = [...new Set([...list, ...manual])];
        return merged.length ? merged : [textModel || "gpt-4o-mini"];
    }, [catalog, customModels, textModel]);

    const imageModels = useMemo(() => {
        const list = pickImageModels(catalog);
        return [...new Set([imageModel, prefImageModel, ...list].filter(Boolean))];
    }, [catalog, imageModel, prefImageModel]);

    const videoModels = useMemo(() => {
        const list = pickVideoModels(catalog);
        return [...new Set([videoModel, prefVideoModel, ...list].filter(Boolean))];
    }, [catalog, videoModel, prefVideoModel]);

    function scrollToEnd() {
        setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
    }

    async function requestImage(prompt: string): Promise<string> {
        if (!imageBase || !imageKey) throw new Error("缺少图片接口配置，先到设置里填写图片 API 与 Key。");
        const model = imageModel || prefImageModel || pickImageModels(catalog)[0] || "gpt-image-1";
        const items = await generateImages({
            fitBaseUrl: imageBase,
            fitKey: imageKey,
            model,
            prompt,
            size: aspect === "自动" ? undefined : aspect,
            quality: imageQuality === "auto" ? undefined : imageQuality,
            n: 1,
        });
        const result = items[0];
        const uri = result?.b64_json ? `data:image/png;base64,${result.b64_json}` : result?.url || "";
        if (!uri) throw new Error("图片接口未返回可用图片");
        return uri;
    }

    function rememberAssetImage(assetKey: string, uri: string) {
        setAssetImages((prev) => ({
            ...prev,
            [assetKey]: uri,
            [assetNameOf(assetKey)]: uri,
        }));
    }

    function updateAssetImageInMessages(assetKey: string, uri: string, prompt?: string) {
        setMessages((prev) =>
            prev.map((m) =>
                m.images?.length
                    ? {
                          ...m,
                          images: m.images.map((img) =>
                              img.assetKey === assetKey ? { ...img, uri, prompt: prompt ?? img.prompt } : img,
                          ),
                      }
                    : m,
            ),
        );
    }

    function sourceForAssetKey(assetKey: string) {
        const idx = assetKey.indexOf(":");
        if (idx < 0 || !assets) return null;
        const kind = assetKey.slice(0, idx);
        const name = assetKey.slice(idx + 1);
        if (kind === "character") {
            const asset = assets.characters.find((x) => x.name === name);
            return asset ? { kind: "character" as const, asset } : null;
        }
        if (kind === "scene") {
            const asset = assets.scenes.find((x) => x.name === name);
            return asset ? { kind: "scene" as const, asset } : null;
        }
        return null;
    }

    function referenceImageForShot(shot: DramaShot): string | undefined {
        for (const name of shot.references) {
            const uri = assetImages[name] ?? assetImages[`character:${name}`] ?? assetImages[`scene:${name}`];
            if (uri) return uri;
        }
        return undefined;
    }

    async function regenerateImage(img: Attachment) {
        if (!img.assetKey || busy) return;
        const source = sourceForAssetKey(img.assetKey);
        const prompt =
            source?.kind === "character"
                ? characterImagePrompt(style, source.asset, characterLayout)
                : source?.kind === "scene"
                  ? sceneImagePrompt(style, source.asset)
                  : img.prompt ?? "";
        if (!prompt) {
            Alert.alert("缺少提示词", "这张图缺少原始资产描述，重新拆解资产后再重绘。");
            return;
        }
        setImageBusyKey(img.assetKey);
        setBusy(true);
        try {
            const uri = await requestImage(prompt);
            updateAssetImageInMessages(img.assetKey, uri, prompt);
            rememberAssetImage(img.assetKey, uri);
            if (sink?.addImage) await sink.addImage(img.label, uri, prompt, img.assetKey);
        } catch (e) {
            Alert.alert("重绘失败", e instanceof Error ? e.message : "重绘失败");
        } finally {
            setImageBusyKey(null);
            setBusy(false);
        }
    }

    async function replaceImageFromLibrary(img: Attachment) {
        if (!img.assetKey || busy) return;
        try {
            const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (!permission.granted) {
                Alert.alert("需要相册权限", "允许访问相册后即可替换。");
                return;
            }
            const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
            if (picked.canceled || !picked.assets?.[0]?.uri) return;
            const uri = picked.assets[0].uri;
            const prompt = img.prompt ?? "";
            updateAssetImageInMessages(img.assetKey, uri, prompt);
            rememberAssetImage(img.assetKey, uri);
            setImageBusyKey(img.assetKey);
            setBusy(true);
            try {
                if (sink?.addImage) await sink.addImage(img.label, uri, prompt, img.assetKey);
            } finally {
                setImageBusyKey(null);
                setBusy(false);
            }
        } catch (e) {
            Alert.alert("替换失败", e instanceof Error ? e.message : "替换失败");
            setImageBusyKey(null);
            setBusy(false);
        }
    }

    async function send() {
        const text = input.trim();
        if (!text || busy) return;
        const action = detectAction(text);
        if (action) {
            setInput("");
            await runProduction(action, text);
            return;
        }
        if (!textBase || !textKey) {
            Alert.alert("先配置文本接口", "到设置页填写文本 API 地址与 Key。");
            return;
        }
        const mentionedEpisode = parseEpisodeNumber(text);
        if (mentionedEpisode) setEpisode(mentionedEpisode);
        const found = findMentionedStyle(text);
        const styleForTurn = found ?? style;
        if (found) setStyle(found);
        const model = textModel || textModels[0] || "gpt-4o-mini";
        const userMessage: Msg = { id: uid("u"), role: "user", text };
        const workingId = uid("a");
        const baseMessages = [...messages, userMessage];
        setMessages([...baseMessages, { id: workingId, role: "assistant", text: "思考中…", busy: true }]);
        setInput("");
        setBusy(true);
        scrollToEnd();
        try {
            const history = buildHistory(baseMessages);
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
                prev.map((m) => (m.id === workingId ? { ...m, text: normalized, busy: false } : m)),
            );
            h.success();
        } catch (e) {
            setMessages((prev) =>
                prev.map((m) =>
                    m.id === workingId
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
    }

    async function runProduction(action: ActionKey, triggerText?: string) {
        if (busy) return;
        const item = ACTION_ITEMS.find((x) => x.key === action) ?? ACTION_ITEMS[0];
        const label = triggerText?.trim() || item.prompt;
        const userMessage: Msg = { id: uid("u"), role: "user", text: label };
        const baseMessages = [...messages, userMessage];
        const workingId = uid("a");
        setMessages([...baseMessages, { id: workingId, role: "assistant", text: item.working, busy: true }]);
        setBusy(true);
        scrollToEnd();

        const updateWorking = (text: string) => {
            setMessages((prev) => prev.map((m) => (m.id === workingId ? { ...m, text, busy: true } : m)));
        };
        const finishWorking = (text: string, extra?: Partial<Msg>) => {
            setMessages((prev) =>
                prev.map((m) => (m.id === workingId ? { ...m, ...extra, text, busy: false } : m)),
            );
        };

        try {
            const found = findMentionedStyle(label);
            const styleForTurn = found ?? style;
            if (found) setStyle(found);
            const mentionedEpisode = parseEpisodeNumber(label);
            const episodeForTurn = mentionedEpisode ?? episode;
            if (mentionedEpisode) setEpisode(mentionedEpisode);

            if (action === "assets") {
                if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
                const transcript = buildTranscript(baseMessages);
                const model = textModel || textModels[0] || "gpt-4o-mini";
                const reply = await chatCompletion({
                    fitBaseUrl: textBase,
                    fitKey: textKey,
                    model,
                    messages: buildAssetExtractionMessages(styleForTurn, transcript),
                    temperature: 0.35,
                });
                const parsed = parseDramaJson<DramaAssets>(reply);
                if (!parsed) throw new Error("拆解结果解析失败，重试一次。");
                const next = normalizeDramaAssets(parsed);
                if (!next.characters.length && !next.scenes.length && !next.props.length) {
                    finishWorking("对话里尚未形成可拆解的剧本，先让我写出故事设定或第 1 集正文。");
                    return;
                }
                setAssets(next);
                let text = assetSummary(next);
                if (sink?.addText) {
                    try {
                        await sink.addText("角色与场景", assetNodeText(next));
                    } catch (e) {
                        text += `\n画布写入失败：${e instanceof Error ? e.message : "写入失败"}`;
                    }
                }
                finishWorking(text);
                return;
            }

            if (action === "images") {
                if (!assets) throw new Error("先完成「拆解资产」，再生成形象图。");
                if (!imageBase || !imageKey) throw new Error("缺少图片接口配置，先到设置里填写图片 API 与 Key。");
                const targets = [
                    ...assets.characters.map((asset) => ({
                        title: `角色·${asset.name}`,
                        assetKey: `character:${asset.name}`,
                        prompt: characterImagePrompt(styleForTurn, asset, characterLayout),
                    })),
                    ...assets.scenes.map((asset) => ({
                        title: `场景·${asset.name}`,
                        assetKey: `scene:${asset.name}`,
                        prompt: sceneImagePrompt(styleForTurn, asset),
                    })),
                ];
                if (!targets.length) throw new Error("角色与场景资产为空，先补齐剧本拆解。");
                const generated: Attachment[] = [];
                const notes: string[] = [];
                for (let i = 0; i < targets.length; i += 1) {
                    const target = targets[i];
                    updateWorking(`正在生成形象图：${i + 1}/${targets.length} · ${target.title}`);
                    try {
                        const uri = await requestImage(target.prompt);
                        generated.push({
                            uri,
                            label: target.title,
                            assetKey: target.assetKey,
                            prompt: target.prompt,
                        });
                        rememberAssetImage(target.assetKey, uri);
                        if (sink?.addImage) {
                            try {
                                await sink.addImage(target.title, uri, target.prompt, target.assetKey);
                            } catch (e) {
                                notes.push(`${target.title} 画布写入失败：${e instanceof Error ? e.message : "写入失败"}`);
                            }
                        }
                    } catch (e) {
                        notes.push(`${target.title} 生成失败：${e instanceof Error ? e.message : "生成失败"}`);
                    }
                }
                if (!generated.length) {
                    finishWorking(notes.join("\n") || "形象图生成失败，重试一次。");
                    return;
                }
                const viaCanvas = sink?.addImage ? "，已写入画布" : "";
                const noteText = notes.length ? `\n${notes.join("\n")}` : "";
                finishWorking(`已生成 ${generated.length} 张形象图${viaCanvas}。${noteText}`, { images: generated });
                return;
            }

            if (action === "storyboard") {
                if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
                const transcript = buildTranscript(baseMessages);
                const model = textModel || textModels[0] || "gpt-4o-mini";
                const reply = await chatCompletion({
                    fitBaseUrl: textBase,
                    fitKey: textKey,
                    model,
                    messages: buildStoryboardMessages(styleForTurn, transcript, assets, episodeForTurn, clipSeconds),
                    temperature: 0.5,
                });
                const parsed = parseDramaJson<DramaStoryboard>(reply);
                if (!parsed) throw new Error("分镜结果解析失败，重试一次。");
                const next = {
                    ...normalizeStoryboard(parsed, clipSeconds),
                    title: `第 ${episodeForTurn} 集故事板`,
                };
                if (!next.shots.length) {
                    finishWorking(`分镜结果为空；先确认第 ${episodeForTurn} 集剧情已完成，再点「设计分镜」。`);
                    return;
                }
                setStoryboards((prev) => ({ ...prev, [episodeForTurn]: next }));
                let text = storyboardSummary(next);
                if (sink?.addText) {
                    try {
                        await sink.addText(`第 ${episodeForTurn} 集故事板`, storyboardNodeText(next));
                    } catch (e) {
                        text += `\n画布写入失败：${e instanceof Error ? e.message : "写入失败"}`;
                    }
                }
                finishWorking(text);
                return;
            }

            const currentStoryboard = storyboards[episodeForTurn];
            if (!currentStoryboard || !currentStoryboard.shots.length) {
                throw new Error(`先完成第 ${episodeForTurn} 集「设计分镜」，再生成视频。`);
            }
            if (!videoBase || !videoKey) throw new Error("缺少视频接口配置，先到设置里填写视频 API 与 Key。");
            const model = videoModel || prefVideoModel || pickVideoModels(catalog)[0] || "";
            if (!model) throw new Error("缺少可用的视频模型，先到设置里选择视频模型。");
            const wantsAll = /全部|所有/.test(label);
            const selected = wantsAll ? currentStoryboard.shots : currentStoryboard.shots.slice(0, 2);
            if (!selected.length) throw new Error("故事板里缺少可生成的镜头。");
            const videos: Attachment[] = [];
            const notes: string[] = [];
            for (let i = 0; i < selected.length; i += 1) {
                const shot = selected[i];
                updateWorking(`正在生成视频：${i + 1}/${selected.length} · ${shot.title}`);
                try {
                    const ratioText = aspect === "自动" ? "" : `\n画面比例 ${aspect}。`;
                    const prompt = `${styleForTurn.prompts.video || styleForTurn.instruction}\n${shot.videoPrompt}${ratioText}`.trim();
                    const reference = useFirstFrame ? referenceImageForShot(shot) : undefined;
                    const submitted = await submitVideo({
                        fitBaseUrl: videoBase,
                        fitKey: videoKey,
                        model,
                        prompt,
                        size: videoQuality,
                        duration: String(shot.durationSeconds),
                        image: reference,
                    });
                    const id = String(submitted.id ?? submitted.task_id ?? "");
                    if (!id) throw new Error("视频接口未返回任务编号");
                    let url = "";
                    let failure = "";
                    for (let n = 0; n < 150; n += 1) {
                        await new Promise((resolve) => setTimeout(resolve, 4000));
                        const task = await pollVideo({ fitBaseUrl: videoBase, fitKey: videoKey, id, model });
                        const status = String(task.status ?? "").toLowerCase();
                        const progress = typeof task.progress === "number" ? ` ${Math.round(task.progress)}%` : "";
                        updateWorking(`正在生成视频：${i + 1}/${selected.length} · ${shot.title} · ${status}${progress}`);
                        if (["completed", "succeeded", "success"].includes(status)) {
                            url = String(task.video_url ?? task.url ?? "");
                            break;
                        }
                        if (["failed", "error", "cancelled"].includes(status)) {
                            failure = String(task.error ?? task.message ?? "生成失败");
                            break;
                        }
                    }
                    if (!url) throw new Error(failure || "视频轮询超时");
                    const labelText = `第${episodeForTurn}集·第${shot.index}段 · ${shot.title}`;
                    videos.push({ uri: url, label: labelText });
                    if (sink?.addVideo) {
                        try {
                            await sink.addVideo(labelText, url, prompt);
                        } catch (e) {
                            notes.push(`${labelText} 画布写入失败：${e instanceof Error ? e.message : "写入失败"}`);
                        }
                    }
                } catch (e) {
                    notes.push(`第${shot.index}段生成失败：${e instanceof Error ? e.message : "生成失败"}`);
                }
            }
            if (!videos.length) {
                finishWorking(notes.join("\n") || "视频生成失败，重试一次。");
                return;
            }
            const viaCanvas = sink?.addVideo ? "，已写入画布" : "";
            const noteText = notes.length ? `\n${notes.join("\n")}` : "";
            const rest = currentStoryboard.shots.length - selected.length;
            const restText = rest > 0 ? `\n还有 ${rest} 个镜头未生成。` : "";
            finishWorking(`已生成 ${videos.length} 段视频${viaCanvas}。${noteText}${restText}`, { videos });
            return;
        } catch (e) {
            finishWorking(`处理失败：${e instanceof Error ? e.message : "未知错误"}`);
        } finally {
            setBusy(false);
            scrollToEnd();
        }
    }

    return (
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={styles.topBar}>
                <Pressable style={styles.styleChip} onPress={() => setStyleOpen(true)}>
                    <Text style={styles.styleChipText} numberOfLines={1}>
                        画面风格：{style.label}
                    </Text>
                    <Text style={styles.styleChipAction}>更换</Text>
                </Pressable>
                <Pressable
                    style={styles.settingsBtn}
                    disabled={busy}
                    onPress={() => {
                        h.tap();
                        setSettingsOpen(true);
                    }}
                >
                    <Text style={styles.settingsBtnText}>制作设置</Text>
                </Pressable>
            </View>

            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.actionBar}
                contentContainerStyle={styles.actionRow}
            >
                {ACTION_ITEMS.map((item) => (
                    <Pressable
                        key={item.key}
                        disabled={busy}
                        onPress={() => {
                            h.tap();
                            void runProduction(item.key);
                        }}
                        style={[styles.actionChip, busy && { opacity: 0.45 }]}
                    >
                        <Text style={styles.actionText}>
                            {item.key === "storyboard"
                                ? `设计第 ${episode} 集分镜`
                                : item.key === "video"
                                  ? `生成第 ${episode} 集视频`
                                  : item.label}
                        </Text>
                    </Pressable>
                ))}
            </ScrollView>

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
                                <Text style={styles.bubbleText}>{item.text || "思考中…"}</Text>
                            </View>
                        ) : (
                            <Text selectable style={styles.bubbleText}>
                                {item.text}
                            </Text>
                        )}

                        {item.images?.length ? (
                            <View style={styles.imageGrid}>
                                {item.images.map((img, index) => (
                                    <View key={`${img.assetKey ?? img.uri.slice(0, 60)}-${index}`} style={styles.imageWrap}>
                                        <View>
                                            <Image source={{ uri: img.uri }} style={styles.assetImage} resizeMode="cover" />
                                            {imageBusyKey === img.assetKey ? (
                                                <View style={styles.imageBusy}>
                                                    <ActivityIndicator size="small" color={c.accentText} />
                                                </View>
                                            ) : null}
                                        </View>
                                        <Text style={styles.imageLabel} numberOfLines={1}>
                                            {img.label}
                                        </Text>
                                        {img.assetKey ? (
                                            <View style={styles.imageActions}>
                                                <Pressable
                                                    style={[styles.imageAction, busy && { opacity: 0.45 }]}
                                                    disabled={busy}
                                                    onPress={() => void regenerateImage(img)}
                                                >
                                                    <Text style={styles.imageActionText}>重绘</Text>
                                                </Pressable>
                                                <Pressable
                                                    style={[styles.imageAction, busy && { opacity: 0.45 }]}
                                                    disabled={busy}
                                                    onPress={() => void replaceImageFromLibrary(img)}
                                                >
                                                    <Text style={styles.imageActionText}>替换</Text>
                                                </Pressable>
                                            </View>
                                        ) : null}
                                    </View>
                                ))}
                            </View>
                        ) : null}

                        {item.videos?.length ? (
                            <View style={styles.videoList}>
                                {item.videos.map((video, index) => (
                                    <View key={`${video.uri}-${index}`} style={styles.videoWrap}>
                                        <VideoBubble uri={video.uri} />
                                        <Text style={styles.imageLabel} numberOfLines={1}>
                                            {video.label}
                                        </Text>
                                    </View>
                                ))}
                            </View>
                        ) : null}
                    </View>
                )}
            />

            <View style={styles.inputBar}>
                <Input
                    value={input}
                    onChangeText={setInput}
                    placeholder="说说故事想法，或输入制作指令…"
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

            {settingsOpen ? (
                <View style={styles.settingsOverlay}>
                    <Pressable style={styles.settingsBackdrop} onPress={() => setSettingsOpen(false)} />
                    <View style={styles.settingsSheet}>
                        <View style={styles.settingsHead}>
                            <Text style={styles.settingsTitle}>制作设置</Text>
                            <Pressable style={styles.settingsClose} onPress={() => setSettingsOpen(false)}>
                                <Text style={styles.settingsCloseText}>完成</Text>
                            </Pressable>
                        </View>
                        <ScrollView
                            style={{ flex: 1 }}
                            contentContainerStyle={styles.settingsContent}
                            keyboardShouldPersistTaps="handled"
                            showsVerticalScrollIndicator={false}
                        >
                            <SettingRow label="文本模型">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {[...new Set([textModel, ...textModels].filter(Boolean))].map((m) => (
                                        <Chip
                                            key={m}
                                            label={m}
                                            active={textModel === m}
                                            onPress={() => setTextModel(m)}
                                        />
                                    ))}
                                </ScrollView>
                            </SettingRow>

                            <SettingRow label="图片模型">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {imageModels.map((m) => (
                                        <Chip
                                            key={m}
                                            label={m}
                                            active={imageModel === m}
                                            onPress={() => setImageModel(m)}
                                        />
                                    ))}
                                </ScrollView>
                            </SettingRow>

                            <SettingRow label="视频模型">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {videoModels.map((m) => (
                                        <Chip
                                            key={m}
                                            label={m}
                                            active={videoModel === m}
                                            onPress={() => setVideoModel(m)}
                                        />
                                    ))}
                                </ScrollView>
                            </SettingRow>

                            <SettingRow label="角色版式">
                                <View style={styles.settingsChips}>
                                    {CHARACTER_LAYOUTS.map((opt) => (
                                        <Chip
                                            key={opt.key}
                                            label={opt.label}
                                            active={characterLayout === opt.key}
                                            onPress={() => setCharacterLayout(opt.key)}
                                        />
                                    ))}
                                </View>
                            </SettingRow>

                            <SettingRow label="画幅（图片与视频）">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {ASPECT_CHOICES.map((value) => (
                                        <Chip key={value} label={value} active={aspect === value} onPress={() => setAspect(value)} />
                                    ))}
                                </ScrollView>
                            </SettingRow>

                            <SettingRow label="图片分辨率">
                                <View style={styles.settingsChips}>
                                    {IMAGE_QUALITY_CHOICES.map((opt) => (
                                        <Chip
                                            key={opt.key}
                                            label={opt.label}
                                            active={imageQuality === opt.key}
                                            onPress={() => setImageQuality(opt.key)}
                                        />
                                    ))}
                                </View>
                            </SettingRow>

                            <SettingRow label="视频清晰度">
                                <View style={styles.settingsChips}>
                                    {VIDEO_QUALITY_CHOICES.map((value) => (
                                        <Chip
                                            key={value}
                                            label={value}
                                            active={videoQuality === value}
                                            onPress={() => setVideoQuality(value)}
                                        />
                                    ))}
                                </View>
                            </SettingRow>

                            <SettingRow label="分镜单段时长">
                                <View style={styles.settingsChips}>
                                    {CLIP_SECONDS_CHOICES.map((value) => (
                                        <Chip
                                            key={value}
                                            label={`${value} 秒`}
                                            active={clipSeconds === value}
                                            onPress={() => setClipSeconds(value)}
                                        />
                                    ))}
                                </View>
                            </SettingRow>

                            <SettingRow label="集数">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {EPISODE_CHOICES.map((value) => (
                                        <Chip
                                            key={value}
                                            label={`第 ${value} 集`}
                                            active={episode === value}
                                            onPress={() => setEpisode(value)}
                                        />
                                    ))}
                                </ScrollView>
                            </SettingRow>

                            <SettingRow label="视频首帧参考">
                                <View style={styles.settingsChips}>
                                    <Chip
                                        label="使用首帧参考图"
                                        active={useFirstFrame}
                                        onPress={() => setUseFirstFrame(true)}
                                    />
                                    <Chip
                                        label="仅文本"
                                        active={!useFirstFrame}
                                        onPress={() => setUseFirstFrame(false)}
                                    />
                                </View>
                            </SettingRow>
                        </ScrollView>
                    </View>
                </View>
            ) : null}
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
    settingsBtn: {
        paddingHorizontal: gap.sm,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    settingsBtnText: { color: c.accent, fontSize: font.xs, fontWeight: "600" },
    actionBar: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: c.borderSoft },
    actionRow: { gap: gap.xs, paddingHorizontal: gap.md, paddingVertical: gap.xs },
    actionChip: {
        paddingHorizontal: gap.sm,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    actionText: { color: c.text, fontSize: font.xs, fontWeight: "600" },
    list: { flex: 1 },
    listContent: { padding: gap.md, gap: gap.sm, paddingBottom: gap.lg },
    bubble: { borderRadius: radius.lg, padding: gap.md, maxWidth: "92%" },
    userBubble: { alignSelf: "flex-end", backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.accent },
    botBubble: { alignSelf: "flex-start", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
    bubbleText: { color: c.text, fontSize: font.md, lineHeight: 22 },
    thinking: { flexDirection: "row", alignItems: "center", gap: gap.sm },
    imageGrid: { flexDirection: "row", flexWrap: "wrap", gap: gap.sm, marginTop: gap.sm },
    imageWrap: { width: 132, gap: 4 },
    assetImage: { width: 132, height: 132, borderRadius: radius.md, backgroundColor: c.surfaceAlt },
    imageBusy: {
        position: "absolute",
        top: 0,
        left: 0,
        width: 132,
        height: 132,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.md,
        backgroundColor: "rgba(0,0,0,0.45)",
    },
    imageActions: { flexDirection: "row", gap: gap.xs },
    imageAction: {
        paddingHorizontal: gap.xs,
        paddingVertical: 3,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    imageActionText: { color: c.textDim, fontSize: font.xs },
    imageLabel: { color: c.textDim, fontSize: font.xs },
    videoList: { gap: gap.md, marginTop: gap.sm },
    videoWrap: { gap: 4 },
    video: { width: 220, height: 391, borderRadius: radius.md, backgroundColor: "#000" },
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
    settingsOverlay: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        justifyContent: "flex-end",
        zIndex: 30,
        elevation: 30,
    },
    settingsBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.35)" },
    settingsSheet: {
        height: "88%",
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.lg,
        borderTopRightRadius: radius.lg,
        paddingTop: gap.md,
    },
    settingsHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.lg,
        paddingBottom: gap.sm,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    settingsTitle: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    settingsClose: {
        paddingHorizontal: gap.sm,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    settingsCloseText: { color: c.textDim, fontSize: font.xs },
    settingsContent: { padding: gap.lg, gap: gap.md, paddingBottom: gap.xl * 2 },
    settingSection: { gap: gap.xs },
    settingLabel: { color: c.text, fontSize: font.sm, fontWeight: "700" },
    settingsChips: { flexDirection: "row", flexWrap: "wrap", gap: gap.sm },
    chips: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingRight: gap.md },
}));
