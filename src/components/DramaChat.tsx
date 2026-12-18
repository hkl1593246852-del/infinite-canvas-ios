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
import { useRouter } from "expo-router";

import { generateImages } from "../lib/api";
import {
    chatCompletion,
    fetchCatalog,
    pickImageModels,
    pickTextModels,
    pollVideo,
    submitVideo,
    type Catalog,
    type ChatMessage,
} from "../lib/api-extra";
import {
    ALL_DRAMA_STYLES,
    DRAMA_GENRES,
    DRAMA_STYLES,
    buildDramaChatSystemPrompt,
    buildDramaEpisodeMessages,
    buildDramaOutlineMessages,
    buildDramaSettingMessages,
    type DramaStyle,
} from "../lib/drama";
import {
    buildAssetExtractionMessages,
    buildSeriesEpisodeMessages,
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
} from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Input } from "../lib/ui";
import {
    initialVideoOption,
    resolveVideoOption,
    useVideoModelOptions,
    useVideoProviders,
    videoKeyRequired,
} from "../lib/video-channels";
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

type ActionKey = "assets" | "images" | "storyboard" | "video" | "episodes" | "allboards" | "allvideos" | "full" | "script";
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
const CLIP_SECONDS_CHOICES = [15, 30, 45];
const EPISODE_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const TOTAL_EPISODE_CHOICES = [1, 5, 10, 30, 60, 80, 100];

const CN_DIGITS: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
};

function parseChineseNumber(raw: string) {
    let total = 0;
    let current = 0;
    for (const ch of raw) {
        if (ch === "十") {
            total += (current || 1) * 10;
            current = 0;
        } else if (ch === "百") {
            total += (current || 1) * 100;
            current = 0;
        } else if (ch in CN_DIGITS) {
            current = CN_DIGITS[ch];
        }
    }
    return total + current;
}

function parseCount(raw: string) {
    const digits = raw.replace(/[^\d]/g, "");
    if (digits) return Number(digits);
    return parseChineseNumber(raw);
}

const ACTION_ITEMS: { key: ActionKey; label: string; prompt: string; working: string }[] = [
    { key: "assets", label: "拆解资产", prompt: "拆解资产", working: "正在拆解角色与场景（技能 novel-asset-design-cli）…" },
    { key: "images", label: "生成形象图", prompt: "生成形象图", working: "正在生成角色与场景形象图（技能 canvas_cli）…" },
    { key: "storyboard", label: "设计分镜", prompt: "设计分镜", working: "正在设计分镜（技能 storyboard）…" },
    { key: "video", label: "生成视频", prompt: "生成视频", working: "正在生成片段视频（工具 run_node → edit_canvas_node）…" },
    { key: "episodes", label: "写完每集", prompt: "写完全剧每集正文", working: "正在写全剧每集剧本（技能 novel-script-creation）…" },
    { key: "allboards", label: "全剧分镜", prompt: "全剧分镜", working: "正在设计全剧分镜（技能 storyboard）…" },
    { key: "allvideos", label: "全剧视频", prompt: "全剧视频", working: "正在生成全剧视频…" },
    { key: "full", label: "全剧制作", prompt: "全剧制作", working: "正在全剧制作（剧本 → 资产 → 分镜 → 视频）…" },
    { key: "script", label: "写剧本", prompt: "按剧本自由创作技能写故事设定、分集梗概和第 1 集正文", working: "正在加载剧本自由创作技能…" },
];

const uid = (p = "m") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const DEFAULT_STYLE =
    DRAMA_STYLES.find((s) => s.styleId === "1779094923772_style") ?? DRAMA_STYLES[0];

const OPENING =
    "我是短剧编剧 Agent。把故事想法发给我，可以同时说题材、画面风格和集数，例如「现代都市，外卖员捡到会说话的猫，1 集」。我会先给故事设定，你确认后再写分集大纲和第 1 集正文。角色与场景图、故事板和视频可以点上方制作按钮，或直接说「拆解资产」「生成形象图」「设计分镜」「生成视频」。画幅、图片/视频模型、角色版式、分镜单段最大时长（15/30/45 秒）、总集数（最高 100 集）、当前集和首帧参考在「制作设置」里选；下方「全剧」一排可写完每集、生成全剧分镜和全剧视频，或点「全剧制作」一次跑完这三步。";

function initialMessages(): Msg[] {
    return [{ id: uid("a"), role: "assistant", text: OPENING }];
}

function detectAction(text: string): ActionKey | null {
    const t = text.replace(/\s+/g, "");
    if (/全剧制作|整部短剧.*(制作|做完)|一键.*全剧|完整.*短剧/.test(t)) return "full";
    if (/(全剧|所有集|每集|整部).*(分镜|故事板)|(分镜|故事板).*(全剧|所有集|每集|整部)/.test(t)) return "allboards";
    if (/(全剧|所有集|每集|整部).*(视频|片段)|(视频|片段).*(全剧|所有集|每集|整部)/.test(t)) return "allvideos";
    if (/每集都写|写完全剧|写完每集|全剧写本|全剧剧本|整套剧本|(全剧|所有集|每集|整部).*(写|正文|剧本)/.test(t)) {
        return "episodes";
    }
    if (/(剧本分析|拆解.*(角色|场景|资产)|(角色|场景|资产).*拆解)/.test(t)) return "assets";
    if (/(生成|出|补|画).*(形象图|角色图|场景图)/.test(t) || /补图/.test(t)) return "images";
    if (/(设计|生成|写).*(分镜|故事板)/.test(t)) return "storyboard";
    if (/(生成|出|做).*(视频|片段)/.test(t) || /试拍/.test(t)) return "video";
    if (
        /(剧本创作|写剧本|写故事|开始写|开始创作|故事设定|分集梗概|分集大纲|写第.*集|第.*集正文)/.test(t) ||
        /(小说|原著|长文|文章).*(改编|改成|转成|转|写成).*(剧本|短剧)/.test(t) ||
        /(改编|改写).*(小说|原著|剧本)/.test(t) ||
        /(把|将).*(小说|原著).*(改|写).*(剧本|短剧)/.test(t)
    ) {
        return "script";
    }
    return null;
}

/** 取最近一条真正描述故事的用户消息，用来给剧本技能当故事想法 */
function pickStoryIdea(messages: Msg[], fallback: string): string {
    const actionLike = /^(拆解资产|生成形象图|写完全剧|全剧制作|全剧分镜|全剧视频|设计分镜|生成视频|写剧本|剧本创作)/;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i];
        if (m.role !== "user" || m.busy) continue;
        const t = m.text.trim();
        if (t.length >= 6 && !actionLike.test(t)) return t;
    }
    return fallback.trim();
}

function findMentionedStyle(text: string): DramaStyle | undefined {
    return (
        ALL_DRAMA_STYLES.find((s) => text.includes(s.label)) ??
        ALL_DRAMA_STYLES.find((s) => text.includes(s.officialTitle))
    );
}

function parseEpisodeNumber(text: string): number | null {
    const match = text.replace(/\s+/g, "").match(/第([0-9]+|[零〇一二三四五六七八九十百]+)集/);
    if (!match) return null;
    const n = parseCount(match[1]);
    return n && n >= 1 && n <= 100 ? n : null;
}

function parseTotalEpisodeMention(text: string): number | null {
    const t = text.replace(/\s+/g, "");
    const patterns = [
        /(?:共|总共|一共|全剧|整部)([0-9]+|[零〇一二三四五六七八九十百]+)集/,
        /([0-9]+|[零〇一二三四五六七八九十百]+)集(?:短剧|全剧|系列|故事)/,
        /(?:写|做|拍|出)([0-9]+|[零〇一二三四五六七八九十百]+)集/,
    ];
    for (const pattern of patterns) {
        const match = t.match(pattern);
        if (!match) continue;
        const n = parseCount(match[1]);
        if (n && n >= 1 && n <= 100) return n;
    }
    for (const match of t.matchAll(/([0-9]+|[零〇一二三四五六七八九十百]+)集/g)) {
        const before = t.slice(0, match.index ?? 0);
        if (before.endsWith("第")) continue;
        const n = parseCount(match[1]);
        if (n && n >= 1 && n <= 100) return n;
    }
    return null;
}

function assetNameOf(assetKey: string) {
    const idx = assetKey.indexOf(":");
    return idx >= 0 ? assetKey.slice(idx + 1) : assetKey;
}

function scriptEpisodeTitle(script: string, index: number) {
    const firstLine = script.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
    const title = firstLine.replace(/^第\s*[0-9零〇一二三四五六七八九十百]+\s*集[\s:：·.-]*/, "").trim();
    return (title || `第 ${index} 集`).slice(0, 30);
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
    const router = useRouter();
    const textBase = useTextBase();
    const textKey = useTextKey();
    const imageBase = useImageBase();
    const imageKey = useImageKey();
    const videoProviders = useVideoProviders();
    const videoOptions = useVideoModelOptions();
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
    const [totalEpisodes, setTotalEpisodes] = useState(1);
    const [episodeInput, setEpisodeInput] = useState("1");
    const [totalEpisodesInput, setTotalEpisodesInput] = useState("1");
    const [episodeScripts, setEpisodeScripts] = useState<Record<number, string>>({});
    const [maxSegmentSeconds, setMaxSegmentSeconds] = useState(15);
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
                setTextModel((prev) => prev || texts[0] || "gpt-4o-mini");
                setImageModel((prev) => prev || prefImageModel || images[0] || "");
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [catalogEndpoints, prefImageModel]);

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

    const selectedVideo = useMemo(
        () =>
            resolveVideoOption(videoModel, videoOptions, videoProviders) ??
            initialVideoOption(videoOptions, videoProviders, prefVideoModel),
        [prefVideoModel, videoModel, videoOptions, videoProviders],
    );

    const videoModels = useMemo(() => {
        if (selectedVideo && !videoOptions.some((option) => option.value === selectedVideo.value)) {
            return [selectedVideo, ...videoOptions];
        }
        return videoOptions;
    }, [selectedVideo, videoOptions]);

    function currentVideoRoute() {
        if (
            !selectedVideo ||
            !selectedVideo.baseUrl ||
            (videoKeyRequired(selectedVideo.baseUrl) && !selectedVideo.key)
        ) {
            throw new Error("缺少视频接口配置，先到设置里填写视频通道地址与 Key。");
        }
        return selectedVideo;
    }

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

    function referenceImageForShot(
        shot: DramaShot,
        images: Record<string, string> = assetImages,
    ): string | undefined {
        for (const name of shot.references) {
            const uri = images[name] ?? images[`character:${name}`] ?? images[`scene:${name}`];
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

    async function writeSeriesScripts(
        total: number,
        transcript: string,
        styleForTurn: DramaStyle,
        existing: Record<number, string>,
        update: (text: string) => void,
        onEpisode: (index: number, script: string) => Promise<void> | void,
    ): Promise<Record<number, string>> {
        if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
        const model = textModel || textModels[0] || "gpt-4o-mini";
        const scripts: Record<number, string> = { ...existing };
        const written: string[] = [];
        for (let i = 1; i <= total; i += 1) {
            if (scripts[i]) {
                written.push(scripts[i]);
                continue;
            }
            update(`正在写全剧剧本：第 ${i}/${total} 集`);
            const reply = await chatCompletion({
                fitBaseUrl: textBase,
                fitKey: textKey,
                model,
                messages: buildSeriesEpisodeMessages(styleForTurn, transcript, total, i, written),
                temperature: 0.72,
            });
            const script = reply.trim();
            if (!script) throw new Error(`第 ${i} 集剧本返回空内容`);
            scripts[i] = script;
            written.push(script);
            await onEpisode(i, script);
        }
        return scripts;
    }

    async function designSeriesStoryboards(
        total: number,
        scripts: Record<number, string>,
        transcript: string,
        styleForTurn: DramaStyle,
        assetsForBoards: DramaAssets | null,
        existing: Record<number, DramaStoryboard>,
        overwrite: boolean,
        update: (text: string) => void,
        onBoard: (index: number, board: DramaStoryboard) => Promise<void> | void,
    ): Promise<Record<number, DramaStoryboard>> {
        if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
        const model = textModel || textModels[0] || "gpt-4o-mini";
        const boards: Record<number, DramaStoryboard> = { ...existing };
        for (let i = 1; i <= total; i += 1) {
            if (boards[i] && !overwrite) continue;
            const script = scripts[i];
            if (!script) throw new Error(`第 ${i} 集剧本尚未写出，先点「写完每集」。`);
            update(`正在设计全剧分镜：第 ${i}/${total} 集`);
            const reply = await chatCompletion({
                fitBaseUrl: textBase,
                fitKey: textKey,
                model,
                messages: buildStoryboardMessages(
                    styleForTurn,
                    transcript,
                    assetsForBoards,
                    i,
                    maxSegmentSeconds,
                    script,
                ),
                temperature: 0.5,
            });
            const parsed = parseDramaJson<DramaStoryboard>(reply);
            if (!parsed) throw new Error(`第 ${i} 集分镜解析失败，重试一次。`);
            const next = {
                ...normalizeStoryboard(parsed, maxSegmentSeconds),
                title: `第 ${i} 集故事板`,
            };
            if (!next.shots.length) throw new Error(`第 ${i} 集分镜为空。`);
            boards[i] = next;
            await onBoard(i, next);
        }
        return boards;
    }

    async function renderSeriesVideos(
        total: number,
        boards: Record<number, DramaStoryboard>,
        styleForTurn: DramaStyle,
        imagesForVideos: Record<string, string>,
        update: (text: string) => void,
        onEpisodeVideos: (index: number, videos: Attachment[]) => Promise<void> | void,
    ): Promise<{ generated: number; notes: string[] }> {
        const videoRoute = currentVideoRoute();
        const model = videoRoute.model;
        const notes: string[] = [];
        let generated = 0;
        for (let ep = 1; ep <= total; ep += 1) {
            const board = boards[ep];
            if (!board || !board.shots.length) {
                notes.push(`第 ${ep} 集缺少分镜。`);
                continue;
            }
            const epVideos: Attachment[] = [];
            for (let j = 0; j < board.shots.length; j += 1) {
                const shot = board.shots[j];
                update(`正在生成全剧视频：第 ${ep} 集 ${j + 1}/${board.shots.length}`);
                try {
                    const ratioText = aspect === "自动" ? "" : `\n画面比例 ${aspect}。`;
                    const prompt = `${styleForTurn.prompts.video || styleForTurn.instruction}\n${shot.videoPrompt}${ratioText}`.trim();
                    const reference = useFirstFrame ? referenceImageForShot(shot, imagesForVideos) : undefined;
                    const submitted = await submitVideo({
                        fitBaseUrl: videoRoute.baseUrl,
                        fitKey: videoRoute.key,
                        model,
                        prompt,
                        size: videoQuality,
                        duration: String(shot.durationSeconds),
                        image: reference,
                        ratio: aspect === "自动" ? undefined : aspect,
                        resolution: videoQuality,
                    });
                    const id = String(submitted.id ?? submitted.task_id ?? "");
                    if (!id) throw new Error("视频接口未返回任务编号");
                    let url = "";
                    let failure = "";
                    for (let n = 0; n < 240; n += 1) {
                        await new Promise((resolve) => setTimeout(resolve, 4000));
                        const task = await pollVideo({ fitBaseUrl: videoRoute.baseUrl, fitKey: videoRoute.key, id, model });
                        const status = String(task.status ?? "").toLowerCase();
                        const progress = typeof task.progress === "number" ? ` ${Math.round(task.progress)}%` : "";
                        update(`正在生成全剧视频：第 ${ep} 集 ${j + 1}/${board.shots.length} · ${status}${progress}`);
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
                    const labelText = `第${ep}集·第${shot.index}段 · ${shot.title}`;
                    epVideos.push({ uri: url, label: labelText });
                    generated += 1;
                    if (sink?.addVideo) {
                        try {
                            await sink.addVideo(labelText, url, prompt);
                        } catch (e) {
                            notes.push(`${labelText} 画布写入失败：${e instanceof Error ? e.message : "写入失败"}`);
                        }
                    }
                } catch (e) {
                    notes.push(`第 ${ep} 集第 ${shot.index} 段失败：${e instanceof Error ? e.message : "生成失败"}`);
                }
            }
            if (epVideos.length) await onEpisodeVideos(ep, epVideos);
        }
        return { generated, notes };
    }

    async function extractSeriesAssets(
        styleForTurn: DramaStyle,
        transcript: string,
        update: (text: string) => void,
    ): Promise<DramaAssets | null> {
        if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
        const model = textModel || textModels[0] || "gpt-4o-mini";
        update("正在拆解全剧角色、场景与道具…");
        const reply = await chatCompletion({
            fitBaseUrl: textBase,
            fitKey: textKey,
            model,
            messages: buildAssetExtractionMessages(styleForTurn, transcript),
            temperature: 0.35,
        });
        const parsed = parseDramaJson<DramaAssets>(reply);
        if (!parsed) return null;
        const next = normalizeDramaAssets(parsed);
        if (!next.characters.length && !next.scenes.length && !next.props.length) return null;
        return next;
    }

    async function generateSeriesImages(
        assetsInput: DramaAssets,
        existingImages: Record<string, string>,
        styleForTurn: DramaStyle,
        update: (text: string) => void,
    ): Promise<{ images: Attachment[]; notes: string[]; imagesMap: Record<string, string> }> {
        const imagesMap = { ...existingImages };
        const notes: string[] = [];
        const targets = [
            ...assetsInput.characters.map((asset) => ({
                title: `角色·${asset.name}`,
                assetKey: `character:${asset.name}`,
                prompt: characterImagePrompt(styleForTurn, asset, characterLayout),
            })),
            ...assetsInput.scenes.map((asset) => ({
                title: `场景·${asset.name}`,
                assetKey: `scene:${asset.name}`,
                prompt: sceneImagePrompt(styleForTurn, asset),
            })),
        ];
        const missing = targets.filter(
            (target) => !imagesMap[target.assetKey] && !imagesMap[assetNameOf(target.assetKey)],
        );
        if (!missing.length) return { images: [], notes, imagesMap };
        if (!imageBase || !imageKey) {
            notes.push("缺少图片接口配置，资产形象图未生成。");
            return { images: [], notes, imagesMap };
        }
        const images: Attachment[] = [];
        for (let i = 0; i < missing.length; i += 1) {
            const target = missing[i];
            update(`正在生成全剧资产形象图：${i + 1}/${missing.length} · ${target.title}`);
            try {
                const uri = await requestImage(target.prompt);
                images.push({
                    uri,
                    label: target.title,
                    assetKey: target.assetKey,
                    prompt: target.prompt,
                });
                imagesMap[target.assetKey] = uri;
                imagesMap[assetNameOf(target.assetKey)] = uri;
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
        return { images, notes, imagesMap };
    }

    useEffect(() => {
        setTotalEpisodesInput(String(totalEpisodes));
    }, [totalEpisodes]);

    useEffect(() => {
        setEpisodeInput(String(episode));
    }, [episode]);

    function applyCountInput(
        raw: string,
        setDraft: (value: string) => void,
        setValue: (value: number) => void,
    ) {
        const digits = raw.replace(/[^\d]/g, "");
        setDraft(digits);
        if (!digits) return;
        const n = Math.min(100, Number(digits));
        if (n >= 1) {
            setValue(n);
            setDraft(String(n));
        }
    }

    async function send() {
        const text = input.trim();
        if (!text || busy) return;
        const mentionedTotal = parseTotalEpisodeMention(text);
        if (mentionedTotal) setTotalEpisodes(mentionedTotal);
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
        const insertBeforeWorking = (message: Msg) => {
            setMessages((prev) => {
                const idx = prev.findIndex((m) => m.id === workingId);
                if (idx < 0) return [...prev, message];
                const next = [...prev];
                next.splice(idx, 0, message);
                return next;
            });
        };

        try {
            const found = findMentionedStyle(label);
            const styleForTurn = found ?? style;
            if (found) setStyle(found);
            const mentionedEpisode = parseEpisodeNumber(label);
            const episodeForTurn = mentionedEpisode ?? episode;
            if (mentionedEpisode) setEpisode(mentionedEpisode);
            const mentionedTotal = parseTotalEpisodeMention(label);
            const totalForTurn = mentionedTotal ?? totalEpisodes;
            if (mentionedTotal) setTotalEpisodes(mentionedTotal);

            if (action === "script") {
                // 对应即梦短剧 Agent 的真实技能调用：load_skill(novel-script-creation) →
                // novel_script_generate_story_outline → episode_synopses → episode
                if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
                const model = textModel || textModels[0] || "gpt-4o-mini";
                const fromText = triggerText
                    ? label
                          .replace(/^(写剧本|剧本创作|写故事|写第.*集正文|写第.*集|故事设定|分集梗概|分集大纲)[：:，,\s]*/, "")
                          .trim()
                    : "";
                const idea = pickStoryIdea(messages, fromText.length >= 6 ? fromText : "");
                if (!idea) {
                    finishWorking("先发一句故事想法（或整段小说），再点「写剧本」或说「写剧本」。");
                    return;
                }
                let storyIdea = idea;
                if (storyIdea.length > 3000) {
                    // 小说 / 长文：先提炼改编要点，再走故事设定 → 分集梗概 → 第 1 集正文
                    updateWorking(
                        `小说/长文改编预处理：正在提炼人物、主线与可拍摄场次（原文字数 ${storyIdea.length}）…`,
                    );
                    const brief = (
                        await chatCompletion({
                            fitBaseUrl: textBase,
                            fitKey: textKey,
                            model,
                            messages: [
                                {
                                    role: "system",
                                    content:
                                        "你是短剧改编编辑。把用户给出的小说/长文提炼成可直接写剧本的改编要点：人物小传、主线冲突、按顺序排列的关键场次、结局与钩子。保留原作核心设定与名场面，压缩次要支线；输出中文。",
                                },
                                { role: "user", content: storyIdea.slice(0, 24000) },
                            ],
                            temperature: 0.4,
                        })
                    ).trim();
                    if (brief) storyIdea = brief;
                }
                const genre =
                    DRAMA_GENRES.find((g) => label.includes(g.label) || idea.includes(g.label)) ??
                    DRAMA_GENRES.find((g) => g.label === "现代") ??
                    DRAMA_GENRES[0];
                const draft = { idea: storyIdea, genre, style: styleForTurn, episodes: totalForTurn };
                updateWorking(
                    `技能调用：load_skill(SkillName="novel-script-creation")\n工具调用：novel_script_generate_story_outline(episode_count=${totalForTurn})\n正在写故事设定…`,
                );
                const setting = (
                    await chatCompletion({
                        fitBaseUrl: textBase,
                        fitKey: textKey,
                        model,
                        messages: buildDramaSettingMessages(draft),
                        temperature: 0.75,
                    })
                ).trim();
                if (!setting) throw new Error("故事设定返回空内容");
                insertBeforeWorking({
                    id: uid("a"),
                    role: "assistant",
                    text: `故事设定（novel_script_generate_story_outline）\n\n${setting}`,
                });
                updateWorking(
                    `技能调用：novel_script_generate_episode_synopses(episode_count=${totalForTurn})\n正在写分集梗概…`,
                );
                const outline = (
                    await chatCompletion({
                        fitBaseUrl: textBase,
                        fitKey: textKey,
                        model,
                        messages: buildDramaOutlineMessages(draft, setting),
                        temperature: 0.75,
                    })
                ).trim();
                if (!outline) throw new Error("分集梗概返回空内容");
                insertBeforeWorking({
                    id: uid("a"),
                    role: "assistant",
                    text: `分集梗概（novel_script_generate_episode_synopses）\n\n${outline}`,
                });
                updateWorking(
                    `技能调用：novel_script_generate_episode(episode_index=1, episode_scope="outline")\n正在写第 1 集正文…`,
                );
                const episodeText = (
                    await chatCompletion({
                        fitBaseUrl: textBase,
                        fitKey: textKey,
                        model,
                        messages: buildDramaEpisodeMessages(draft, setting, outline),
                        temperature: 0.8,
                    })
                ).trim();
                if (!episodeText) throw new Error("第 1 集正文返回空内容");
                insertBeforeWorking({
                    id: uid("a"),
                    role: "assistant",
                    text: `第 1 集正文（novel_script_generate_episode）\n\n${episodeText}`,
                });
                setEpisodeScripts((prev) => ({ ...prev, [1]: episodeText }));
                setStoryboards((prev) => {
                    const next = { ...prev };
                    delete next[1];
                    return next;
                });
                setEpisode(1);
                if (sink?.addText) {
                    try {
                        await sink.addText("第 1 集剧本", episodeText);
                    } catch {
                        /* 画布写入失败不影响对话输出 */
                    }
                }
                finishWorking(`技能 novel-script-creation 已执行完：故事设定 → 分集梗概 → 第 1 集正文（${totalForTurn} 集）。`);
                return;
            }

            if (action === "episodes" || action === "allboards" || action === "allvideos" || action === "full") {
                if (!textBase || !textKey) throw new Error("缺少文本接口配置，先到设置里填写文本 API 与 Key。");
                const transcript = buildTranscript(baseMessages);
                const notes: string[] = [];
                const total = totalForTurn;
                let scriptsNow: Record<number, string> = { ...episodeScripts };
                let scriptsGenerated = 0;
                scriptsNow = await writeSeriesScripts(
                    total,
                    transcript,
                    styleForTurn,
                    scriptsNow,
                    updateWorking,
                    async (i, script) => {
                        scriptsGenerated += 1;
                        setEpisodeScripts((prev) => ({ ...prev, [i]: script }));
                        setStoryboards((prev) => {
                            const next = { ...prev };
                            delete next[i];
                            return next;
                        });
                        insertBeforeWorking({
                            id: uid("a"),
                            role: "assistant",
                            text: `第 ${i} 集 · ${scriptEpisodeTitle(script, i)}\n\n${script}`,
                        });
                        if (sink?.addText) {
                            try {
                                await sink.addText(`第 ${i} 集剧本`, script);
                            } catch (e) {
                                notes.push(`第 ${i} 集剧本画布写入失败：${e instanceof Error ? e.message : "写入失败"}`);
                            }
                        }
                    },
                );
                if (action === "episodes") {
                    const words = Object.values(scriptsNow).reduce((sum, script) => sum + script.length, 0);
                    const noteText = notes.length ? `\n${notes.join("\n")}` : "";
                    finishWorking(`全剧 ${total} 集剧本已写齐，约 ${words} 字。${noteText}`);
                    return;
                }

                let assetsNow = assets;
                let imagesNow: Record<string, string> = { ...assetImages };
                let imagesAdded = 0;
                if (action === "full") {
                    if (!assetsNow) {
                        try {
                            const scripted = Object.entries(scriptsNow)
                                .sort((a, b) => Number(a[0]) - Number(b[0]))
                                .map(([index, script]) => `第 ${index} 集正文：\n${script}`)
                                .join("\n\n");
                            const extracted = await extractSeriesAssets(
                                styleForTurn,
                                `${transcript}\n\n${scripted}`,
                                updateWorking,
                            );
                            if (extracted) {
                                assetsNow = extracted;
                                setAssets(extracted);
                                insertBeforeWorking({ id: uid("a"), role: "assistant", text: assetSummary(extracted) });
                                if (sink?.addText) {
                                    try {
                                        await sink.addText("角色与场景", assetNodeText(extracted));
                                    } catch (e) {
                                        notes.push(`资产画布写入失败：${e instanceof Error ? e.message : "写入失败"}`);
                                    }
                                }
                            } else {
                                notes.push("全剧资产拆解结果为空。");
                            }
                        } catch (e) {
                            notes.push(`全剧资产拆解失败：${e instanceof Error ? e.message : "拆解失败"}`);
                        }
                    }
                    if (assetsNow) {
                        try {
                            const imageResult = await generateSeriesImages(
                                assetsNow,
                                imagesNow,
                                styleForTurn,
                                updateWorking,
                            );
                            imagesNow = imageResult.imagesMap;
                            imagesAdded = imageResult.images.length;
                            notes.push(...imageResult.notes);
                            if (imageResult.images.length) {
                                insertBeforeWorking({
                                    id: uid("a"),
                                    role: "assistant",
                                    text: `全剧资产形象图：已生成 ${imageResult.images.length} 张。`,
                                    images: imageResult.images,
                                });
                            }
                        } catch (e) {
                            notes.push(`全剧资产形象图生成失败：${e instanceof Error ? e.message : "生成失败"}`);
                        }
                    }
                }

                let boardsNow: Record<number, DramaStoryboard> = { ...storyboards };
                const needsBoardWork =
                    action === "allboards" ||
                    action === "full" ||
                    scriptsGenerated > 0 ||
                    Array.from({ length: total }, (_, i) => i + 1).some((n) => !storyboards[n]);
                if (needsBoardWork) {
                    boardsNow = await designSeriesStoryboards(
                        total,
                        scriptsNow,
                        transcript,
                        styleForTurn,
                        assetsNow,
                        boardsNow,
                        action === "allboards" || action === "full" || scriptsGenerated > 0,
                        updateWorking,
                        async (i, board) => {
                            setStoryboards((prev) => ({ ...prev, [i]: board }));
                            insertBeforeWorking({
                                id: uid("a"),
                                role: "assistant",
                                text: storyboardSummary(board),
                            });
                            if (sink?.addText) {
                                try {
                                    await sink.addText(`第 ${i} 集故事板`, storyboardNodeText(board));
                                } catch (e) {
                                    notes.push(`第 ${i} 集分镜画布写入失败：${e instanceof Error ? e.message : "写入失败"}`);
                                }
                            }
                        },
                    );
                }
                const shotCount = Array.from({ length: total }, (_, i) => boardsNow[i + 1]).reduce(
                    (sum, board) => sum + (board?.shots.length ?? 0),
                    0,
                );
                if (action === "allboards") {
                    const noteText = notes.length ? `\n${notes.join("\n")}` : "";
                    finishWorking(`全剧 ${total} 集分镜已写齐，共 ${shotCount} 个镜头。${noteText}`);
                    return;
                }

                let videoResult: { generated: number; notes: string[] } = { generated: 0, notes: [] };
                videoResult = await renderSeriesVideos(
                    total,
                    boardsNow,
                    styleForTurn,
                    imagesNow,
                    updateWorking,
                    async (i, videos) => {
                        insertBeforeWorking({
                            id: uid("a"),
                            role: "assistant",
                            text: `第 ${i} 集视频`,
                            videos,
                        });
                    },
                );
                notes.push(...videoResult.notes);
                const noteText = notes.length ? `\n${notes.join("\n")}` : "";
                if (action === "full") {
                    const characterCount = assetsNow?.characters.length ?? 0;
                    const sceneCount = assetsNow?.scenes.length ?? 0;
                    finishWorking(
                        `全剧制作完成：${total} 集剧本、${characterCount} 个角色、${sceneCount} 个场景、${imagesAdded} 张新增形象图、${shotCount} 个镜头、${videoResult.generated} 段视频。${noteText}`,
                    );
                } else {
                    finishWorking(
                        `全剧视频已生成：${total} 集剧本、${shotCount} 个镜头、${videoResult.generated} 段视频。${noteText}`,
                    );
                }
                return;
            }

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
                    messages: buildStoryboardMessages(
                        styleForTurn,
                        transcript,
                        assets,
                        episodeForTurn,
                        maxSegmentSeconds,
                        episodeScripts[episodeForTurn],
                    ),
                    temperature: 0.5,
                });
                const parsed = parseDramaJson<DramaStoryboard>(reply);
                if (!parsed) throw new Error("分镜结果解析失败，重试一次。");
                const next = {
                    ...normalizeStoryboard(parsed, maxSegmentSeconds),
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
            const videoRoute = currentVideoRoute();
            const model = videoRoute.model;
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
                        fitBaseUrl: videoRoute.baseUrl,
                        fitKey: videoRoute.key,
                        model,
                        prompt,
                        size: videoQuality,
                        duration: String(shot.durationSeconds),
                        image: reference,
                        ratio: aspect === "自动" ? undefined : aspect,
                        resolution: videoQuality,
                    });
                    const id = String(submitted.id ?? submitted.task_id ?? "");
                    if (!id) throw new Error("视频接口未返回任务编号");
                    let url = "";
                    let failure = "";
                    for (let n = 0; n < 240; n += 1) {
                        await new Promise((resolve) => setTimeout(resolve, 4000));
                        const task = await pollVideo({ fitBaseUrl: videoRoute.baseUrl, fitKey: videoRoute.key, id, model });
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
                style={styles.actionBarTop}
                contentContainerStyle={styles.actionRow}
            >
                {ACTION_ITEMS.slice(0, 4).map((item) => (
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

            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.actionBar}
                contentContainerStyle={styles.actionRow}
            >
                <Text style={styles.actionRowTitle}>全剧 · {totalEpisodes} 集</Text>
                {ACTION_ITEMS.slice(4).map((item) => (
                    <Pressable
                        key={item.key}
                        disabled={busy}
                        onPress={() => {
                            h.tap();
                            void runProduction(item.key);
                        }}
                        style={[styles.actionChip, busy && { opacity: 0.45 }]}
                    >
                        <Text style={styles.actionText}>{item.label}</Text>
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

                            <SettingRow label="视频模型（通道 · 模型）">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {videoModels.map((option) => (
                                        <Chip
                                            key={option.value}
                                            label={option.label}
                                            active={selectedVideo?.value === option.value}
                                            onPress={() => setVideoModel(option.value)}
                                        />
                                    ))}
                                </ScrollView>
                            </SettingRow>

                            <SettingRow label="豆包账号（dola-pool 号池）">
                                <View style={styles.settingsChips}>
                                    <Chip label="扫码登录" onPress={() => router.push("/doubao-login")} />
                                </View>
                                <Text style={styles.settingHint}>号池为空时在这里直接扫二维码，登录成功即可用于视频生成。</Text>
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

                            <SettingRow label="分镜单段最大时长">
                                <View style={styles.settingsChips}>
                                    {CLIP_SECONDS_CHOICES.map((value) => (
                                        <Chip
                                            key={value}
                                            label={`${value} 秒`}
                                            active={maxSegmentSeconds === value}
                                            onPress={() => setMaxSegmentSeconds(value)}
                                        />
                                    ))}
                                </View>
                            </SettingRow>

                            <SettingRow label="总集数">
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                                    {TOTAL_EPISODE_CHOICES.map((value) => (
                                        <Chip
                                            key={value}
                                            label={`${value} 集`}
                                            active={totalEpisodes === value}
                                            onPress={() => setTotalEpisodes(value)}
                                        />
                                    ))}
                                </ScrollView>
                                <View style={styles.countRow}>
                                    <Text style={styles.countLabel}>自定义 1–100 集</Text>
                                    <Input
                                        value={totalEpisodesInput}
                                        onChangeText={(text) =>
                                            applyCountInput(text, setTotalEpisodesInput, setTotalEpisodes)
                                        }
                                        onBlur={() => setTotalEpisodesInput(String(totalEpisodes))}
                                        keyboardType="number-pad"
                                        maxLength={3}
                                        style={styles.countInput}
                                    />
                                </View>
                            </SettingRow>

                            <SettingRow label="当前集数">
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
                                <View style={styles.countRow}>
                                    <Text style={styles.countLabel}>自定义当前集</Text>
                                    <Input
                                        value={episodeInput}
                                        onChangeText={(text) => applyCountInput(text, setEpisodeInput, setEpisode)}
                                        onBlur={() => setEpisodeInput(String(episode))}
                                        keyboardType="number-pad"
                                        maxLength={3}
                                        style={styles.countInput}
                                    />
                                </View>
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
    actionBarTop: { flexGrow: 0 },
    actionBar: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: c.borderSoft },
    actionRow: { gap: gap.xs, paddingHorizontal: gap.md, paddingVertical: gap.xs, alignItems: "center" },
    actionRowTitle: { color: c.textDim, fontSize: font.xs, fontWeight: "600" },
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
    settingHint: { color: c.textFaint, fontSize: font.xs, lineHeight: 17 },
    settingsChips: { flexDirection: "row", flexWrap: "wrap", gap: gap.sm },
    countRow: { flexDirection: "row", alignItems: "center", gap: gap.sm, marginTop: gap.xs },
    countLabel: { color: c.textDim, fontSize: font.xs },
    countInput: { width: 74, minHeight: 36, paddingVertical: 4, textAlign: "center" },
    chips: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingRight: gap.md },
}));
