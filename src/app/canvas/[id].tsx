import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import {
    type GestureResponderEvent,
    ActivityIndicator,
    Alert,
    Modal,
    PanResponder,
    Pressable,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    useWindowDimensions,
    View,
} from "react-native";
import Slider from "@react-native-community/slider";
import {
    Aperture,
    Bot,
    FolderPlus,
    Info,
    Scissors,
    LayoutGrid,
    Menu,
    Moon,
    PanelLeftClose,
    PanelLeftOpen,
    Sun,
    FolderOpen,
    Library,
    Redo2,
    Settings2,
    Undo2,
    ArrowUp,
    AtSign,
    BookOpen,
    Brush,
    ChevronDown,
    CloudUpload,
    Copy,
    Download,
    Ellipsis,
    FileText,
    Grid2x2,
    Lock,
    LockOpen,
    Minus,
    RefreshCw,
    Sparkles,
    ZoomIn,
    AlignJustify,
    Eraser,
    Globe2,
    Hand,
    Home,
    Images,
    Image as ImageIcon,
    Layers,
    Layers3,
    MessageSquare,
    MousePointer2,
    Music,
    Music2,
    Maximize2,
    Palette,
    Plus,
    RotateCcw,
    RotateCw,
    Spline,
    Trash2,
    Type,
    Upload,
    Square,
    Video as VideoIcon,
    X,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import * as MediaLibrary from "expo-media-library";
import * as Sharing from "expo-sharing";
import { Image as ExpoImage } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import Svg, { Circle, Defs, Line, Path, Pattern, Rect } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { deleteCanvasProjects, fetchCurrentUser, generateAudio, generateImages, listCanvasProjects, saveCanvasProject, storageUrl, uploadFileToServer } from "../../lib/api";
import {
    chatCompletion,
    fetchCatalog,
    pickAudioModels,
    pickImageModels,
    pickTextModels,
    pollVideo,
    saveImageAsMyAsset,
    saveMyAsset,
    submitVideo,
    type Catalog,
} from "../../lib/api-extra";
import { cropImageRect, cropRatio, cropSquare, getImageSize, pickImageDataUrl, rotate90, splitImageGrid, upscaleToLongEdge } from "../../lib/image-ops";
import { ASPECT_OPTIONS, imageQualityLabel, imageSizeLabel, resolveRequestSize } from "../../lib/image-settings";
import { useHaptics } from "../../lib/haptics";
import { useAppStore, useCatalogEndpoints, useImageBase, useImageKey, useTextBase, useTextKey } from "../../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";
import { Button, Chip } from "../../lib/ui";
import {
    CanvasNodeType,
    NODE_LABEL,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeMetadata,
    type CanvasProject,
} from "../../lib/types";
import { NodeEditorModal } from "../../components/canvas/editor";
import { NodeListDrawer, PromptSheet } from "../../components/canvas/panels";
import { PromptChipEditor, type PromptChipEditorHandle } from "../../components/canvas/prompt-chip-editor";
import { CanvasSidePanel } from "../../components/canvas/side-panel";
import { CanvasAgentPanel, type AgentTool } from "../../components/canvas/agent-panel";
import { ImageSettingsContent, VideoSettingsContent } from "../../components/canvas/gen-settings";
import { MediaViewer, type ViewerAction } from "../../components/canvas/media-viewer";
import { CanvasNodeToolbar, type NodeTool } from "../../components/canvas/node-toolbar";
import { ImageToolbarSettingsModal, type ToolbarSettingTool } from "../../components/canvas/image-toolbar-settings";
import { SmartToolsSheet } from "../../components/canvas/smart-tools-sheet";
import type { SmartImagePreset } from "../../lib/smart-tools";
import { generateJimengImages } from "../../lib/jimeng";
import { multipartFile } from "../../lib/multipart";
import {
    initialVideoOption,
    resolveVideoOption,
    useVideoModelOptions,
    useVideoProviders,
    videoKeyRequired,
} from "../../lib/video-channels";
import { AngleDialog, AudioTrimDialog, CropDialog, MaskEditDialog, SplitDialog, UpscaleDialog } from "../../components/canvas/image-tools-dialogs";
import { BottomSheet, NodeTypeSheet, SheetList, type SheetItem } from "../../components/canvas/sheets";

type Viewport = { tx: number; ty: number; k: number };
type Box = { x1: number; y1: number; x2: number; y2: number } | null;
type Snapshot = { nodes: CanvasNodeData[]; connections: CanvasConnection[] };
type ResizeCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
const RESIZE_CORNERS: ResizeCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

/** 对齐网页端 canvas-image-toolbar-tools.tsx 的图片快捷工具与自定义配置 */
type ImageQuickToolId =
    | "info"
    | "delete"
    | "saveAsset"
    | "download"
    | "edit"
    | "copyPrompt"
    | "reversePrompt"
    | "replace"
    | "resize"
    | "maskEdit"
    | "crop"
    | "split"
    | "upscale"
    | "superResolve"
    | "angle"
    | "view";
type ImageQuickConfig = { ids: ImageQuickToolId[]; showLabels: boolean };
const IMAGE_QUICK_TOOLS_STORAGE_KEY = "canvas-image-quick-tools-v6";
const PANORAMA_QUICK_TOOLS_STORAGE_KEY = "canvas-panorama-quick-tools-v1";
const IMAGE_QUICK_ORDER: ImageQuickToolId[] = [
    "info",
    "delete",
    "saveAsset",
    "download",
    "edit",
    "copyPrompt",
    "reversePrompt",
    "replace",
    "resize",
    "maskEdit",
    "crop",
    "split",
    "upscale",
    "superResolve",
    "angle",
    "view",
];
const PANORAMA_QUICK_ORDER: ImageQuickToolId[] = IMAGE_QUICK_ORDER.filter((id) => id !== "replace");
const IMAGE_QUICK_DEFAULT: ImageQuickToolId[] = [
    "info",
    "delete",
    "saveAsset",
    "download",
    "copyPrompt",
    "reversePrompt",
    "replace",
    "maskEdit",
    "crop",
    "split",
    "upscale",
];
const PANORAMA_QUICK_DEFAULT: ImageQuickToolId[] = IMAGE_QUICK_DEFAULT.filter((id) => id !== "replace");
const IMAGE_PROMPT_REVERSE_PRESET = `请根据参考图片反推一段适合用于 AI 生图的提示词。

要求：
1. 只输出提示词正文，不要解释。
2. 覆盖主体、构图、风格、光线、色彩、材质、镜头和氛围。
3. 尽量写成可直接用于生图模型的完整提示词。`;

function readQuickConfig(raw: string | null, fallback: ImageQuickToolId[], order: ImageQuickToolId[]): ImageQuickConfig {
    if (!raw) return { ids: fallback, showLabels: true };
    try {
        const parsed = JSON.parse(raw) as { ids?: unknown; showLabels?: unknown };
        const list = Array.isArray(parsed.ids) ? parsed.ids.filter((id): id is ImageQuickToolId => typeof id === "string" && order.includes(id as ImageQuickToolId)) : fallback;
        const ids = order.filter((id) => list.includes(id));
        return { ids, showLabels: parsed.showLabels !== false };
    } catch {
        return { ids: fallback, showLabels: true };
    }
}

/**
 * 与开源网页端 infinite-canvas 同一套视口约定：
 * viewport.k 就是缩放比例（默认 1、范围 0.05–5），百分比直接显示 k×100。
 * 节点世界坐标与网页端一致（图片节点约 220×147），不再做 Q4 缩放归一化。
 */
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 5;
const DEFAULT_ZOOM = 1;
/**
 * 网页端 CanvasGrid：backgroundSize = 48 * k（屏幕像素），点半径 1.15px
 * （k < 0.12 时 0.8px），点阵/线阵跟随 viewport 平移。
 */
const BACKGROUND_GRID_WORLD = 48;
const BACKGROUND_DOT_SCREEN_RADIUS = 1.15;
const BACKGROUND_DOT_SCREEN_RADIUS_FAR = 0.8;
const STEP_X = 178;
const STEP_Y = 190;
const SNAP_PX = 8;
const MIN_SIZE = 60;

/** 小地图节点配色与网页端 canvas-mini-map 一致，图片/视频/音频/配置分类型着色 */
const minimapNodeColor = (type: CanvasNodeType, fallback: string) => {
    if (type === CanvasNodeType.Image || type === CanvasNodeType.Panorama) return "#10b981";
    if (type === CanvasNodeType.Video) return "#f97316";
    if (type === CanvasNodeType.Audio) return "#a855f7";
    if (type === CanvasNodeType.Config) return "#60a5fa";
    return fallback;
};
const MINIMAP_WIDTH = 156;
const MINIMAP_HEIGHT = 108;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** 设置里的比例字符串 / WxH 都折算成宽高比 */
/** 从宽高估算即梦支持的 ratio（1:1、4:3、3:4、16:9、9:16、3:2、2:3、21:9） */
const JIMENG_RATIOS: { label: string; value: number }[] = [
    { label: "1:1", value: 1 },
    { label: "4:3", value: 4 / 3 },
    { label: "3:4", value: 3 / 4 },
    { label: "16:9", value: 16 / 9 },
    { label: "9:16", value: 9 / 16 },
    { label: "3:2", value: 3 / 2 },
    { label: "2:3", value: 2 / 3 },
    { label: "21:9", value: 21 / 9 },
];
/** 给 Promise 加一层硬超时：即使底层 fetch 的 abort 未生效，界面也能在限定时间内退出 loading。 */
function withHardTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

function jimengRatioOf(width: number, height: number): string {
    const target = width > 0 && height > 0 ? width / height : 1;
    let best = "1:1";
    let diff = Number.POSITIVE_INFINITY;
    for (const ratio of JIMENG_RATIOS) {
        const d = Math.abs(Math.log(ratio.value / target));
        if (d < diff) {
            diff = d;
            best = ratio.label;
        }
    }
    return best;
}

function aspectFromSetting(size: string | undefined): number | null {
    const value = (size ?? "").trim();
    if (!value) return null;
    const match = /^(\d+)x(\d+)$/i.exec(value);
    if (match) {
        const width = Number(match[1]);
        const height = Number(match[2]);
        if (width > 0 && height > 0) return width / height;
    }
    const option = ASPECT_OPTIONS.find((item) => (item.size || item.value) === value || item.value === value);
    if (option && option.width > 0 && option.height > 0) return option.width / option.height;
    return null;
}

/**
 * LibTV Q4 media 节点尺寸换算到我们的世界坐标（Q4 媒体高 350/portrait 525/wide 623，
 * 节点缩放统一按 2.38 归一化）：横图高 147、竖图宽 147；最长边分别限制在 262/220。
 */
function mediaNodeSizeForAspect(aspect: number): { width: number; height: number } {
    const shortSide = 147;
    const maxWide = 262;
    const maxTall = 220;
    if (aspect >= 1) {
        let width = shortSide * aspect;
        let height = shortSide;
        if (width > maxWide) {
            width = maxWide;
            height = width / aspect;
        }
        return { width: Math.round(width), height: Math.round(height) };
    }
    let width = shortSide;
    let height = width / Math.max(aspect, 0.01);
    if (height > maxTall) {
        height = maxTall;
        width = height * aspect;
    }
    return { width: Math.round(width), height: Math.round(height) };
}
/** 以画布内某点为锚点缩放 viewport（网页端 setZoomScale / 滚轮缩放的同一套公式） */
const zoomViewportAround = (vp: Viewport, nextScale: number, x: number, y: number): Viewport => {
    const k = clamp(nextScale, MIN_ZOOM, MAX_ZOOM);
    return {
        k,
        tx: x - ((x - vp.tx) / vp.k) * k,
        ty: y - ((y - vp.ty) / vp.k) * k,
    };
};

/** 把所有节点框进屏幕（网页端 focusNode 的适配思路，上限 100%，留 48px 边距） */
const fitNodesViewport = (nodes: CanvasNodeData[], stageWidth: number, stageHeight: number): Viewport => {
    if (!nodes.length || stageWidth <= 0 || stageHeight <= 0) {
        return { tx: stageWidth / 2, ty: stageHeight / 2, k: DEFAULT_ZOOM };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
        minX = Math.min(minX, node.position.x);
        minY = Math.min(minY, node.position.y);
        maxX = Math.max(maxX, node.position.x + node.width);
        maxY = Math.max(maxY, node.position.y + node.height);
    }
    const padding = 48;
    const boundsW = Math.max(1, maxX - minX);
    const boundsH = Math.max(1, maxY - minY);
    const k = clamp(
        Math.min((stageWidth - padding * 2) / boundsW, (stageHeight - padding * 2) / boundsH),
        MIN_ZOOM,
        DEFAULT_ZOOM,
    );
    return {
        k,
        tx: stageWidth / 2 - ((minX + maxX) / 2) * k,
        ty: stageHeight / 2 - ((minY + maxY) / 2) * k,
    };
};

/** 生成任务类型，与官方 handleGenerateNode 的 mode 对应 */
type GenKind = "image" | "video" | "audio" | "text" | "panorama";

type NodeModelInfo = { kind: GenKind; model: string; label: string };

/** 官方 nodeSizeFromRatio / image.ts 的尺寸约定：全景固定 2:1 */
function genSize(kind: GenKind, ratio: string) {
    if (kind === "panorama") return { size: "1536x768", width: 220, height: 110 };
    if (ratio === "16:9" || ratio === "4:3") return { size: "1536x1024", width: 220, height: 147 };
    if (ratio === "9:16" || ratio === "3:4") return { size: "1024x1536", width: 147, height: 220 };
    return { size: "1024x1024", width: 168, height: 168 };
}

const KIND_OF_NODE: Record<string, GenKind> = {
    [CanvasNodeType.Video]: "video",
    [CanvasNodeType.Audio]: "audio",
    [CanvasNodeType.Text]: "text",
    [CanvasNodeType.Panorama]: "panorama",
    [CanvasNodeType.Image]: "image",
    [CanvasNodeType.Config]: "image",
};

/**
 * LibTV 的节点 action 连线关系映射表（解包 libtv.js 的模块 1883）。
 * 键是源 action，值是允许成为目标的 action。
 * 表里 video* → audio_generate 为 false，但 LibTV 的 checkActionTable 有一段
 * video_generate / video_edit / video_resource / video_clip_resource → audio_generate
 * 的特例放行，这里在 canConnectActions 里补上。
 */
const LIBTV_IMAGE_TARGETS: readonly string[] = [
    "text_generate",
    "image_generate",
    "image_edit",
    "video_generate",
    "video_edit",
    "audio_generate",
    "script_generate",
    "director_console_panorama_input",
];
const LIBTV_VIDEO_TARGETS: readonly string[] = [
    "text_generate",
    "video_generate",
    "video_edit",
    "video_clip_resource",
    "script_generate",
];
const LIBTV_AUDIO_TARGETS: readonly string[] = ["video_generate", "video_edit", "video_clip_resource", "audio_generate"];

const LIBTV_LINK_TARGETS: Record<string, readonly string[]> = {
    text_generate: ["text_generate", "image_generate", "video_generate", "video_edit", "audio_generate", "script_generate"],
    image_generate: LIBTV_IMAGE_TARGETS,
    image_edit: LIBTV_IMAGE_TARGETS,
    image_resource: LIBTV_IMAGE_TARGETS,
    video_generate: LIBTV_VIDEO_TARGETS,
    video_edit: LIBTV_VIDEO_TARGETS,
    video_resource: LIBTV_VIDEO_TARGETS,
    video_clip_resource: ["text_generate", "video_generate", "video_edit", "script_generate"],
    audio_generate: LIBTV_AUDIO_TARGETS,
    audio_resource: LIBTV_AUDIO_TARGETS,
    script_generate: [],
    director_console_panorama_input: [],
};

/** LibTV checkActionTable 的 video* → audio_generate 特例放行 */
const LIBTV_VIDEO_TO_AUDIO: readonly string[] = ["video_generate", "video_edit", "video_resource", "video_clip_resource"];

function canConnectActions(fromAction: string | null, toAction: string | null): boolean {
    if (!fromAction || !toAction) return false;
    if (toAction === "audio_generate" && LIBTV_VIDEO_TO_AUDIO.includes(fromAction)) return true;
    return LIBTV_LINK_TARGETS[fromAction]?.includes(toAction) ?? false;
}

/** LibTV 的 resolveActionFromData：带具体媒体内容的 image / video / audio 可能是 *_resource */
function hasLibTVMediaContent(node: CanvasNodeData): boolean {
    const meta = node.metadata as { content?: unknown; dataUrl?: unknown; storageKey?: unknown } | undefined;
    return Boolean(meta?.content || meta?.dataUrl || meta?.storageKey);
}

/** 生成流程会给节点写 prompt / model；LibTV 在生成开始时显式把 action 设成 *_generate */
function hasLibTVGeneratedAction(node: CanvasNodeData): boolean {
    const meta = node.metadata as { prompt?: unknown; model?: unknown; workflowRef?: unknown } | undefined;
    return Boolean(meta?.prompt || meta?.model || meta?.workflowRef);
}

/**
 * 画布节点 → LibTV action。对齐 LibTV 的两条赋值路径：
 * - 生成任务创建的节点 action 是 *_generate（即使已经有内容）；
 * - 上传 / 素材库插入、没有生成元数据的媒体节点 action 是 *_resource；
 * - 空节点也按 *_generate 处理。
 * Config 在 LibTV 里没有 action：它的左「＋」接收普通节点，右「＋」隐藏；
 * 批量生成时的 Config → 子节点边由生成流程内部创建。
 * Group 是画布容器，LibTV 的 group 本身也排除在 graph 连线之外。
 */
function libtvActionOf(node: CanvasNodeData): string | null {
    const media = hasLibTVMediaContent(node);
    const generated = !media || hasLibTVGeneratedAction(node);
    switch (node.type) {
        case CanvasNodeType.Text:
            return "text_generate";
        case CanvasNodeType.Image:
        case CanvasNodeType.Panorama:
            return generated ? "image_generate" : "image_resource";
        case CanvasNodeType.Video:
            return generated ? "video_generate" : "video_resource";
        case CanvasNodeType.Audio:
            return generated ? "audio_generate" : "audio_resource";
        case CanvasNodeType.Director:
            return "director_console_panorama_input";
        default:
            return null;
    }
}

/** 普通节点查 LibTV action 表；Config 按上游画布规则；Group 直接排除 */
function canConnectNodes(from: CanvasNodeData, to: CanvasNodeData): boolean {
    if (from.id === to.id) return false;
    if (from.type === CanvasNodeType.Group || to.type === CanvasNodeType.Group) return false;
    // 导演台和图片节点双向可连（上游 normalizeConnection 的 Director 分支），
    // 这样导演台右侧也有「＋」；其余节点继续走 LibTV action 表。
    if (from.type === CanvasNodeType.Director) return to.type === CanvasNodeType.Image || to.type === CanvasNodeType.Panorama;
    if (from.type === CanvasNodeType.Config) return false;
    if (to.type === CanvasNodeType.Config) return true;
    return canConnectActions(libtvActionOf(from), libtvActionOf(to));
}

/** 手柄可用性：除 Group 外都能起手；Config 只有左侧手柄。合法性在落点时由 linkRejection 判定 */
function canStartConnectionFrom(node: CanvasNodeData): boolean {
    return node.type !== CanvasNodeType.Group && node.type !== CanvasNodeType.Config;
}

/** 左侧「＋」：除 Group 外都能起手（Config 也在这里接收） */
function canReceiveConnection(node: CanvasNodeData): boolean {
    return node.type !== CanvasNodeType.Group;
}

/** 连线锚点 → (from,to)：右侧是出边，左侧是入边 */
function linkEndpoints(anchor: { id: string; side: "left" | "right" }, otherId: string) {
    return anchor.side === "right" ? { fromId: anchor.id, toId: otherId } : { fromId: otherId, toId: anchor.id };
}

/** 加边之前是否有环路：加 from→to 时，从 to 出发能走回 from 即成环 */
function connectionCreatesCycle(connections: CanvasConnection[], fromId: string, toId: string): boolean {
    const outgoing = new Map<string, string[]>();
    for (const edge of connections) {
        const list = outgoing.get(edge.fromNodeId);
        if (list) list.push(edge.toNodeId);
        else outgoing.set(edge.fromNodeId, [edge.toNodeId]);
    }
    const seen = new Set<string>();
    const stack = [toId];
    while (stack.length) {
        const current = stack.pop() as string;
        if (current === fromId) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        const next = outgoing.get(current);
        if (next) stack.push(...next);
    }
    return false;
}

/**
 * 按 LibTV 的校验管道顺序检查一条新边：
 * 端点缺失 → 自环 → 重复边 → 环路 → action 表。
 * 返回值是提示文案，null 表示通过。
 */
function linkRejection(
    nodes: CanvasNodeData[],
    connections: CanvasConnection[],
    fromId: string,
    toId: string,
): string | null {
    const from = nodes.find((n) => n.id === fromId);
    const to = nodes.find((n) => n.id === toId);
    if (!from || !to) return "节点不存在，无法连接";
    if (fromId === toId) return "节点不能连接到自身";
    if (connections.some((edge) => edge.fromNodeId === fromId && edge.toNodeId === toId)) return "该连接已存在";
    if (connectionCreatesCycle(connections, fromId, toId)) return "不允许形成环路";
    if (!canConnectNodes(from, to)) return "节点之间不支持此种连接";
    return null;
}

/**
 * 旧版本创建的连接可能不符合现在的 action 规则（尤其是带内容的节点升级成 *_resource 后）。
 * 项目加载时按 LibTV 的校验顺序清掉失效边；Config 批量生成的 Config → 子节点边保留。
 */
function sanitizeCanvasConnections(nodes: CanvasNodeData[], connections: CanvasConnection[]): CanvasConnection[] {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const kept: CanvasConnection[] = [];
    for (const edge of connections) {
        const from = byId.get(edge.fromNodeId);
        const to = byId.get(edge.toNodeId);
        if (!from || !to || from.id === to.id) continue;
        const batchRootId = (to.metadata as { batchRootId?: string } | undefined)?.batchRootId;
        const batchChildren = (from.metadata as { batchChildIds?: string[] } | undefined)?.batchChildIds;
        if (from.type === CanvasNodeType.Config && (batchRootId === from.id || batchChildren?.includes(to.id))) {
            if (!kept.some((e) => e.fromNodeId === from.id && e.toNodeId === to.id)) kept.push(edge);
            continue;
        }
        if (from.type === CanvasNodeType.Group || to.type === CanvasNodeType.Group) continue;
        if (!canConnectNodes(from, to)) continue;
        if (kept.some((e) => e.fromNodeId === from.id && e.toNodeId === to.id)) continue;
        if (connectionCreatesCycle(kept, from.id, to.id)) continue;
        kept.push(edge);
    }
    return kept;
}

/**
 * 内联 base64 太大时先压成 JPEG（宽 1280、质量 0.8）。
 * 服务端没开对象存储时这是唯一能把项目从十几 MB 降到几百 KB 的办法。
 */
async function shrinkInlineImage(uri: string): Promise<string> {
    if (!uri.startsWith("data:image/") || uri.length <= 400_000) return uri;
    try {
        const out = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 1280 } }], {
            compress: 0.8,
            format: ImageManipulator.SaveFormat.JPEG,
            base64: true,
        });
        if (!out.base64) return uri;
        const next = `data:image/jpeg;base64,${out.base64}`;
        return next.length < uri.length ? next : uri;
    } catch {
        return uri;
    }
}
function imageUriOf(node: CanvasNodeData, baseUrl: string): string | null {
    const meta = node.metadata ?? {};
    const content = typeof meta.content === "string" ? meta.content : "";
    if (/^(https?:|data:image\/)/i.test(content)) return content;
    const dataUrl = typeof meta.dataUrl === "string" ? meta.dataUrl : "";
    if (/^(https?:|data:image\/)/i.test(dataUrl)) return dataUrl;
    // references 是生成时的参考输入，不能当节点内容，否则一加参考图节点就显示成参考图
    if (typeof meta.storageKey === "string" && meta.storageKey) {
        const resolved = storageUrl(baseUrl, meta.storageKey);
        return resolved || null;
    }
    return null;
}

/** 视频 / 音频节点的可播放地址：本地 file:// 或 http(s)、data: */
function mediaUriOf(node: CanvasNodeData, baseUrl: string): string | null {
    const meta = node.metadata ?? {};
    const content = typeof meta.content === "string" ? meta.content : "";
    if (/^(https?:|file:|data:(video|audio)\/)/i.test(content)) return content;
    // 同上：参考图/参考视频不是节点内容
    if (typeof meta.storageKey === "string" && meta.storageKey) return storageUrl(baseUrl, meta.storageKey) || null;
    return null;
}

/** 视频 / 音频预览：原生播放器，与官方节点内联播放一致 */
function MediaPreview({ uri }: { uri: string }) {
    const player = useVideoPlayer(uri, (p) => {
        p.loop = true;
        p.play();
    });
    return <VideoView style={styles_preview.media} player={player} nativeControls contentFit="contain" />;
}

/** 节点卡片内联视频预览：静音循环播放、不拦截触摸，双击节点进入全屏播放器 */
function InlineVideoPreview({ uri }: { uri: string }) {
    const player = useVideoPlayer(uri, (p) => {
        p.loop = true;
        p.muted = true;
        p.play();
    });
    return <VideoView style={styles_previewInline.video} player={player} nativeControls={false} contentFit="cover" />;
}

const styles_preview = StyleSheet.create({
    media: { width: "92%", height: "70%" },
});
const styles_previewInline = StyleSheet.create({
    video: { width: "100%", height: "100%", borderRadius: 12 },
});

function nextSpot(nodes: CanvasNodeData[], near?: { x: number; y: number }) {
    const occupied = new Set(
        nodes.map((n) => `${Math.round((n.position.x - 32) / STEP_X)},${Math.round((n.position.y - 56) / STEP_Y)}`),
    );
    const baseX = near ? Math.max(0, Math.round((near.x - 32) / STEP_X)) : 0;
    const baseY = near ? Math.max(0, Math.round((near.y - 56) / STEP_Y)) : 0;
    for (let ring = 0; ring < 12; ring++) {
        for (let dy = -ring; dy <= ring; dy++) {
            for (let dx = -ring; dx <= ring; dx++) {
                const col = baseX + dx;
                const row = baseY + dy;
                if (col < 0 || row < 0) continue;
                if (!occupied.has(`${col},${row}`)) return { x: 32 + col * STEP_X, y: 56 + row * STEP_Y };
            }
        }
    }
    return { x: 32, y: 56 };
}

/** 轴向上的候选点：[起点, 终点, 中点]；which 与这个顺序一致 */
function snapAxisCandidates(next: number, size: number): number[] {
    return [next, next + size, next + size / 2];
}

/**
 * 拖动时的吸附：返回对齐后的位置与应该显示的辅助线（世界坐标）。
 * 已经吸住的参考线有 1.75 倍阈值的保持区（迟滞），手指在阈值边界轻微抖动时
 * 不会在「吸住 / 放开」之间来回切，节点与连线也就不会跟着抖。
 */
function snapPosition(
    node: CanvasNodeData,
    next: { x: number; y: number },
    others: CanvasNodeData[],
    k: number,
    latch?: { x: { guide: number; which: number } | null; y: { guide: number; which: number } | null },
) {
    const threshold = SNAP_PX / k;
    const hold = threshold * 1.75;
    const candidatesX = snapAxisCandidates(next.x, node.width);
    const candidatesY = snapAxisCandidates(next.y, node.height);
    let x = next.x;
    let y = next.y;
    let guideX: number | null = null;
    let guideY: number | null = null;

    let lx = latch?.x ?? null;
    if (lx) {
        const delta = lx.guide - candidatesX[lx.which];
        if (Math.abs(delta) <= hold) {
            x = next.x + delta;
            guideX = lx.guide;
        } else {
            lx = null;
            if (latch) latch.x = null;
        }
    }
    if (!lx) {
        let best = threshold;
        let found: { guide: number; which: number } | null = null;
        for (const other of others) {
            if (other.id === node.id) continue;
            const otherX = [other.position.x, other.position.x + other.width, other.position.x + other.width / 2];
            for (let which = 0; which < otherX.length; which++) {
                const distance = Math.abs(candidatesX[which] - otherX[which]);
                if (distance < best) {
                    best = distance;
                    found = { guide: otherX[which], which };
                }
            }
        }
        if (found) {
            x = next.x + (found.guide - candidatesX[found.which]);
            guideX = found.guide;
            if (latch) latch.x = found;
        }
    }

    let ly = latch?.y ?? null;
    if (ly) {
        const delta = ly.guide - candidatesY[ly.which];
        if (Math.abs(delta) <= hold) {
            y = next.y + delta;
            guideY = ly.guide;
        } else {
            ly = null;
            if (latch) latch.y = null;
        }
    }
    if (!ly) {
        let best = threshold;
        let found: { guide: number; which: number } | null = null;
        for (const other of others) {
            if (other.id === node.id) continue;
            const otherY = [other.position.y, other.position.y + other.height, other.position.y + other.height / 2];
            for (let which = 0; which < otherY.length; which++) {
                const distance = Math.abs(candidatesY[which] - otherY[which]);
                if (distance < best) {
                    best = distance;
                    found = { guide: otherY[which], which };
                }
            }
        }
        if (found) {
            y = next.y + (found.guide - candidatesY[found.which]);
            guideY = found.guide;
            if (latch) latch.y = found;
        }
    }
    return { x, y, guideX, guideY };
}

export default function CanvasRoute() {
    const { id } = useLocalSearchParams<{ id: string }>();
    // 按画布 id 重新挂载：切换画布时隔离上一张画布的生成任务、选区、面板和任务状态，
    // 避免旧画布的状态串到新画布。
    return <CanvasScreen key={String(id ?? "")} />;
}

function CanvasScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const navigation = useNavigation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();

    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const fitBaseUrl = useImageBase();
    const jimengBaseUrl = useAppStore((s) => s.jimengBaseUrl);
    const jimengToken = useAppStore((s) => s.jimengToken);
    const jimengModel = useAppStore((s) => s.jimengModel);
    const jimengProxy = useAppStore((s) => s.jimengProxy);
    const videoProviders = useVideoProviders();
    const videoOptions = useVideoModelOptions();
    const textBaseUrl = useTextBase();
    const fitKey = useImageKey();
    const textKey = useTextKey();
    const catalogEndpoints = useCatalogEndpoints();
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);
    const toggleTheme = useAppStore((s) => s.toggleTheme);
    const setTheme = useAppStore((s) => s.setTheme);
    const isDark = useAppStore((s) => s.theme) === "dark";

    const [project, setProject] = useState<CanvasProject | null>(null);
    const projectRef = useRef<CanvasProject | null>(null);
    useEffect(() => {
        projectRef.current = project;
    }, [project]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [vp, setVp] = useState<Viewport>({ tx: 0, ty: 0, k: DEFAULT_ZOOM });
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [boxArmed, setBoxArmed] = useState(false);
    const [moveMode, setMoveMode] = useState(false);
    const [appearanceOpen, setAppearanceOpen] = useState(false);
    const [agentOpen, setAgentOpen] = useState(false);
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [box, setBox] = useState<Box>(null);
    const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
    const [previewUri, setPreviewUri] = useState<string | null>(null);
    const [previewMedia, setPreviewMedia] = useState<string | null>(null);
    /** 连线锚点：右侧「＋」是出边，左侧「＋」是入边；再点候选节点成边 */
    const [linkAnchor, setLinkAnchor] = useState<{ id: string; side: "left" | "right" } | null>(null);
    const [sideOpen, setSideOpen] = useState(true);
    const [sideWidth, setSideWidth] = useState(300);
    const sideWidthRef = useRef(300);
    const resizeSide = useCallback((delta: number) => {
        // 用 ref 做同步基准：连着拖动时多个 delta 会合批，松手瞬间也要能读到最终宽度
        const next = Math.min(420, Math.max(0, sideWidthRef.current + delta));
        sideWidthRef.current = next;
        setSideWidth(next);
    }, []);
    /** 松手时宽度已经很小就直接收起面板，像 LibTV 一样可以整块滑走 */
    const endSideResize = useCallback(() => {
        if (sideWidthRef.current < 100) {
            setSideOpen(false);
            setSideWidth(300);
            sideWidthRef.current = 300;
        } else if (sideWidthRef.current < 220) {
            setSideWidth(220);
            sideWidthRef.current = 220;
        }
    }, []);
    useEffect(() => {
        AsyncStorage.getItem("infinite-canvas:side-width")
            .then((raw) => {
                const n = Number(raw);
                if (Number.isFinite(n) && n >= 220 && n <= 420) {
                    sideWidthRef.current = n;
                    setSideWidth(n);
                }
            })
            .catch(() => undefined);
    }, []);
    useEffect(() => {
        const id = setTimeout(() => {
            void AsyncStorage.setItem("infinite-canvas:side-width", String(Math.round(sideWidth))).catch(() => undefined);
        }, 400);
        return () => clearTimeout(id);
    }, [sideWidth]);
    const { width: winW, height: winH } = useWindowDimensions();
    const isLandscape = winW > winH;
    const [toolbarExpanded, setToolbarExpanded] = useState(false);
    const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
    /** 吸附迟滞：手指在阈值边缘抖动时保持已经吸上的那条参考线，避免节点来回跳 */
    const snapLatch = useRef<{ x: { guide: number; which: number } | null; y: { guide: number; which: number } | null }>({
        x: null,
        y: null,
    });
    /** 当前显示的辅助线；和 state 同步，方便每帧比较，只有变化时才触发渲染 */
    const guidesRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [hideConnections, setHideConnections] = useState(false);
    const [background, setBackground] = useState<"dots" | "grid" | "blank">("dots");

    const [addOpen, setAddOpen] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [titleOpen, setTitleOpen] = useState(false);
    const [ctxMenu, setCtxMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
    const [listOpen, setListOpen] = useState(false);
    const [miniMapOpen, setMiniMapOpen] = useState(false);
    const [temporaryPan, setTemporaryPan] = useState(false);
    const [gestureHelpOpen, setGestureHelpOpen] = useState(false);
    const [editorId, setEditorId] = useState<string | null>(null);
    const [imageQuickConfig, setImageQuickConfig] = useState<ImageQuickConfig>({ ids: IMAGE_QUICK_DEFAULT, showLabels: true });
    const [panoramaQuickConfig, setPanoramaQuickConfig] = useState<ImageQuickConfig>({ ids: PANORAMA_QUICK_DEFAULT, showLabels: true });
    const [toolbarSettingsOpen, setToolbarSettingsOpen] = useState(false);
    const [smartToolsFor, setSmartToolsFor] = useState<string | null>(null);
    const [nodeCreateMenu, setNodeCreateMenu] = useState<null | { screenX: number; screenY: number; worldX: number; worldY: number }>(null);
    const [imageToolDialog, setImageToolDialog] = useState<null | {
        kind: "crop" | "split" | "upscale" | "angle" | "maskEdit" | "trimAudio";
        nodeId: string;
    }>(null);
    /** 网页端 dialogNodeId：只有「打开对话框」才显示输入面板 */
    const [panelNodeId, setPanelNodeId] = useState<string | null>(null);
    const [composerCollapsed, setComposerCollapsed] = useState(false);
    const [promptOpen, setPromptOpen] = useState(false);
    useEffect(() => {
        let alive = true;
        Promise.all([
            AsyncStorage.getItem(IMAGE_QUICK_TOOLS_STORAGE_KEY).catch(() => null),
            AsyncStorage.getItem(PANORAMA_QUICK_TOOLS_STORAGE_KEY).catch(() => null),
        ]).then(([imageRaw, panoramaRaw]) => {
            if (!alive) return;
            setImageQuickConfig(readQuickConfig(imageRaw, IMAGE_QUICK_DEFAULT, IMAGE_QUICK_ORDER));
            setPanoramaQuickConfig(readQuickConfig(panoramaRaw, PANORAMA_QUICK_DEFAULT, PANORAMA_QUICK_ORDER));
        });
        return () => {
            alive = false;
        };
    }, []);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const prefImageModel = useAppStore((st) => st.modelImage);
    const prefVideoModel = useAppStore((st) => st.modelVideo);
    const prefTextModel = useAppStore((st) => st.modelText);
    const videoModelLabels = useMemo<Record<string, string>>(
        () => Object.fromEntries(videoOptions.map((option) => [option.value, option.label])),
        [videoOptions],
    );
    const [imageModel, setImageModel] = useState(prefImageModel);
    const [genMode, setGenMode] = useState<GenKind>("image");
    const [genModel, setGenModel] = useState(prefImageModel);
    const selectedVideoModel = useMemo(
        () =>
            resolveVideoOption(genModel, videoOptions, videoProviders) ??
            initialVideoOption(videoOptions, videoProviders, prefVideoModel),
        [genModel, prefVideoModel, videoOptions, videoProviders],
    );
    const activeGenModel = genMode === "video" ? selectedVideoModel?.value ?? "" : genModel;
    const [textModel, setTextModel] = useState(prefTextModel);
    const [promptText, setPromptText] = useState("");
    // 节点卡片上的就地浮层：与网页端 node prompt panel 的 popover 一致，点一下展开而不是跳页
    const [boardPop, setBoardPop] = useState<null | "model" | "settings" | "camera">(null);
    const [boardQuality, setBoardQuality] = useState("auto");
    const [boardSize, setBoardSize] = useState("auto");
    const [boardFormat, setBoardFormat] = useState("");
    const [boardSnap16, setBoardSnap16] = useState(true);
    const [boardCount, setBoardCount] = useState(1);
    /** 参考内容选择器：为哪个节点挑参考图 */
    const [refPickFor, setRefPickFor] = useState<string | null>(null);
    /** 输入 @ 时弹出的参考引用列表 */
    const [mentionOpen, setMentionOpen] = useState(false);
    /** LibTV 式富文本输入框：@图片N 一直是 24px 缩略图 chip，点击看大图 */
    const promptEditorRef = useRef<PromptChipEditorHandle | null>(null);
    /** 内联提示词面板高度，键盘弹出后用来把面板顶到可见区域 */
    const panelHeightRef = useRef(0);
    const promptFocusedNodeIdRef = useRef<string | null>(null);
    const promptPanelNodeIdRef = useRef<string | null>(null);
    const promptFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** 当前 @ 查询词，交给原生渲染 mention 菜单 */
    const [mentionQuery, setMentionQuery] = useState("");
    /** 断开引用：列表/画布两种视图 */
    const [disconnectOpen, setDisconnectOpen] = useState(false);
    const [disconnectMode, setDisconnectMode] = useState<"list" | "canvas">("list");
    const [disconnectPicked, setDisconnectPicked] = useState<string[]>([]);
    const [disconnectNodeId, setDisconnectNodeId] = useState<string | null>(null);
    const [disconnectBox, setDisconnectBox] = useState({ w: 1, h: 1 });
    /** 双击节点后的全屏查看器 */
    const [viewerId, setViewerId] = useState<string | null>(null);

    /** 每个节点独立的运行态：一个节点生成时，其他节点和新画布节点仍可提交 */
    const [runningNodeIds, setRunningNodeIds] = useState<Set<string>>(() => new Set());
    const runningNodeIdsRef = useRef<Set<string>>(new Set());
    const setNodesRunning = useCallback((nodeIds: string[], running: boolean) => {
        if (!nodeIds.length) return;
        let changed = false;
        for (const nodeId of nodeIds) {
            if (running) {
                if (!runningNodeIdsRef.current.has(nodeId)) {
                    runningNodeIdsRef.current.add(nodeId);
                    changed = true;
                }
            } else if (runningNodeIdsRef.current.delete(nodeId)) {
                changed = true;
            }
        }
        if (changed) setRunningNodeIds(new Set(runningNodeIdsRef.current));
    }, []);

    const [polishing, setPolishing] = useState(false);

    const undoStack = useRef<Snapshot[]>([]);
    const redoStack = useRef<Snapshot[]>([]);
    const clipboard = useRef<Snapshot | null>(null);
    const [clipCount, setClipCount] = useState(0);
    const vpRef = useRef(vp);
    /** 每个画布只做一次首屏定位：有保存的视口就用，没有就把全部节点框进屏幕 */
    const initViewportFor = useRef<string | null>(null);
    const lastViewportSaved = useRef("");
    useEffect(() => {
        selectedIdsAtBoxStart.current = selectedIds;
    }, [selectedIds]);
    useEffect(() => {
        vpRef.current = vp;
    }, [vp]);
    const selectedIdsAtBoxStart = useRef<string[]>([]);
    const stage = useRef({
        pinch: 0,
        pinchStart: null as null | { dist: number; focalX: number; focalY: number; tx: number; ty: number; k: number },
        wasPinch: false,
        gestureDx: 0,
        gestureDy: 0,
        box: null as null | { x: number; y: number },
        selAtBoxStart: [] as string[],
    });
    const stageRef = useRef<View>(null);
    const stageOrigin = useRef({ x: 0, y: 0 });
    const temporaryPanRef = useRef(false);
    const lastPan = useRef({ dx: 0, dy: 0 });
    const lastBlankTapRef = useRef({ t: 0, x: 0, y: 0 });
    // 抓手模式要放行浮动按钮：尺寸用 ref 读，避免手势闭包拿到旧值
    const stageSizeRef = useRef({ w: 0, h: 0 });
    const miniMapRef = useRef(false);
    useEffect(() => {
        miniMapRef.current = miniMapOpen;
    }, [miniMapOpen]);

    useEffect(() => {
        fetchCatalog(catalogEndpoints)
            .then((res) => {
                setCatalog(res);
                const models = pickImageModels(res);
                if (prefImageModel) setImageModel(prefImageModel);
                else if (models.length) setImageModel(models[0]);
                const textModels = pickTextModels(res);
                const textPick = prefTextModel || textModels[0] || "";
                setGenModel((cur) => cur || models[0] || "");
                setTextModel(textPick);
            })
            .catch(() => undefined);
    }, [catalogEndpoints, fitBaseUrl, prefImageModel, prefTextModel]);

    useEffect(() => {
        let alive = true;
        (async () => {
            if (!token) {
                setError("未登录");
                setLoading(false);
                return;
            }
            try {
                const [list, me] = await Promise.all([
                    listCanvasProjects(serverUrl, token),
                    user ? Promise.resolve(user) : fetchCurrentUser(serverUrl, token).catch(() => null),
                ]);
                if (me && !user) setUser(me);
                const found = (list ?? []).find((p) => p.id === id) ?? null;
                if (!alive) return;
                if (!found) setError("这台服务器上找不到这张画布");
                else {
                    // 旧数据：生成结果只存在 references 里，补一次 content，避免节点变空白；
                    // 重新加载画布时，旧进程里的请求已经断开，loading 节点归为出错并允许重试。
                    let staleLoadingFixed = false;
                    const nodes = (found.nodes ?? []).map((n) => {
                        let next = n;
                        const m = next.metadata ?? {};
                        if (m.status === "loading") {
                            next = {
                                ...next,
                                metadata: {
                                    ...m,
                                    status: "error",
                                    errorDetails: "上次生成在后台中断，点重试继续",
                                    progress: 0,
                                    elapsedSec: undefined,
                                    startedAt: undefined,
                                },
                            };
                            staleLoadingFixed = true;
                        }
                        const nm = next.metadata ?? {};
                        if (!nm.content && nm.status === "success" && Array.isArray(nm.references) && nm.references.length) {
                            next = { ...next, metadata: { ...nm, content: nm.references[0] } };
                        }
                        return next;
                    });
                    const loadedConnections = sanitizeCanvasConnections(nodes, found.connections ?? []);
                    setProject({ ...found, nodes, connections: loadedConnections });
                    if (staleLoadingFixed || loadedConnections.length !== (found.connections?.length ?? 0)) setDirty(true);
                }
            } catch (e) {
                if (alive) setError(e instanceof Error ? e.message : "加载失败");
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [id, serverUrl, token, user, setUser]);

    useEffect(() => {
        navigation.setOptions({ headerShown: false });
    }, [navigation]);

    // 首屏视口：优先恢复项目保存的 viewport，否则把所有节点框进屏幕，避免打开后找不到节点
    useEffect(() => {
        if (loading || !project || stageSize.w <= 0 || stageSize.h <= 0) return;
        if (initViewportFor.current === project.id) return;
        initViewportFor.current = project.id;
        const saved = project.viewport;
        const validSaved =
            saved &&
            Number.isFinite(saved.x) &&
            Number.isFinite(saved.y) &&
            Number.isFinite(saved.k) &&
            saved.k > 0 &&
            !(saved.x === 0 && saved.y === 0 && saved.k === 1);
        setVp(
            validSaved
                ? { tx: saved.x, ty: saved.y, k: clamp(saved.k, MIN_ZOOM, MAX_ZOOM) }
                : fitNodesViewport(project.nodes, stageSize.w, stageSize.h),
        );
    }, [loading, project, stageSize.w, stageSize.h]);

    // 平移/缩放停下来后把视口写回项目（与网页端 project.viewport 同构），刷新或换设备回来还在原位
    useEffect(() => {
        if (loading || !project) return;
        const t = setTimeout(() => {
            const key = `${vp.tx.toFixed(1)},${vp.ty.toFixed(1)},${vp.k.toFixed(4)}`;
            if (lastViewportSaved.current === key) return;
            lastViewportSaved.current = key;
            setProject((prev) => (prev ? { ...prev, viewport: { x: vp.tx, y: vp.ty, k: vp.k } } : prev));
            setDirty(true);
        }, 700);
        return () => clearTimeout(t);
    }, [vp, loading, project]);

    useEffect(() => {
        const timer = setTimeout(() => setToolbarExpanded(isLandscape), 0);
        return () => clearTimeout(timer);
    }, [isLandscape]);
    // 只在选中节点变化时同步输入框；生成进度/结果写回节点时保留用户正在编辑的文字
    const promptSyncKey = useRef("");
    useEffect(() => {
        const key = selectedIds.length === 1 ? selectedIds[0] : selectedIds.length === 0 ? "" : "__multi__";
        if (promptSyncKey.current === key) return;
        promptSyncKey.current = key;
        const sel = selectedIds.length === 1 ? (project?.nodes ?? []).find((n) => n.id === selectedIds[0]) : undefined;
        const text = sel ? String(sel.metadata?.prompt ?? sel.metadata?.content ?? "") : "";
        const timer = setTimeout(() => {
            setPromptText(text);
            setMentionOpen(false);
            setMentionQuery("");
            setBoardPop(null);
        }, 0);
        return () => clearTimeout(timer);
    }, [selectedIds, project?.nodes]);

    const pushHistory = useCallback((p: CanvasProject) => {
        undoStack.current.push({ nodes: p.nodes, connections: p.connections });
        if (undoStack.current.length > 60) undoStack.current.shift();
        redoStack.current = [];
    }, []);

    const patch = useCallback(
        (fn: (p: CanvasProject) => CanvasProject, withHistory = true) => {
            setProject((prev) => {
                if (!prev) return prev;
                if (withHistory) pushHistory(prev);
                return fn(prev);
            });
            setDirty(true);
        },
        [pushHistory],
    );

    /** 更改图像/视频比例时，让节点自身按 Q4 媒体节点尺寸同步 */
    const resizeNodeToAspect = useCallback(
        (nodeId: string, aspect: number | null) => {
            if (!aspect) return;
            patch((p) => ({
                ...p,
                nodes: p.nodes.map((n) => {
                    if (n.id !== nodeId || (n.type !== CanvasNodeType.Image && n.type !== CanvasNodeType.Video)) return n;
                    const size = mediaNodeSizeForAspect(aspect);
                    if (n.width === size.width && n.height === size.height) return n;
                    return { ...n, width: size.width, height: size.height };
                }),
            }));
        },
        [patch],
    );

    const undo = useCallback(() => {
        setProject((prev) => {
            if (!prev) return prev;
            const last = undoStack.current.pop();
            if (!last) return prev;
            redoStack.current.push({ nodes: prev.nodes, connections: prev.connections });
            return { ...prev, nodes: last.nodes, connections: last.connections };
        });
        setDirty(true);
        h.soft();
    }, [h]);

    const redo = useCallback(() => {
        setProject((prev) => {
            if (!prev) return prev;
            const next = redoStack.current.pop();
            if (!next) return prev;
            undoStack.current.push({ nodes: prev.nodes, connections: prev.connections });
            return { ...prev, nodes: next.nodes, connections: next.connections };
        });
        setDirty(true);
        h.soft();
    }, [h]);

    /** 顶栏菜单「新建画布」：建一张空白画布并跳过去（官方 createProject + 进入） */
    const createNewProject = useCallback(async () => {
        if (!token) {
            router.push("/settings");
            return;
        }
        try {
            const now = new Date().toISOString();
            const newId = `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
            await saveCanvasProject(serverUrl, token, {
                id: newId,
                title: "无限画布",
                createdAt: now,
                updatedAt: now,
                nodes: [],
                connections: [],
                chatSessions: [],
                activeChatId: null,
                agentConfig: {
                    textApiMode: "chat",
                    autoGenerateMedia: false,
                    imageQuality: "high",
                    imageSize: "1024x1024",
                    videoQuality: "720p",
                    videoSize: "16:9",
                },
                autoTitlePending: false,
                backgroundMode: "dots",
                showImageInfo: false,
                viewport: { x: 0, y: 0, k: 1 },
                sidePanel: { open: true, width: 280 },
                agentPanel: { open: false, width: 464 },
            } as never);
            h.success();
            router.replace(`/canvas/${newId}`);
        } catch (e) {
            Alert.alert("新建失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, router, serverUrl, token]);

    /** 顶栏 ≡ 菜单前三组（主页 / 我的画布 / 新建 / 删除），与官方 Dropdown 同序 */
    const MENU_ROWS_TOP = useMemo(
        () => [
            { key: "home", label: "主页", hint: "", icon: Home, danger: false, onPress: () => router.replace("/") },
            { key: "projects", label: "我的画布", hint: "", icon: Images, danger: false, onPress: () => router.replace("/") },
            { key: "new", label: "新建画布", hint: "", icon: Plus, danger: false, onPress: () => void createNewProject() },
            {
                key: "delete",
                label: "删除当前画布",
                hint: "",
                icon: Trash2,
                danger: true,
                onPress: () =>
                    Alert.alert("删除当前画布", "这会删除当前画布上的所有节点和连线。", [
                        { text: "取消", style: "cancel" },
                        {
                            text: "删除",
                            style: "destructive",
                            onPress: () => {
                                if (!token) return;
                                void deleteCanvasProjects(serverUrl, token, [id])
                                    .then(() => router.replace("/"))
                                    .catch((e) => Alert.alert("删除失败", e instanceof Error ? e.message : "未知错误"));
                            },
                        },
                    ]),
            },
        ],
        [createNewProject, id, router, serverUrl, token],
    );

    const save = useCallback(async () => {
        if (!project || !token || saving) return false;
        setSaving(true);
        try {
            const snapshot = project;
            // 把内联 base64 迁到服务器存储：一次保存后项目体积从 MB 级降到 KB 级，
            // 否则每次首页列表都要把这十几 MB 重新下下来（之前列表超时的根因）。
            const migratedNodes = await Promise.all(
                snapshot.nodes.map(async (node) => {
                    const meta = { ...(node.metadata ?? {}) } as Record<string, unknown>;
                    let changed = false;
                    // 优先进服务器存储；服务端没开对象存储时退而以压缩后的 JPEG 内联保存
                    const handleMedia = async (value: unknown): Promise<{ value: unknown; changed: boolean }> => {
                        if (typeof value !== "string" || !value.startsWith("data:")) return { value, changed: false };
                        const key = await uploadFileToServer(serverUrl, token, value, `node-${node.id}`);
                        if (key) return { value: key, changed: true };
                        const shrunk = await shrinkInlineImage(value);
                        return { value: shrunk, changed: shrunk !== value };
                    };
                    const contentResult = await handleMedia(meta.content);
                    if (contentResult.changed) {
                        if (typeof contentResult.value === "string" && contentResult.value.startsWith("server:")) {
                            meta.content = "";
                            meta.storageKey = contentResult.value;
                        } else {
                            meta.content = contentResult.value;
                        }
                        changed = true;
                    }
                    for (const field of ["references", "referenceImages"] as const) {
                        const list = meta[field];
                        if (!Array.isArray(list)) continue;
                        const next: unknown[] = [];
                        for (const item of list) {
                            const result = await handleMedia(item);
                            next.push(result.value);
                            if (result.changed) changed = true;
                        }
                        meta[field] = next;
                    }
                    return changed ? { ...node, metadata: meta } : node;
                }),
            );
            const payload = {
                ...snapshot,
                nodes: migratedNodes,
                viewport: { x: vpRef.current.tx, y: vpRef.current.ty, k: vpRef.current.k },
                updatedAt: new Date().toISOString(),
            };
            await saveCanvasProject(serverUrl, token, payload);
            if (projectRef.current === snapshot) {
                setProject(payload);
                setDirty(false);
            }
            return true;
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
            return false;
        } finally {
            setSaving(false);
        }
    }, [project, saving, serverUrl, token]);

    useEffect(() => {
        if (!dirty) return;
        const t = setTimeout(() => void save(), 2500);
        return () => clearTimeout(t);
    }, [dirty, save]);

    const nodes = project?.nodes ?? [];
    const connections = project?.connections ?? [];
    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    /** 拖动时给所有节点用的一份位置表；节点数组不变就不重新算 */
    const allPositionsForDrag = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n.position])), [nodes]);
    const nodesRef = useRef(nodes);
    useEffect(() => {
        nodesRef.current = nodes;
    }, [nodes]);

    /** 输入时为了避开键盘临时上移画布的累计位移；键盘收起/面板关闭时原样还回去 */
    const keyboardShiftRef = useRef(0);
    const keyboardVisibleRef = useRef(false);
    const promptShiftedRef = useRef(false);
    const [keyboardVisible, setKeyboardVisible] = useState(false);
    const restorePromptViewport = useCallback(() => {
        promptShiftedRef.current = false;
        const shift = keyboardShiftRef.current;
        if (!shift) return;
        keyboardShiftRef.current = 0;
        // 连线开始等同步场景需要马上读到复原后的坐标，先同步更新当前 viewport 的 ref
        vpRef.current = { ...vpRef.current, ty: vpRef.current.ty + shift };
        setVp((prev) => ({ ...prev, ty: prev.ty + shift }));
    }, []);

    useEffect(() => {
        promptPanelNodeIdRef.current = panelNodeId;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 切换节点时恢复面板展开状态
        setComposerCollapsed(false);
        if (panelNodeId === null) {
            panelHeightRef.current = 0;
            restorePromptViewport();
        }
    }, [panelNodeId, restorePromptViewport]);

    useEffect(() => {
        const didShow = Keyboard.addListener("keyboardDidShow", () => {
            keyboardVisibleRef.current = true;
        });
        const willShow = Keyboard.addListener("keyboardWillShow", () => {
            keyboardVisibleRef.current = true;
            setKeyboardVisible(true);
        });
        const willHide = Keyboard.addListener("keyboardWillHide", () => {
            keyboardVisibleRef.current = false;
            setKeyboardVisible(false);
        });
        const didHide = Keyboard.addListener("keyboardDidHide", () => {
            keyboardVisibleRef.current = false;
            restorePromptViewport();
        });
        return () => {
            didShow.remove();
            willShow.remove();
            willHide.remove();
            didHide.remove();
        };
    }, [restorePromptViewport]);

    const handlePromptFocus = useCallback(() => {
        const nodeId = promptPanelNodeIdRef.current;
        if (!nodeId) return;
        promptFocusedNodeIdRef.current = nodeId;
        promptShiftedRef.current = false;
    }, []);

    const handlePromptBlur = useCallback(() => {
        promptFocusedNodeIdRef.current = null;
        if (promptFocusTimerRef.current) {
            clearTimeout(promptFocusTimerRef.current);
            promptFocusTimerRef.current = null;
        }
    }, []);
    /**
     * 连线态下的候选目标：右「＋」发起的是出边，候选节点左「＋」高亮；
     * 左「＋」发起的是入边，候选节点右「＋」高亮。与 LibTV 的 from→to 方向一致。
     */
    const linkCandidates = useMemo(() => {
        const left = new Set<string>();
        const right = new Set<string>();
        if (!linkAnchor) return { left, right };
        const anchor = nodes.find((n) => n.id === linkAnchor.id);
        if (!anchor) return { left, right };
        for (const node of nodes) {
            if (node.id === anchor.id) continue;
            if (linkAnchor.side === "right") {
                if (canConnectNodes(anchor, node)) left.add(node.id);
            } else if (canConnectNodes(node, anchor)) {
                right.add(node.id);
            }
        }
        return { left, right };
    }, [linkAnchor, nodes]);
    const credits = user?.credits ?? 0;
    const nodeImageModels = useMemo(() => {
        const list = pickImageModels(catalog);
        return Array.from(new Set([prefImageModel, imageModel, ...list].filter(Boolean)));
    }, [catalog, imageModel, prefImageModel]);
    const nodeTextModels = useMemo(() => {
        const list = pickTextModels(catalog);
        return Array.from(new Set([prefTextModel, textModel, ...list].filter(Boolean)));
    }, [catalog, prefTextModel, textModel]);
    const nodeAudioModels = useMemo(() => Array.from(new Set(pickAudioModels(catalog).filter(Boolean))), [catalog]);
    /** PromptSheet 的模型清单随生成模式切换，与官方 buildGenerationConfig 按 mode 取模型一致 */
    const genModels = useMemo(() => {
        const fallback = genMode === "video" ? prefVideoModel || "veo3" : genMode === "text" ? prefTextModel || "gpt-4o-mini" : genMode === "audio" ? "tts-1" : imageModel;
        const list =
            genMode === "video"
                ? videoOptions.map((option) => option.value)
                : genMode === "audio"
                  ? pickAudioModels(catalog)
                  : genMode === "text"
                    ? pickTextModels(catalog)
                    : pickImageModels(catalog);
        return list.length ? list : [fallback];
    }, [catalog, genMode, imageModel, prefTextModel, prefVideoModel, videoOptions]);

    const switchGenMode = useCallback(
        (mode: GenKind) => {
            setGenMode(mode);
            const list =
                mode === "video"
                    ? videoOptions.map((option) => option.value)
                    : mode === "audio"
                      ? pickAudioModels(catalog)
                      : mode === "text"
                        ? pickTextModels(catalog)
                        : pickImageModels(catalog);
            if (mode === "video") {
                const preferred = initialVideoOption(videoOptions, videoProviders, prefVideoModel);
                setGenModel(preferred?.value ?? "");
                return;
            }
            const fallback = mode === "text" ? prefTextModel : mode === "audio" ? "" : imageModel;
            setGenModel(list[0] ?? fallback ?? imageModel);
        },
        [catalog, imageModel, prefTextModel, prefVideoModel, videoOptions, videoProviders],
    );

    /** 节点输入框的模型：按节点类型走各自通道，和网页端 CanvasNodePromptPanel 的 mode 一致 */
    const nodeModelFor = useCallback(
        (node: CanvasNodeData): NodeModelInfo => {
            const kind = KIND_OF_NODE[node.type] ?? "image";
            const raw = typeof node.metadata?.model === "string" ? node.metadata.model : "";
            const metaModel = raw === "drama" ? "" : raw;
            if (kind === "video") {
                const matched = videoOptions.find((option) => option.value === metaModel || option.model === metaModel);
                const option = matched ?? initialVideoOption(videoOptions, videoProviders, prefVideoModel);
                return { kind, model: option?.value ?? "", label: option?.label ?? "" };
            }
            if (kind === "text") {
                const model = metaModel || prefTextModel || textModel || nodeTextModels[0] || "gpt-4o-mini";
                return { kind, model, label: model };
            }
            if (kind === "audio") {
                const model = metaModel || nodeAudioModels[0] || "tts-1";
                return { kind, model, label: model };
            }
            const model = metaModel || prefImageModel || imageModel || nodeImageModels[0] || "";
            return { kind, model, label: model };
        },
        [
            imageModel,
            nodeAudioModels,
            nodeImageModels,
            nodeTextModels,
            prefImageModel,
            prefTextModel,
            prefVideoModel,
            textModel,
            videoOptions,
            videoProviders,
        ],
    );

    /* ---------- 画布背景手势：选择模式单指框选，平移模式单指平移，双指始终缩放 ---------- */
    const boxingRef = useRef(false);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(
        () => () => {
            if (longPressTimer.current) clearTimeout(longPressTimer.current);
        },
        [],
    );

    /**
     * LibTV 的 pinch 以「两指刚按下」时的 viewport / focal / 距离为 segment 起点，
     * 之后用 RNGH event.scale（等价于距离比）算；不能在第一次 move 才取起点，否则会漏掉第一帧缩放。
     */
    const beginPinch = useCallback((evt: GestureResponderEvent, gestureDx: number, gestureDy: number) => {
        const touches = evt.nativeEvent.touches;
        if (!touches || touches.length < 2) return;
        if (longPressTimer.current) {
            clearTimeout(longPressTimer.current);
            longPressTimer.current = null;
        }
        temporaryPanRef.current = false;
        boxingRef.current = false;
        setTemporaryPan(false);
        setBoxArmed(false);
        setBox(null);
        const midPageX = (touches[0].pageX + touches[1].pageX) / 2;
        const midPageY = (touches[0].pageY + touches[1].pageY) / 2;
        const dx = touches[0].pageX - touches[1].pageX;
        const dy = touches[0].pageY - touches[1].pageY;
        const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
        stage.current.pinch = dist;
        stage.current.wasPinch = true;
        stage.current.pinchStart = {
            dist,
            focalX: midPageX - stageOrigin.current.x,
            focalY: midPageY - stageOrigin.current.y,
            tx: vpRef.current.tx,
            ty: vpRef.current.ty,
            k: vpRef.current.k,
        };
        stage.current.gestureDx = gestureDx;
        stage.current.gestureDy = gestureDy;
        lastPan.current = { dx: gestureDx, dy: gestureDy };
    }, []);

    /** 空白处单击：取消选中；330ms 内同位置双击：弹出「添加节点」菜单（网页端 onCanvasDoubleClick） */
    const handleBlankTap = useCallback(
        (tapX: number, tapY: number) => {
            const tapNow = Date.now();
            const lastTap = lastBlankTapRef.current;
            const isDoubleTap =
                !moveMode && tapNow - lastTap.t < 420 && Math.abs(tapX - lastTap.x) < 40 && Math.abs(tapY - lastTap.y) < 40;
            if (isDoubleTap) {
                lastBlankTapRef.current = { t: 0, x: 0, y: 0 };
                const v = vpRef.current;
                setNodeCreateMenu({
                    screenX: tapX,
                    screenY: tapY,
                    worldX: (tapX - v.tx) / v.k,
                    worldY: (tapY - v.ty) / v.k,
                });
                setCtxMenu(null);
            } else {
                lastBlankTapRef.current = { t: tapNow, x: tapX, y: tapY };
                setSelectedIds([]);
                setPanelNodeId(null);
                setBoardPop(null);
                setLinkAnchor(null);
            }
        },
        [moveMode],
    );

    const stagePan = useMemo(
        () =>
            // eslint-disable-next-line react-hooks/refs -- 手势响应器只在触摸事件里读 ref，编译器无法静态确认
            PanResponder.create({
                // 移动(抓手)工具用捕获阶段接管，节点也拖不动，只能平移画布；双指手势在两种模式下都优先
                onStartShouldSetPanResponderCapture: (evt) => {
                    if ((evt.nativeEvent.touches?.length ?? 0) >= 2) return true;
                    if (!moveMode) return false;
                    const x = evt.nativeEvent.locationX;
                    const y = evt.nativeEvent.locationY;
                    const size = stageSizeRef.current;
                    // 左上：侧栏开关
                    if (x < 60 && y < 60) return false;
                    // 左下：缩放坞
                    if (x < 250 && y > size.h - 76) return false;
                    // 右下：小地图（156×108，留出边距）
                    if (miniMapRef.current && x > size.w - 190 && y > size.h - 170) return false;
                    return true;
                },
                onMoveShouldSetPanResponderCapture: (evt) => moveMode || (evt.nativeEvent.touches?.length ?? 0) >= 2,
                onStartShouldSetPanResponder: () => true,
                onMoveShouldSetPanResponder: () => true,
                onPanResponderGrant: (evt, g) => {
                    lastPan.current = { dx: 0, dy: 0 };
                    stage.current.pinch = 0;
                    stage.current.pinchStart = null;
                    stage.current.wasPinch = false;
                    stage.current.gestureDx = 0;
                    stage.current.gestureDy = 0;
                    stage.current.box = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
                    setPanelNodeId(null);
                    stage.current.selAtBoxStart = selectedIdsAtBoxStart.current;
                    boxingRef.current = !moveMode;
                    setBox(null);
                    temporaryPanRef.current = false;
                    setTemporaryPan(false);
                    if (longPressTimer.current) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    // 网页端按住 Space 可临时反转工具；手机端用长按空白再拖动做同样的临时抓手
                    if (!moveMode && (evt.nativeEvent.touches?.length ?? 1) < 2) {
                        longPressTimer.current = setTimeout(() => {
                            longPressTimer.current = null;
                            if (stage.current.pinch !== 0) return;
                            temporaryPanRef.current = true;
                            boxingRef.current = false;
                            setBox(null);
                            setTemporaryPan(true);
                            lastPan.current = { dx: stage.current.gestureDx, dy: stage.current.gestureDy };
                        }, 320);
                    }
                    if ((evt.nativeEvent.touches?.length ?? 0) >= 2) beginPinch(evt, g.dx, g.dy);
                    stageRef.current?.measureInWindow((x, y) => {
                        stageOrigin.current = { x, y };
                    });
                },
                onPanResponderStart: (evt, g) => {
                    if ((evt.nativeEvent.touches?.length ?? 0) >= 2) beginPinch(evt, g.dx, g.dy);
                },
                onPanResponderTerminationRequest: () => false,
                onPanResponderMove: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    stage.current.gestureDx = g.dx;
                    stage.current.gestureDy = g.dy;
                    // 双指缩放后抬起一根手指：重置平移基准，避免画布跳一下
                    if (touches.length < 2 && stage.current.pinch !== 0) {
                        stage.current.pinch = 0;
                        stage.current.pinchStart = null;
                        lastPan.current = { dx: g.dx, dy: g.dy };
                    }
                    if (touches.length >= 2) {
                        if (longPressTimer.current) {
                            clearTimeout(longPressTimer.current);
                            longPressTimer.current = null;
                        }
                        temporaryPanRef.current = false;
                        boxingRef.current = false;
                        setTemporaryPan(false);
                        setBox(null);
                        const midPageX = (touches[0].pageX + touches[1].pageX) / 2;
                        const midPageY = (touches[0].pageY + touches[1].pageY) / 2;
                        const focalX = midPageX - stageOrigin.current.x;
                        const focalY = midPageY - stageOrigin.current.y;
                        const dx = touches[0].pageX - touches[1].pageX;
                        const dy = touches[0].pageY - touches[1].pageY;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (stage.current.pinch === 0 || !stage.current.pinchStart) {
                            beginPinch(evt, g.dx, g.dy);
                            return;
                        }
                        const start = stage.current.pinchStart;
                        const nextK = clamp(start.k * (dist / start.dist), MIN_ZOOM, MAX_ZOOM);
                        // LibTV applyPinch：用起始 focal 下对应的世界点，固定到当前两指中点，双指拖动同时平移
                        const worldX = (start.focalX - start.tx) / start.k;
                        const worldY = (start.focalY - start.ty) / start.k;
                        setVp({
                            k: nextK,
                            tx: focalX - worldX * nextK,
                            ty: focalY - worldY * nextK,
                        });
                        stage.current.pinch = Math.max(dist, 1);
                        return;
                    }
                    if (longPressTimer.current && Math.abs(g.dx) + Math.abs(g.dy) > 6) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    if (moveMode || temporaryPanRef.current) boxingRef.current = false;
                    if (boxingRef.current && stage.current.box) {
                        setBox({
                            x1: stage.current.box.x,
                            y1: stage.current.box.y,
                            x2: stage.current.box.x + g.dx,
                            y2: stage.current.box.y + g.dy,
                        });
                        return;
                    }
                    const ddx = g.dx - lastPan.current.dx;
                    const ddy = g.dy - lastPan.current.dy;
                    lastPan.current = { dx: g.dx, dy: g.dy };
                    setVp((prev) => ({ ...prev, tx: prev.tx + ddx, ty: prev.ty + ddy }));
                },
                onPanResponderEnd: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    if ((touches?.length ?? 0) >= 2) {
                        beginPinch(evt, g.dx, g.dy);
                        return;
                    }
                    if (stage.current.pinch !== 0 || stage.current.pinchStart) {
                        stage.current.pinch = 0;
                        stage.current.pinchStart = null;
                        lastPan.current = { dx: g.dx, dy: g.dy };
                    }
                },
                onPanResponderRelease: (_, g) => {
                    if (longPressTimer.current) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    const moved = Math.abs(g.dx) + Math.abs(g.dy);
                    if (boxingRef.current && stage.current.box && moved > 10) {
                        const v = vpRef.current;
                        const x1 = (Math.min(stage.current.box.x, stage.current.box.x + g.dx) - v.tx) / v.k;
                        const y1 = (Math.min(stage.current.box.y, stage.current.box.y + g.dy) - v.ty) / v.k;
                        const x2 = (Math.max(stage.current.box.x, stage.current.box.x + g.dx) - v.tx) / v.k;
                        const y2 = (Math.max(stage.current.box.y, stage.current.box.y + g.dy) - v.ty) / v.k;
                        const hit = nodesRef.current
                            .filter(
                                (n) =>
                                    n.position.x < x2 &&
                                    n.position.x + n.width > x1 &&
                                    n.position.y < y2 &&
                                    n.position.y + n.height > y1,
                            )
                            .map((n) => n.id);
                        // 已有选中时框选做并集（网页端按住 Shift 框选的等价行为）
                        setSelectedIds(stage.current.selAtBoxStart.length ? Array.from(new Set([...stage.current.selAtBoxStart, ...hit])) : hit);
                        setPanelNodeId(null);
                        h.select();
                    } else if (moved < 6 && !stage.current.wasPinch) {
                        handleBlankTap(stage.current.box?.x ?? 0, stage.current.box?.y ?? 0);
                    }
                    boxingRef.current = false;
                    temporaryPanRef.current = false;
                    setTemporaryPan(false);
                    setBoxArmed(false);
                    setBox(null);
                    stage.current.pinch = 0;
                    stage.current.pinchStart = null;
                    stage.current.wasPinch = false;
                    stage.current.box = null;
                },
                onPanResponderTerminate: () => {
                    if (longPressTimer.current) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    boxingRef.current = false;
                    temporaryPanRef.current = false;
                    setTemporaryPan(false);
                    setBox(null);
                    stage.current.pinch = 0;
                    stage.current.pinchStart = null;
                    stage.current.wasPinch = false;
                },
            }),
        [beginPinch, h, handleBlankTap, moveMode],
    );

    /* ---------- 节点操作 ---------- */
    const startDrag = useCallback(
        (nodeId: string) => {
            snapLatch.current = { x: null, y: null };
            // 分组节点拖动时带上组内成员，与官方 group 节点语义一致
            const target = nodesRef.current.find((n) => n.id === nodeId);
            const childIds = Array.isArray(target?.metadata?.childIds) ? (target?.metadata?.childIds as string[]) : [];
            setSelectedIds((prev) => {
                if (prev.includes(nodeId)) return prev;
                return childIds.length ? [nodeId, ...childIds] : [nodeId];
            });
        },
        [],
    );

    /** 批次展开：把节点 references 里的其余图片摊成独立节点（官方 batch root 展开的等价操作） */
    const expandBatch = useCallback(
        (nodeId: string) => {
            const source = nodes.find((n) => n.id === nodeId);
            const meta = source?.metadata;
            const sourceRefs = Array.isArray(meta?.references) ? (meta?.references as string[]) : [];
            const batch = Array.isArray(meta?.batchRefs) ? (meta?.batchRefs as string[]) : [];
            const usingBatchRefs = batch.length > 1;
            const refs = usingBatchRefs ? batch : sourceRefs;
            if (!source || refs.length < 2) {
                Alert.alert("没有可展开的批次", "这个节点只有一张图。");
                return;
            }
            patch((prev) => {
                const base = source.position;
                const extra = refs.slice(1).map((uri, i) => ({
                    id: uid("image"),
                    type: CanvasNodeType.Image,
                    title: `${source.title} ${i + 2}`,
                    position: { x: base.x + (i + 1) * (source.width + 18), y: base.y },
                    width: source.width,
                    height: source.height,
                    metadata: {
                        ...source.metadata,
                        references: [uri],
                        content: uri,
                        status: "success" as const,
                        batchRefs: undefined,
                    },
                }));
                return {
                    ...prev,
                    nodes: [
                        ...prev.nodes.map((n) =>
                            n.id === nodeId
                                ? {
                                      ...n,
                                      metadata: {
                                          ...n.metadata,
                                          content: refs[0],
                                          ...(usingBatchRefs ? { batchRefs: [refs[0]] } : { references: [refs[0]] }),
                                      },
                                  }
                                : n,
                        ),
                        ...extra,
                    ],
                };
            });
            setSelectedIds([nodeId]);
            h.success();
        },
        [h, nodes, patch],
    );
    /** 把当前选中节点合成一个分组节点（官方 CanvasNodeType.Group + metadata.childIds） */
    const groupSelection = useCallback(() => {
        const picked = nodes.filter((n) => selectedIds.includes(n.id) && n.type !== CanvasNodeType.Group);
        if (picked.length < 2) {
            Alert.alert("至少选两个节点", "先多选，再分组。");
            return;
        }
        const minX = Math.min(...picked.map((n) => n.position.x));
        const minY = Math.min(...picked.map((n) => n.position.y));
        const maxX = Math.max(...picked.map((n) => n.position.x + n.width));
        const maxY = Math.max(...picked.map((n) => n.position.y + n.height));
        const id = uid("group");
        patch((p) => ({
            ...p,
            nodes: [
                ...p.nodes,
                {
                    id,
                    type: CanvasNodeType.Group,
                    title: `分组 ${p.nodes.filter((n) => n.type === CanvasNodeType.Group).length + 1}`,
                    position: { x: minX, y: minY },
                    width: maxX - minX,
                    height: maxY - minY,
                    metadata: { status: "success", childIds: picked.map((n) => n.id) },
                },
            ],
        }));
        setSelectedIds([id]);
        h.success();
    }, [h, nodes, patch, selectedIds]);

    const moveSelection = useCallback(
        (anchorId: string, dx: number, dy: number, positions: Record<string, { x: number; y: number }>) => {
            const target = nodesRef.current.find((n) => n.id === anchorId);
            const anchorPos = positions[anchorId];
            if (!target || !anchorPos) return;
            // 其它被拖动的节点也一起移动，吸附时只对齐没被拖的那些
            const stationary = nodesRef.current.filter((n) => !positions[n.id]);
            const raw = { x: anchorPos.x + dx, y: anchorPos.y + dy };
            const snapped = snapPosition(
                { ...target, position: raw },
                raw,
                stationary,
                vpRef.current.k,
                snapLatch.current,
            );
            const offX = snapped.x - raw.x;
            const offY = snapped.y - raw.y;
            if (guidesRef.current.x !== snapped.guideX || guidesRef.current.y !== snapped.guideY) {
                guidesRef.current = { x: snapped.guideX, y: snapped.guideY };
                setGuides(guidesRef.current);
            }
            setProject((prev) => {
                if (!prev) return prev;
                return {
                    ...prev,
                    nodes: prev.nodes.map((n) => {
                        const start = positions[n.id];
                        if (!start) return n;
                        return { ...n, position: { x: start.x + dx + offX, y: start.y + dy + offY } };
                    }),
                };
            });
            setDirty(true);
        },
        [],
    );

    const endMove = useCallback(() => {
        snapLatch.current = { x: null, y: null };
        guidesRef.current = { x: null, y: null };
        setGuides({ x: null, y: null });
        setProject((prev) => {
            if (prev) pushHistory(prev);
            return prev;
        });
        setDirty(true);
    }, [pushHistory]);

    const resizeNode = useCallback(
        (nodeId: string, width: number, height: number, position?: { x: number; y: number }) => {
            setProject((prev) =>
                prev
                    ? {
                          ...prev,
                          nodes: prev.nodes.map((n) => {
                              if (n.id !== nodeId) return n;
                              return {
                                  ...n,
                                  width: Math.max(MIN_SIZE, width),
                                  height: Math.max(MIN_SIZE, height),
                                  position: position ? { x: position.x, y: position.y } : n.position,
                              };
                          }),
                      }
                    : prev,
            );
            setDirty(true);
        },
        [],
    );
    const deleteSelected = useCallback(() => {
        if (!selectedIds.length) return;
        const ids = new Set(selectedIds);
        patch((p) => ({
            ...p,
            nodes: p.nodes.filter((n) => !ids.has(n.id)),
            connections: p.connections.filter((cc) => !ids.has(cc.fromNodeId) && !ids.has(cc.toNodeId)),
        }));
        setSelectedIds([]);
        h.warn();
    }, [h, patch, selectedIds]);

    const copySelection = useCallback(() => {
        if (!project || !selectedIds.length) return;
        const ids = new Set(selectedIds);
        clipboard.current = {
            nodes: project.nodes.filter((n) => ids.has(n.id)),
            connections: project.connections.filter((cc) => ids.has(cc.fromNodeId) && ids.has(cc.toNodeId)),
        };
        setClipCount(clipboard.current.nodes.length);
        h.success();
        Alert.alert("已复制", `${selectedIds.length} 个节点，去「更多」里点粘贴。`);
    }, [h, project, selectedIds]);

    const paste = useCallback(() => {
        const buf = clipboard.current;
        if (!buf || !buf.nodes.length) {
            Alert.alert("剪贴板是空的", "先选中节点点复制。");
            return;
        }
        const map = new Map<string, string>();
        const cloned = buf.nodes.map((n) => {
            const newId = uid(n.type);
            map.set(n.id, newId);
            return { ...n, id: newId, position: { x: n.position.x + 28, y: n.position.y + 28 } };
        });
        const clonedConnections = buf.connections.map((cc) => ({
            id: uid("edge"),
            fromNodeId: map.get(cc.fromNodeId) ?? "",
            toNodeId: map.get(cc.toNodeId) ?? "",
        }));
        patch((p) => ({ ...p, nodes: [...p.nodes, ...cloned], connections: [...p.connections, ...clonedConnections] }));
        setSelectedIds(cloned.map((n) => n.id));
        h.success();
    }, [h, patch]);

    const selectAll = useCallback(() => {
        setSelectedIds(nodes.map((n) => n.id));
        h.select();
    }, [h, nodes]);

    const centerOn = useCallback((pos: { x: number; y: number }, size = { w: 150, h: 168 }) => {
        setVp((prev) => ({
            ...prev,
            tx: -(pos.x + size.w / 2) * prev.k + (stageSize.w || 320) / 2,
            ty: -(pos.y + size.h / 2) * prev.k + (stageSize.h || 480) / 2,
        }));
    }, [stageSize.h, stageSize.w]);

    const addNode = useCallback(
        (type: CanvasNodeType) => {
            const spot = nextSpot(project?.nodes ?? []);
            const isText = type === CanvasNodeType.Text;
            const imageAspect = type === CanvasNodeType.Image ? aspectFromSetting(boardSize) : null;
            const imageSize = imageAspect ? mediaNodeSizeForAspect(imageAspect) : null;
            const width = type === CanvasNodeType.Director ? 220 : isText ? 200 : (imageSize?.width ?? 150);
            const height = type === CanvasNodeType.Director ? 220 : isText ? 96 : (imageSize?.height ?? 168);
            patch((p) => ({
                ...p,
                nodes: [
                    ...p.nodes,
                    {
                        id: uid(type),
                        type,
                        title: `${NODE_LABEL[type]} ${p.nodes.length + 1}`,
                        position: spot,
                        width,
                        height,
                        metadata: isText ? { content: "", status: "idle" } : { status: "idle" },
                    },
                ],
            }));
            const box = type === CanvasNodeType.Director ? { w: 220, h: 220 } : { w: isText ? 200 : width, h: isText ? 96 : height };
            centerOn(spot, box);
            h.tap();
        },
        [boardSize, h, patch, project?.nodes],
    );

    /** 双击空白处「添加节点」菜单：在点击的世界坐标处直接生成节点 */
    const addNodeAt = useCallback(
        (type: CanvasNodeType, world: { x: number; y: number }) => {
            const isText = type === CanvasNodeType.Text;
            const imageAspect = type === CanvasNodeType.Image ? aspectFromSetting(boardSize) : null;
            const imageSize = imageAspect ? mediaNodeSizeForAspect(imageAspect) : null;
            const width =
                type === CanvasNodeType.Director
                    ? 220
                    : isText
                      ? 200
                      : type === CanvasNodeType.Video || type === CanvasNodeType.Audio
                        ? 220
                        : (imageSize?.width ?? 150);
            const height =
                type === CanvasNodeType.Director
                    ? 220
                    : isText
                      ? 96
                      : type === CanvasNodeType.Video
                        ? 124
                        : type === CanvasNodeType.Audio
                          ? 84
                          : (imageSize?.height ?? 168);
            const id = uid(type);
            const position = { x: Math.round(world.x - width / 2), y: Math.round(world.y - height / 2) };
            patch((p) => ({
                ...p,
                nodes: [
                    ...p.nodes,
                    {
                        id,
                        type,
                        title: `${NODE_LABEL[type]} ${p.nodes.length + 1}`,
                        position,
                        width,
                        height,
                        metadata: isText
                            ? { content: "", status: "idle", fontSize: 14 }
                            : type === CanvasNodeType.Config
                              ? { status: "idle", generationMode: "image" }
                              : { status: "idle" },
                    },
                ],
            }));
            setSelectedIds([id]);
            setBoardPop(null);
            setNodeCreateMenu(null);
            if (
                type === CanvasNodeType.Image ||
                type === CanvasNodeType.Video ||
                type === CanvasNodeType.Audio ||
                type === CanvasNodeType.Panorama
            ) {
                setPanelNodeId(id);
            }
            h.tap();
        },
        [boardSize, h, patch],
    );

    const uploadAsset = useCallback(
        /**
         * targetNodeId 有值时，选中的图只追加成该节点的参考图，不新建节点；
         * 参考内容面板的「+」走这条，对应网页端 reference bar 的上传行为。
         */
        async (kind: "image" | "video" | "audio" = "image", targetNodeId?: string, at?: { x: number; y: number }) => {
            try {
                if (kind === "image") {
                    const uri = await pickImageDataUrl();
                    if (!uri) return;
                    if (targetNodeId) {
                        patch((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => {
                                if (n.id !== targetNodeId) return n;
                                const list = Array.isArray(n.metadata?.references)
                                    ? (n.metadata?.references as string[])
                                    : [];
                                return { ...n, metadata: { ...n.metadata, references: [...list, uri] } };
                            }),
                        }));
                        setRefPickFor(null);
                        h.success();
                        return;
                    }
                    const spot = at ? { x: Math.round(at.x - 75), y: Math.round(at.y - 84) } : nextSpot(project?.nodes ?? []);
                    patch((prev) => ({
                        ...prev,
                        nodes: [
                            ...prev.nodes,
                            {
                                id: uid("image"),
                                type: CanvasNodeType.Image,
                                title: "上传素材",
                                position: spot,
                                width: 150,
                                height: 168,
                                metadata: { status: "success", references: [uri], content: uri, source: "upload" },
                            },
                        ],
                    }));
                    h.success();
                    return;
                }
                // 视频 / 音频走系统文件选择器，与官方上传节点同一条路径
                const picked = await DocumentPicker.getDocumentAsync({
                    type: kind === "video" ? "video/*" : "audio/*",
                    copyToCacheDirectory: true,
                });
                if (picked.canceled) return;
                const file = picked.assets?.[0];
                if (!file?.uri) return;
                const size = kind === "video" ? { w: 220, h: 124 } : { w: 220, h: 84 };
                const spot = at ? { x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2) } : nextSpot(project?.nodes ?? []);
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        {
                            id: uid(kind),
                            type: kind === "video" ? CanvasNodeType.Video : CanvasNodeType.Audio,
                            title: file.name || (kind === "video" ? "上传视频" : "上传音频"),
                            position: spot,
                            width: size.w,
                            height: size.h,
                            metadata: {
                                status: "success",
                                content: file.uri,
                                mimeType: file.mimeType ?? (kind === "video" ? "video/mp4" : "audio/mpeg"),
                                bytes: file.size ?? undefined,
                                source: "upload",
                            },
                        },
                    ],
                }));
                h.success();
            } catch (e) {
                Alert.alert("上传失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, patch, project],
    );

    const onPickNodeType = useCallback(
        (kind: "video" | "image" | "audio" | "text" | "panorama" | "compose" | "upload" | "upload-video" | "upload-audio") => {
            if (kind === "compose") {
                h.warn();
                Alert.alert("视频合成", "先放两个视频节点并连起来，再对这个节点执行合成。");
                return;
            }
            if (kind === "upload" || kind === "upload-video" || kind === "upload-audio") {
                void uploadAsset(kind === "upload-video" ? "video" : kind === "upload-audio" ? "audio" : "image");
                return;
            }
            addNode(
                kind === "video"
                    ? CanvasNodeType.Video
                    : kind === "image"
                      ? CanvasNodeType.Image
                      : kind === "audio"
                        ? CanvasNodeType.Audio
                        : kind === "panorama"
                          ? CanvasNodeType.Panorama
                          : CanvasNodeType.Text,
            );
        },
        [addNode, h, uploadAsset],
    );

    const centerOf = useCallback(
        (nodeId: string) => {
            const n = nodes.find((x) => x.id === nodeId);
            return n ? { x: n.position.x + n.width / 2, y: n.position.y + n.height / 2 } : null;
        },
        [nodes],
    );

    /** 连线锚点：源取右边缘中点，目标取左边缘中点（与官方 handle 位置一致，多条入边汇聚） */
    const edgeAnchor = useCallback(
        (nodeId: string, side: "left" | "right") => {
            const n = nodes.find((x) => x.id === nodeId);
            if (!n) return null;
            return {
                x: side === "right" ? n.position.x + n.width : n.position.x,
                y: n.position.y + n.height / 2,
            };
        },
        [nodes],
    );

    const blurPromptForLinking = useCallback(() => {
        setPanelNodeId(null);
        setMentionOpen(false);
        setMentionQuery("");
        setBoardPop(null);
        restorePromptViewport();
        promptEditorRef.current?.blur();
        Keyboard.dismiss();
    }, [restorePromptViewport]);

    const linkDragState = useRef<{
        anchor: { id: string; side: "left" | "right" };
        pageX: number;
        pageY: number;
        startX: number;
        startY: number;
    } | null>(null);
    const [linkDrag, setLinkDrag] = useState<{ fromId: string; x: number; y: number; x1: number; y1: number } | null>(null);

    const startLink = useCallback(
        (nodeId: string, side: "left" | "right") => {
            const list = projectRef.current?.nodes ?? nodesRef.current;
            const node = list.find((n) => n.id === nodeId);
            if (!node) return;
            const allowed = side === "right" ? canStartConnectionFrom(node) : canReceiveConnection(node);
            if (!allowed) return;
            blurPromptForLinking();
            setLinkAnchor((prev) => (prev && prev.id === nodeId && prev.side === side ? null : { id: nodeId, side }));
        },
        [blurPromptForLinking],
    );

    const finishLink = useCallback(
        (nodeId: string) => {
            const anchor = linkAnchor;
            if (!anchor) return;
            if (anchor.id === nodeId) {
                linkDragState.current = null;
                setLinkDrag(null);
                setLinkAnchor(null);
                return;
            }
            const { fromId, toId } = linkEndpoints(anchor, nodeId);
            const list = projectRef.current?.nodes ?? nodesRef.current;
            const rejection = linkRejection(list, projectRef.current?.connections ?? [], fromId, toId);
            if (rejection) {
                Alert.alert("连线被拦截", rejection);
                return;
            }
            patch((p) => ({
                ...p,
                connections: [...p.connections, { id: uid("edge"), fromNodeId: fromId, toNodeId: toId }],
            }));
            linkDragState.current = null;
            setLinkDrag(null);
            setLinkAnchor(null);
        },
        [linkAnchor, patch],
    );

    /* ---------- 拖拽连线：按住节点左/右「＋」拖到目标节点松手 ---------- */

    /**
     * 拖拽连线用「增量」：起点取手柄在画布上的屏幕位置，之后每帧只叠加手指相对
     * 按下点的位移。绝对换算（page 减 measureInWindow 原点）会被顶栏高度、安全区
     * 和测量时序误差带偏，表现就是线头跑到手指前面。
     */
    const startLinkDrag = useCallback(
        (nodeId: string, pageX: number, pageY: number, side: "left" | "right" = "right") => {
            const fromNode = nodesRef.current.find((x) => x.id === nodeId);
            if (!fromNode) return;
            const allowed = side === "right" ? canStartConnectionFrom(fromNode) : canReceiveConnection(fromNode);
            if (!allowed) return;
            const anchor = edgeAnchor(nodeId, side);
            if (!anchor) return;
            blurPromptForLinking();
            const vpNow = vpRef.current;
            const startX = anchor.x * vpNow.k + vpNow.tx;
            const startY = anchor.y * vpNow.k + vpNow.ty;
            linkDragState.current = { anchor: { id: nodeId, side }, pageX, pageY, startX, startY };
            setLinkAnchor({ id: nodeId, side });
            setLinkDrag({ fromId: nodeId, x: startX, y: startY, x1: startX, y1: startY });
        },
        [blurPromptForLinking, edgeAnchor],
    );

    const moveLinkDrag = useCallback((pageX: number, pageY: number) => {
        const st = linkDragState.current;
        if (!st) return;
        setLinkDrag({
            fromId: st.anchor.id,
            x: st.startX + (pageX - st.pageX),
            y: st.startY + (pageY - st.pageY),
            x1: st.startX,
            y1: st.startY,
        });
    }, []);

    /**
     * 松手命中：先取手指下最上层的非自身节点，再统一走 linkRejection 判定方向 / 类型 /
     * 重复边与环路，失败时给出明确提示。命中顺序取视觉上的最上层（nodes 逆序）。
     */
    const endLinkDrag = useCallback(
        (pageX: number, pageY: number) => {
            const st = linkDragState.current;
            linkDragState.current = null;
            setLinkDrag(null);
            setLinkAnchor(null);
            if (!st) return;
            const x = st.startX + (pageX - st.pageX);
            const y = st.startY + (pageY - st.pageY);
            const vpNow = vpRef.current;
            const pad = 28;
            const list = nodesRef.current;
            const anchorNode = list.find((n) => n.id === st.anchor.id);
            if (!anchorNode) return;
            const target = [...list].reverse().find((n) => {
                if (n.id === st.anchor.id) return false;
                const left = n.position.x * vpNow.k + vpNow.tx;
                const top = n.position.y * vpNow.k + vpNow.ty;
                const right = left + n.width * vpNow.k;
                const bottom = top + n.height * vpNow.k;
                return x >= left - pad && x <= right + pad && y >= top - pad && y <= bottom + pad;
            });
            if (!target) return;
            const { fromId, toId } = linkEndpoints(st.anchor, target.id);
            const rejection = linkRejection(list, projectRef.current?.connections ?? [], fromId, toId);
            if (rejection) {
                Alert.alert("连线被拦截", rejection);
                return;
            }
            patch((p) => ({
                ...p,
                connections: [...p.connections, { id: uid("edge"), fromNodeId: fromId, toNodeId: toId }],
            }));
        },
        [patch],
    );

    const removeConnection = useCallback(
        (edgeId: string) => {
            Alert.alert("删除连线", "确定删掉这条连线吗？", [
                { text: "取消", style: "cancel" },
                {
                    text: "删除",
                    style: "destructive",
                    onPress: () => patch((p) => ({ ...p, connections: p.connections.filter((cc) => cc.id !== edgeId) })),
                },
            ]);
        },
        [patch],
    );

    /** 上游连线顺序即引用顺序：入边源节点的图片作为生成参考 */
    const incomingRefs = useCallback(
        (nodeId: string) => {
            const proj = projectRef.current;
            if (!proj) return [] as string[];
            return proj.connections
                .filter((cc) => cc.toNodeId === nodeId)
                .map((cc) => proj.nodes.find((n) => n.id === cc.fromNodeId))
                .filter((n): n is CanvasNodeData => Boolean(n))
                .map((n) => imageUriOf(n, serverUrl))
                .filter((u): u is string => Boolean(u) && /^(https?:|file:)/.test(u as string));
        },
        [serverUrl],
    );

    const arrange = useCallback(() => {
        h.tap();
        const cols = Math.max(1, Math.round(Math.sqrt(project?.nodes.length ?? 0)));
        const arranged = (project?.nodes ?? []).map((n, i) => ({
            ...n,
            position: { x: 32 + (i % cols) * STEP_X, y: 56 + Math.floor(i / cols) * STEP_Y },
        }));
        patch((p) => ({
            ...p,
            nodes: p.nodes.map((n, i) => ({
                ...n,
                position: { x: 32 + (i % cols) * STEP_X, y: 56 + Math.floor(i / cols) * STEP_Y },
            })),
        }));
        const size = stageSizeRef.current;
        setVp(fitNodesViewport(arranged, size.w, size.h));
    }, [h, patch, project?.nodes]);

    const CAMERAS = ["ARRI Alexa 35", "RED Komodo 6K", "Sony VENICE 2", "Canon C500 II"];
    const LENSES = ["24mm 广角", "35mm 人文", "50mm 定焦", "85mm 长焦"];
    const APERTURES = ["1.4", "2.0", "2.8", "5.6"];
    const cameraHint = useCallback((meta: CanvasNodeData["metadata"]) => {
        const cam = meta?.cameraControl as { enabled?: boolean; camera?: string; lens?: string; focalLength?: number; aperture?: number } | undefined;
        if (!cam?.enabled) return "";
        return `${cam.camera ?? ""}${cam.lens ? ` + ${cam.lens}` : ""}${cam.focalLength ? ` · 焦距 ${cam.focalLength}mm` : ""}${cam.aperture ? ` · 光圈 f/${cam.aperture}` : ""}`;
    }, []);

    const setCameraControl = useCallback(
        (nodeId: string, patchCam: Record<string, unknown> | null) => {
            patch((prev) => ({
                ...prev,
                nodes: prev.nodes.map((n) =>
                    n.id === nodeId
                        ? {
                              ...n,
                              metadata: {
                                  ...n.metadata,
                                  cameraControl: patchCam
                                      ? { ...((n.metadata?.cameraControl as object) ?? { enabled: true }), ...patchCam }
                                      : undefined,
                              },
                          }
                        : n,
                ),
            }));
            h.select();
        },
        [h, patch],
    );
    /** A4：图片节点的查看原图 / 替换 / 裁剪 / 旋转 / 存素材 */
    const nodeImageOps = useCallback(
        async (nodeId: string, kind: "preview" | "replace" | "crop" | "rotate" | "crop169" | "asset") => {
            const node = nodes.find((n) => n.id === nodeId);
            if (!node) return;
            const current = imageUriOf(node, serverUrl);
            try {
                if (kind === "preview") {
                    const media = mediaUriOf(node, serverUrl);
                    if (media && (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio)) {
                        setPreviewMedia(media);
                        return;
                    }
                    if (!current) return Alert.alert("这个节点还没有图片", "先出一张图，或点「替换图片」。");
                    setPreviewUri(current);
                    return;
                }
                if (kind === "replace") {
                    const uri = await pickImageDataUrl();
                    if (!uri) return;
                    patch((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                            n.id === nodeId ? { ...n, metadata: { ...n.metadata, status: "success", references: [uri] } } : n,
                        ),
                    }));
                    h.success();
                    return;
                }
                if (kind === "asset") {
                    if (!current) return Alert.alert("这个节点还没有图片", "先出一张图。");
                    if (!token) return Alert.alert("先登录", "保存素材需要登录账号。");
                    await saveImageAsMyAsset(serverUrl, token, { title: node.title || "画布图片", url: current });
                    h.success();
                    Alert.alert("已保存", "进了「我的素材」，在素材页能查到。");
                    return;
                }
                if (!current) return Alert.alert("这个节点还没有图片", "先出一张图，或点「替换图片」。");
                const next =
                    kind === "crop"
                        ? await cropSquare(current)
                        : kind === "rotate"
                          ? await rotate90(current)
                          : await cropRatio(current, 16 / 9);
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) =>
                        n.id === nodeId ? { ...n, metadata: { ...n.metadata, status: "success", references: [next] } } : n,
                    ),
                }));
                h.success();
            } catch (err) {
                Alert.alert("操作失败", err instanceof Error ? err.message : "未知错误");
            }
        },
        [h, nodes, patch, serverUrl, token],
    );
    /** 生成配置节点：汇总上游文本与参考图，按节点配置批量出图，结果挂到父节点下 */
    const runConfigBatch = useCallback(
        async (cfg: CanvasNodeData) => {
            if (!fitKey) {
                h.warn();
                Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
                return;
            }
            const meta = cfg.metadata ?? {};
            const upstreamIds = connections.filter((cc) => cc.toNodeId === cfg.id).map((cc) => cc.fromNodeId);
            const upstream = nodes.filter((n) => upstreamIds.includes(n.id));
            const texts = upstream
                .filter((n) => n.type === CanvasNodeType.Text)
                .map((n) => String(n.metadata?.content ?? ""))
                .filter(Boolean);
            const prompt =
                [String(meta.composerContent ?? ""), String(meta.prompt ?? ""), cameraHint(meta), ...texts]
                    .filter(Boolean)
                    .join("\n") ||
                cfg.title;
            const count = Math.max(1, Math.min(8, Number(meta.count ?? 1) || 1));
            const rawSize = String(meta.size ?? (cfg.type === CanvasNodeType.Panorama ? "2048x1024" : "1024x1024"));
            const size = rawSize === "auto" ? "1024x1024" : resolveRequestSize(rawSize);
            const quality = typeof meta.quality === "string" && meta.quality !== "auto" ? meta.quality : undefined;
            if (runningNodeIds.has(cfg.id)) {
                h.warn();
                return;
            }
            setNodesRunning([cfg.id], true);
            patch(
                (p) => ({
                    ...p,
                    nodes: p.nodes.map((n) =>
                        n.id === cfg.id ? { ...n, metadata: { ...n.metadata, status: "loading" as const, progress: 0, errorDetails: undefined } } : n,
                    ),
                }),
                false,
            );
            try {
                const items = await generateImages({
                    fitBaseUrl,
                    fitKey,
                    prompt,
                    model: String(meta.model ?? imageModel),
                    size,
                    quality,
                    n: count,
                });
                const uris = items
                    .map((it) => (it.b64_json ? `data:image/png;base64,${it.b64_json}` : it.url))
                    .filter((u): u is string => !!u);
                if (!uris.length) throw new Error("接口没返回图片");
                patch((prev) => {
                    let list = [...prev.nodes];
                    let edges = [...prev.connections];
                    const childIds: string[] = [];
                    uris.forEach((uri, i) => {
                        const spot = nextSpot(list);
                        const childId = uid("image");
                        childIds.push(childId);
                        list = [
                            ...list,
                            {
                                id: childId,
                                type: CanvasNodeType.Image,
                                title: `${(cfg.title || "批量").slice(0, 14)} ${i + 1}`,
                                position: spot,
                                width: 150,
                                height: 168,
                                metadata: {
                                    status: "success",
                                    prompt,
                                    references: [uri],
                                    model: String(meta.model ?? imageModel),
                                    batchRootId: cfg.id,
                                },
                            },
                        ];
                        edges = [...edges, { id: uid("edge"), fromNodeId: cfg.id, toNodeId: childId }];
                    });
                    return {
                        ...prev,
                        nodes: list.map((n) =>
                            n.id === cfg.id
                                ? {
                                      ...n,
                                      metadata: {
                                          ...n.metadata,
                                          status: "success",
                                          batchChildIds: [...(((n.metadata?.batchChildIds as string[]) ?? [])), ...childIds],
                                          primaryImageId: childIds[0],
                                      },
                                  }
                                : n,
                        ),
                        connections: edges,
                    };
                });
                h.success();
                Alert.alert("生成完成", `按配置出了 ${uris.length} 张，已挂在「${cfg.title || "配置节点"}」下。`);
            } catch (e) {
                const msg = e instanceof Error ? e.message : "未知错误";
                patch(
                    (p) => ({
                        ...p,
                        nodes: p.nodes.map((n) => (n.id === cfg.id ? { ...n, metadata: { ...n.metadata, status: "error" as const, errorDetails: msg } } : n)),
                    }),
                    false,
                );
                h.error();
                Alert.alert("生成失败", msg);
            } finally {
                setNodesRunning([cfg.id], false);
            }
        },
        [cameraHint, connections, fitBaseUrl, fitKey, h, imageModel, nodes, patch, runningNodeIds, serverUrl, setNodesRunning],
    );
    /** 用文本生图：与网页端 generateImageFromTextNode 一致，新建图像配置节点并连过来，结果挂到配置节点下 */
    const generateImageFromTextNode = useCallback(
        (textNode: CanvasNodeData) => {
            const prompt = String(textNode.metadata?.content || textNode.metadata?.prompt || "").trim();
            if (!prompt) {
                h.warn();
                Alert.alert("文本节点为空", "先给这个文本节点写点内容。");
                return;
            }
            const cfgId = uid("config");
            const width = 200;
            const height = 120;
            const cfgSize = boardSize === "auto" ? "1024x1024" : boardSize;
            patch((prev) => {
                const source = prev.nodes.find((n) => n.id === textNode.id) ?? textNode;
                const position = { x: Math.round(source.position.x + source.width + 90), y: Math.round(source.position.y) };
                return {
                    ...prev,
                    nodes: [
                        ...prev.nodes.map((n) =>
                            n.id === textNode.id ? { ...n, metadata: { ...n.metadata, content: prompt, prompt, status: "success" as const } } : n,
                        ),
                        {
                            id: cfgId,
                            type: CanvasNodeType.Config,
                            title: "用文本生图",
                            position,
                            width,
                            height,
                            metadata: {
                                status: "idle",
                                generationMode: "image",
                                prompt: "",
                                model: imageModel || prefImageModel || "",
                                size: cfgSize,
                                count: boardCount,
                                quality: boardQuality,
                            },
                        },
                    ],
                    connections: [...prev.connections, { id: uid("conn"), fromNodeId: textNode.id, toNodeId: cfgId }],
                };
            });
            setSelectedIds([cfgId]);
            setPanelNodeId(null);
            h.tap();
        },
        [boardCount, boardQuality, boardSize, h, imageModel, patch, prefImageModel],
    );
    const minimap = useMemo(() => {
        if (!nodes.length || !stageSize.w) return null;
        const pad = 60;
        const minX = Math.min(...nodes.map((n) => n.position.x)) - pad;
        const minY = Math.min(...nodes.map((n) => n.position.y)) - pad;
        const maxX = Math.max(...nodes.map((n) => n.position.x + n.width)) + pad;
        const maxY = Math.max(...nodes.map((n) => n.position.y + n.height)) + pad;
        const w = Math.max(1, maxX - minX);
        const h = Math.max(1, maxY - minY);
        const scale = Math.min(MINIMAP_WIDTH / w, MINIMAP_HEIGHT / h);
        const offsetX = (MINIMAP_WIDTH - w * scale) / 2;
        const offsetY = (MINIMAP_HEIGHT - h * scale) / 2;
        const view = {
            x: (-vp.tx / vp.k - minX) * scale + offsetX,
            y: (-vp.ty / vp.k - minY) * scale + offsetY,
            w: (stageSize.w / vp.k) * scale,
            h: (stageSize.h / vp.k) * scale,
        };
        return { minX, minY, scale, offsetX, offsetY, width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT, view };
    }, [nodes, stageSize, vp.k, vp.tx, vp.ty]);

    const jumpFromMinimap = useCallback(
        (lx: number, ly: number) => {
            const mm = minimap;
            if (!mm) return;
            const wx = (lx - mm.offsetX) / mm.scale + mm.minX;
            const wy = (ly - mm.offsetY) / mm.scale + mm.minY;
            setVp((prev) => ({
                ...prev,
                tx: -wx * prev.k + stageSize.w / 2,
                ty: -wy * prev.k + stageSize.h / 2,
            }));
        },
        [minimap, stageSize.h, stageSize.w],
    );

    /** 小地图原点（屏幕坐标），用于把触点换算成小地图内部坐标 */
    const minimapOrigin = useRef({ x: 0, y: 0 });
    const minimapViewRef = useRef<View>(null);
    /* eslint-disable react-hooks/refs -- 手势响应器只在触摸事件里读 ref，编译器无法静态确认 */
    const minimapPan = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => true,
                onStartShouldSetPanResponderCapture: () => true,
                onMoveShouldSetPanResponder: () => true,
                onPanResponderTerminationRequest: () => false,
                onPanResponderGrant: (evt) => {
                    h.tap();
                    jumpFromMinimap(evt.nativeEvent.pageX - minimapOrigin.current.x, evt.nativeEvent.pageY - minimapOrigin.current.y);
                },
                onPanResponderMove: (evt) => {
                    jumpFromMinimap(evt.nativeEvent.pageX - minimapOrigin.current.x, evt.nativeEvent.pageY - minimapOrigin.current.y);
                },
            }),
        [h, jumpFromMinimap],
    );
    /* eslint-enable react-hooks/refs */

    const deleteNodeById = useCallback(
        (id: string) => {
            h.warn();
            patch((p) => ({
                ...p,
                nodes: p.nodes.filter((n) => n.id !== id),
                connections: p.connections.filter((c) => c.fromNodeId !== id && c.toNodeId !== id),
            }));
            setSelectedIds((prev) => prev.filter((x) => x !== id));
        },
        [h, patch],
    );

    /** 复制节点；withConfig 为真时只带生成配置（清空内容与状态），对应网页端「复制生成配置」 */
    const duplicateNode = useCallback(
        (id: string, withConfig: boolean) => {
            const node = nodes.find((n) => n.id === id);
            if (!node) return;
            h.tap();
            const spot = nextSpot(nodes, { x: node.position.x + 40, y: node.position.y + 40 });
            const copy = {
                ...node,
                id: uid(node.type),
                title: withConfig ? `${node.title} 配置` : `${node.title} 副本`,
                position: spot,
                metadata: withConfig
                    ? {
                          ...node.metadata,
                          content: undefined,
                          status: "idle" as const,
                          references: undefined,
                          errorDetails: undefined,
                      }
                    : node.metadata,
            };
            patch((p) => ({ ...p, nodes: [...p.nodes, copy] }));
            setSelectedIds([copy.id]);
        },
        [h, nodes, patch],
    );

    /* ---------- 双击查看器：数据与动作 ---------- */
    const viewerNode = useMemo(() => nodes.find((n) => n.id === viewerId) ?? null, [nodes, viewerId]);
    const viewerKind: "image" | "video" | "audio" =
        viewerNode?.type === CanvasNodeType.Video ? "video" : viewerNode?.type === CanvasNodeType.Audio ? "audio" : "image";
    const viewerUri = useMemo(
        () => (viewerNode ? imageUriOf(viewerNode, serverUrl) ?? mediaUriOf(viewerNode, serverUrl) : null),
        [serverUrl, viewerNode],
    );
    /** 图片快捷工具栏配置弹窗对应的节点 */
    const toolbarSettingsNode = useMemo(() => {
        if (selectedIds.length !== 1) return null;
        const node = nodes.find((n) => n.id === selectedIds[0]);
        return node && (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama) ? node : null;
    }, [nodes, selectedIds]);
    const imageToolDialogNode = useMemo(
        () => (imageToolDialog ? nodes.find((n) => n.id === imageToolDialog.nodeId) ?? null : null),
        [imageToolDialog, nodes],
    );
    const imageToolDialogUri = useMemo(
        () => (imageToolDialogNode ? imageUriOf(imageToolDialogNode, serverUrl) : null),
        [imageToolDialogNode, serverUrl],
    );

    /** 视频截帧：用 expo-video-thumbnails 取中点帧，落成图片节点 */
    const captureVideoFrame = useCallback(
        async (node: CanvasNodeData) => {
            const uri = mediaUriOf(node, serverUrl);
            if (!uri) {
                Alert.alert("这个节点还没有视频", "先生成或上传视频。");
                return;
            }
            try {
                const VideoThumbs = await import("expo-video-thumbnails");
                const { uri: frameUri } = await VideoThumbs.getThumbnailAsync(uri, { time: 1000 });
                const spot = nextSpot(nodes, { x: node.position.x, y: node.position.y + node.height + 60 });
                const id = uid("image");
                patch((p) => ({
                    ...p,
                    nodes: [
                        ...p.nodes,
                        {
                            id,
                            type: CanvasNodeType.Image,
                            title: `${node.title || "视频"} 截帧`,
                            position: spot,
                            width: 168,
                            height: 168,
                            metadata: { status: "success", content: frameUri, references: [frameUri], source: "frame" },
                        },
                    ],
                }));
                setSelectedIds([id]);
                setViewerId(null);
                h.success();
            } catch (e) {
                Alert.alert("截帧失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, nodes, patch, serverUrl],
    );
    /** 网关没提供的编辑能力，点按给出明确说明而不是假装能用 */
    const notWired = useCallback((label: string) => {
        Alert.alert(
            label,
            "这一步需要服务端的图片/视频编辑接口。当前只接了 OpenAI 兼容的生图、对话、视频与 TTS，网关没有对应能力，先在网页端完成再导回来。",
        );
    }, []);

    const viewerActions = useMemo<ViewerAction[]>(() => {
        if (!viewerNode) return [];
        const anchorNode = viewerNode;
        const spawnSibling = (type: CanvasNodeType, title: string, meta: Record<string, unknown> = {}) => {
            const spot = nextSpot(nodes, { x: anchorNode.position.x, y: anchorNode.position.y + anchorNode.height + 60 });
            const id = uid(type);
            patch((p) => ({
                ...p,
                nodes: [
                    ...p.nodes,
                    { id, type, title, position: spot, width: 168, height: 168, metadata: { status: "idle", ...meta } },
                ],
            }));
            setSelectedIds([id]);
            setViewerId(null);
        };
        const common: ViewerAction[] = [
            {
                key: "spawn",
                label: "新建节点",
                glyph: "＋",
                onPress: () => spawnSibling(anchorNode.type, `${NODE_LABEL[anchorNode.type]} ${nodes.length + 1}`),
            },
            {
                key: "reverse",
                label: "提示词反推",
                glyph: "⌁",
                onPress: () => {
                    const text = String(anchorNode.metadata?.prompt ?? "");
                    if (text) setPromptText(text);
                    setViewerId(null);
                    setPromptOpen(true);
                },
            },
        ];
        if (viewerKind === "video") {
            return [
                common[0],
                {
                    key: "frame",
                    label: "截取帧",
                    glyph: "▣",
                    onPress: () => void captureVideoFrame(anchorNode),
                },
                { key: "clip", label: "截取片段", glyph: "✂", onPress: () => notWired("截取片段") },
                { key: "hd", label: "视频高清", glyph: "◈", onPress: () => notWired("视频高清") },
                common[1],
                { key: "audio", label: "音频分离", glyph: "♫", onPress: () => notWired("音频分离") },
                { key: "crop", label: "画面裁剪", glyph: "⬚", onPress: () => notWired("画面裁剪") },
            ];
        }
        if (viewerKind === "audio") {
            return [common[0], common[1]];
        }
        return [
            common[0],
            { key: "upscale", label: "图片高清", glyph: "◈", onPress: () => notWired("图片高清") },
            common[1],
            { key: "matte", label: "抠图", glyph: "◍", onPress: () => notWired("抠图") },
            { key: "crop", label: "裁剪", glyph: "⬚", onPress: () => void nodeImageOps(anchorNode.id, "crop") },
            { key: "erase", label: "擦除", glyph: "⌫", onPress: () => notWired("擦除") },
            { key: "expand", label: "扩图", glyph: "⤢", onPress: () => notWired("扩图") },
        ];
    }, [nodes, notWired, nodeImageOps, patch, viewerKind, viewerNode]);

    const resetView = useCallback(() => {
        h.select();
        const size = stageSizeRef.current;
        setVp(fitNodesViewport(nodesRef.current, size.w, size.h));
    }, [h]);
    /** 滑块值就是视口缩放（0.05–5），以画布中心为锚点 */
    const setZoomAtCenter = useCallback((scale: number) => {
        const size = stageSizeRef.current;
        setVp((prev) => zoomViewportAround(prev, scale, size.w / 2, size.h / 2));
    }, []);

    /* ---------- 生成任务：文本 / 图片 / 全景 / 视频 / 音频，按官方 handleGenerateNode 的 mode 分派 ---------- */
    const cancelledTasks = useRef<Set<string>>(new Set());

    const patchNodeMeta = useCallback((nodeId: string, meta: CanvasNodeMetadata) => {
        setProject((prev) =>
            prev ? { ...prev, nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, metadata: { ...n.metadata, ...meta } } : n)) } : prev,
        );
        setDirty(true);
    }, []);
    /** 停止某个节点的生成：标记取消 + 状态归位（按钮回调里调，避免在渲染期直接碰 ref） */
    /** 当前节点自己的参考图，按正文里的 @图片 N 过滤；没有 @ 就全带上 */
    const nodeRefsFor = useCallback(
        (nodeId: string, text: string) => {
            const proj = projectRef.current;
            const node = proj?.nodes.find((n) => n.id === nodeId);
            const list = ((node?.metadata?.references ?? []) as string[]).filter(Boolean);
            const cited = [...text.matchAll(/@图片\s*(\d+)/g)]
                .map((m) => Number(m[1]) - 1)
                .filter((i) => i >= 0 && i < list.length);
            const picked = cited.length ? [...new Set(cited)].map((i) => list[i]) : list;
            return picked
                .map((uri) => (/^(https?:|data:)/i.test(uri) ? uri : storageUrl(serverUrl, uri)))
                .filter((uri): uri is string => Boolean(uri) && /^(https?:|data:)/i.test(uri));
        },
        [serverUrl],
    );

    const stopNode = useCallback(
        (nodeId: string) => {
            cancelledTasks.current.add(nodeId);
            patchNodeMeta(nodeId, { status: "stopped", progress: 0, elapsedSec: undefined });
            h.warn();
        },
        [h, patchNodeMeta],
    );

    const runTask = useCallback(
        async (nodeId: string, kind: GenKind, text: string, opts: { ratio: string; duration: string; count: number; model: string; quality?: string; size?: string; format?: string }) => {
            if (kind === "text" || kind === "audio") {
                if (!textBaseUrl || !textKey) {
                    h.warn();
                    Alert.alert("还没填文本接口", "去设置里填文本 API 与 Key。");
                    return;
                }
            } else if (kind !== "video" && !fitKey) {
                h.warn();
                Alert.alert("还没填令牌", "去设置里填图片 API 与 Key。");
                return;
            }
            if (runningNodeIdsRef.current.has(nodeId)) {
                h.warn();
                return;
            }
            cancelledTasks.current.delete(nodeId);
            setNodesRunning([nodeId], true);
            const startedAt = Date.now();
            const settingMeta: Partial<CanvasNodeMetadata> = {};
            if (kind === "image" || kind === "panorama") {
                if (typeof opts.quality === "string") settingMeta.quality = opts.quality;
                if (typeof opts.size === "string") settingMeta.size = opts.size;
                if (typeof opts.count === "number") settingMeta.count = opts.count;
                if (typeof opts.format === "string") settingMeta.format = opts.format;
            } else if (kind === "video") {
                if (typeof opts.quality === "string") settingMeta.vquality = opts.quality;
                if (typeof opts.size === "string") settingMeta.size = opts.size;
                if (typeof opts.duration === "string") settingMeta.seconds = opts.duration;
            }
            patchNodeMeta(nodeId, {
                ...settingMeta,
                status: "loading",
                prompt: text,
                model: opts.model,
                progress: 0,
                content: undefined,
                errorDetails: undefined,
                startedAt,
            });
            // 接口是一次性请求，拿不到真实的中间进度：按尺寸档位预估总时长，
            // 用渐近曲线把百分比推到 95%，节点上就能看到数字在走，而不是死转圈。
            const estSeconds =
                kind === "video" ? 90 : kind === "text" ? 12 : kind === "audio" ? 20 : /4k/i.test(opts.size ?? "") ? 110 : /2k/i.test(opts.size ?? "") ? 60 : 30;
            let ticker: ReturnType<typeof setInterval> | null = setInterval(() => {
                const pct = Math.min(95, Math.round(((Date.now() - startedAt) / (estSeconds * 1000)) * 100));
                patchNodeMeta(nodeId, { progress: pct, elapsedSec: Math.round((Date.now() - startedAt) / 1000) });
            }, 500);
            const stopTicker = () => {
                if (ticker) {
                    clearInterval(ticker);
                    ticker = null;
                }
            };
            try {
                if (kind === "text") {
                    const content = await chatCompletion({
                        fitBaseUrl: textBaseUrl,
                        fitKey: textKey,
                        model: opts.model,
                        messages: [{ role: "user", content: text }],
                    });
                    patchNodeMeta(nodeId, { status: "success", content: content || "", progress: 100 });
                } else if (kind === "audio") {
                    const uri = await generateAudio({ fitBaseUrl: textBaseUrl, fitKey: textKey, model: opts.model, input: text });
                    patchNodeMeta(nodeId, {
                        status: "success",
                        content: uri,
                        references: [uri],
                        mimeType: "audio/mpeg",
                        progress: 100,
                    });
                } else if (kind === "video") {
                    // 视频有真实 progress，停掉预估 ticker 避免两边打架
                    stopTicker();
                    const route = resolveVideoOption(opts.model, videoOptions, videoProviders);
                    if (!route || !route.baseUrl || (videoKeyRequired(route.baseUrl) && !route.key)) {
                        throw new Error("视频通道还没配全，先在设置里补视频通道地址与 Key。");
                    }
                    const seconds = opts.duration.replace(/[^\d]/g, "") || "5";
                    const videoSize = opts.size && opts.size !== "auto" ? opts.size : opts.ratio === "自动" ? undefined : opts.ratio;
                    const resolution = opts.quality && opts.quality !== "auto" ? opts.quality : undefined;
                    const submitted = await submitVideo({
                        fitBaseUrl: route.baseUrl,
                        fitKey: route.key,
                        model: route.model,
                        prompt: text,
                        duration: seconds,
                        size: videoSize,
                        ratio: opts.ratio === "自动" ? undefined : opts.ratio,
                        resolution,
                    });
                    const taskId = String(submitted.id ?? "");
                    if (!taskId) throw new Error("接口没返回任务编号");
                    patchNodeMeta(nodeId, { videoTaskId: taskId, seconds });
                    for (let i = 0; i < 240; i += 1) {
                        await new Promise((r) => setTimeout(r, 4000));
                        if (cancelledTasks.current.has(nodeId)) {
                            patchNodeMeta(nodeId, { status: "stopped" });
                            return;
                        }
                        const task = await pollVideo({ fitBaseUrl: route.baseUrl, fitKey: route.key, id: taskId, model: route.model });
                        const status = String(task.status ?? "");
                        if (typeof task.progress === "number") patchNodeMeta(nodeId, { progress: task.progress });
                        if (status === "completed" || status === "succeeded" || status === "success") {
                            const url = (task.video_url as string) || (task.url as string) || "";
                            if (!url) throw new Error("任务完成但没拿到视频地址");
                            patchNodeMeta(nodeId, { status: "success", content: url, references: [url], progress: 100 });
                            break;
                        }
                        if (status === "failed" || status === "error" || status === "cancelled") {
                            throw new Error(String(task.error ?? task.message ?? "生成失败"));
                        }
                        if (i === 239) throw new Error("轮询超时");
                    }
                } else {
                    const geo = genSize(kind, opts.ratio);
                    // 官方 image-settings 的 size 优先（auto 时退回比例算出的尺寸）
                    const sizeValue = opts.size && opts.size !== "auto" ? resolveRequestSize(opts.size) : geo.size;
                    const items = await withHardTimeout(
                        generateImages({
                            fitBaseUrl,
                            fitKey,
                            model: opts.model,
                            prompt: text,
                            size: sizeValue,
                            quality: opts.quality && opts.quality !== "auto" ? opts.quality : undefined,
                            format: opts.format || undefined,
                            n: Math.max(1, Math.min(10, opts.count)),
                            imageUris: [...nodeRefsFor(nodeId, text), ...incomingRefs(nodeId)],
                        }),
                        250000,
                        "出图超时（240s 内接口未返回）",
                    );
                    const uris = items
                        .map((it) => (it.b64_json ? `data:image/png;base64,${it.b64_json}` : it.url))
                        .filter((u): u is string => !!u);
                    if (!uris.length) throw new Error("接口没返回图片");
                    // 关键：base64 不进项目 JSON，先传到画布服务器换成 storageKey，否则保存请求体几十 MB 必超时
                    let stored: string[] = uris;
                    let storageKey: string | undefined;
                    if (token) {
                        const uploaded: string[] = [];
                        for (const uri of uris) {
                            const key = await withHardTimeout(
                                uploadFileToServer(serverUrl, token, uri, `gen-${Date.now()}`),
                                125000,
                                "上传结果超时",
                            ).catch(() => null);
                            uploaded.push(key ?? uri);
                        }
                        stored = uploaded;
                        storageKey = uploaded.find((u) => u.startsWith("server:"));
                        if (!storageKey) stored = uris;
                    }
                    patchNodeMeta(nodeId, {
                        status: "success",
                        batchRefs: stored,
                        content: stored[0],
                        storageKey,
                        size: sizeValue,
                        progress: 100,
                        elapsedSec: undefined,
                    });
                    resizeNodeToAspect(nodeId, aspectFromSetting(sizeValue) ?? aspectFromSetting(opts.size));
                }
                h.success();
            } catch (e) {
                const msg = e instanceof Error ? e.message : "未知错误";
                patchNodeMeta(nodeId, { status: "error", errorDetails: msg });
                h.error();
                if (msg.includes("号池为空")) {
                    Alert.alert("生成失败", msg, [
                        { text: "关闭", style: "cancel" },
                        { text: "豆包扫码登录", onPress: () => router.push("/doubao-login") },
                    ]);
                } else {
                    Alert.alert("生成失败", msg);
                }
            } finally {
                stopTicker();
                setNodesRunning([nodeId], false);
            }
        },
        [fitBaseUrl, fitKey, h, incomingRefs, nodeRefsFor, patchNodeMeta, resizeNodeToAspect, setNodesRunning, textBaseUrl, textKey, videoOptions, videoProviders],
    );

    const generate = useCallback(
        async (opts: { ratio: string; duration: string; count: number; quality?: string; size?: string; format?: string } = { ratio: "自动", duration: "5s", count: 1 }) => {
            const text = promptText.trim();
            if (!text) {
                h.warn();
                Alert.alert("提示词是空的", "写一段画面或镜头描述。");
                return;
            }
            const kind: GenKind = genMode;
            const type =
                kind === "video"
                    ? CanvasNodeType.Video
                    : kind === "audio"
                      ? CanvasNodeType.Audio
                      : kind === "text"
                        ? CanvasNodeType.Text
                        : CanvasNodeType.Image;
            const geo = genSize(kind, opts.ratio);
            const model = genMode === "video" ? activeGenModel : genModel || imageModel;
            if (!model) {
                h.warn();
                Alert.alert("缺少模型", "先在模型列表里选一个模型。");
                return;
            }
            const nodeId = uid(type);
            patch((p) => {
                const spot = nextSpot(p.nodes);
                return {
                    ...p,
                    nodes: [
                        ...p.nodes,
                        {
                            id: nodeId,
                            type,
                            title: `${NODE_LABEL[type]} ${p.nodes.filter((n) => n.type === type).length + 1}`,
                            position: spot,
                            width: geo.width,
                            height: geo.height,
                            metadata: { status: "idle", prompt: text },
                        },
                    ],
                };
            });
            setPromptOpen(false);
            await runTask(nodeId, kind, text, {
                ...opts,
                model,
                ...(kind === "video" ? { count: 1, quality: "720p", size: undefined, format: undefined } : null),
            });
        },
        [activeGenModel, genMode, genModel, h, imageModel, patch, promptText, runTask],
    );

    /** 在选中节点内生成（覆盖该节点），用于底部输入框 */
    const generateIntoNode = useCallback(
        async (nodeId: string) => {
            const node = (project?.nodes ?? []).find((n) => n.id === nodeId);
            if (!node) return;
            const text = promptText.trim();
            if (!text) {
                h.warn();
                Alert.alert("提示词是空的", node.type === CanvasNodeType.Text ? "先写点内容。" : "写一段画面或镜头描述。");
                return;
            }
            const nodeModel = nodeModelFor(node);
            const kind = nodeModel.kind;
            const model = nodeModel.model;
            if (!model) {
                h.warn();
                Alert.alert("缺少模型", "先在模型列表里选一个模型。");
                return;
            }
            const meta = node.metadata ?? {};
            const isVideo = kind === "video";
            const isImage = kind === "image" || kind === "panorama";
            // 和网页端一样，节点输入框里改过的模型与生成参数都以节点 metadata 为准。
            await runTask(nodeId, kind, text, {
                ratio: "自动",
                duration: isVideo && typeof meta.seconds === "string" ? meta.seconds : "5s",
                count: isImage ? Math.max(1, Number(meta.count ?? boardCount) || 1) : 1,
                model,
                quality: isVideo
                    ? typeof meta.vquality === "string"
                        ? meta.vquality
                        : "720p"
                    : typeof meta.quality === "string"
                      ? meta.quality
                      : boardQuality,
                size: typeof meta.size === "string" ? meta.size : isImage ? boardSize : undefined,
                format: isImage && typeof meta.format === "string" ? meta.format : isImage ? boardFormat : undefined,
            });
        },
        [
            boardCount,
            boardFormat,
            boardQuality,
            boardSize,
            h,
            nodeModelFor,
            project?.nodes,
            promptText,
            runTask,
        ],
    );
    /** 节点卡片右下那颗按钮：生成中=停止，空闲=提交 */
    /** 节点卡片右下那颗按钮：生成中=停止，空闲=提交（柯里化成 () => void，避免渲染期读 ref） */
    const onSendPressFor = useCallback(
        (nodeId: string) =>
            () => {
                setMentionOpen(false);
                setMentionQuery("");
                if (runningNodeIds.has(nodeId)) {
                    stopNode(nodeId);
                    return;
                }
                void generateIntoNode(nodeId);
            },
        [generateIntoNode, runningNodeIds, stopNode],
    );
    /** ---------- 节点快捷工具：对齐网页端 canvas-node-hover-toolbar / canvas-image-toolbar-tools ---------- */
    const toggleFreeResize = useCallback(
        (nodeId: string) => {
            patch((prev) => ({
                ...prev,
                nodes: prev.nodes.map((n) =>
                    n.id === nodeId ? { ...n, metadata: { ...n.metadata, freeResize: !n.metadata?.freeResize } } : n,
                ),
            }));
            h.tap();
        },
        [h, patch],
    );
    const changeFontSize = useCallback(
        (nodeId: string, delta: number) => {
            patch((prev) => ({
                ...prev,
                nodes: prev.nodes.map((n) =>
                    n.id === nodeId
                        ? { ...n, metadata: { ...n.metadata, fontSize: clamp(Number(n.metadata?.fontSize ?? 14) + delta, 10, 32) } }
                        : n,
                ),
            }));
            h.tap();
        },
        [h, patch],
    );
    const copyNodePrompt = useCallback(
        async (node: CanvasNodeData) => {
            const meta = node.metadata ?? {};
            const prompt = String((node.type === CanvasNodeType.Panorama ? meta.panoramaSourcePrompt : meta.prompt) ?? "").trim();
            if (!prompt) {
                Alert.alert("暂无可复制的提示词");
                return;
            }
            await Clipboard.setStringAsync(prompt);
            h.success();
            Alert.alert("已复制", "提示词已复制到剪贴板。");
        },
        [h],
    );
    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            if (!token) {
                Alert.alert("先登录", "保存素材需要登录账号。");
                return;
            }
            const meta = node.metadata ?? {};
            try {
                if (node.type === CanvasNodeType.Text) {
                    const content = String(meta.content ?? "").trim();
                    if (!content) {
                        Alert.alert("没有可保存的文本");
                        return;
                    }
                    await saveMyAsset(serverUrl, token, {
                        title: String(meta.prompt ?? "").trim().slice(0, 24) || node.title || "画布文本",
                        kind: "text",
                        data: { content },
                        tags: [],
                        category: "画布",
                    });
                } else if (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) {
                    const url = mediaUriOf(node, serverUrl);
                    if (!url) {
                        Alert.alert("没有可保存的媒体");
                        return;
                    }
                    const isVideo = node.type === CanvasNodeType.Video;
                    await saveMyAsset(serverUrl, token, {
                        title: node.title || (isVideo ? "画布视频" : "画布音频"),
                        kind: isVideo ? "video" : "audio",
                        data: {
                            url,
                            storageKey: typeof meta.storageKey === "string" ? meta.storageKey : undefined,
                            width: node.width,
                            height: node.height,
                            bytes: typeof meta.bytes === "number" ? meta.bytes : 0,
                            mimeType: typeof meta.mimeType === "string" ? meta.mimeType : isVideo ? "video/mp4" : "audio/mpeg",
                        },
                        tags: [],
                        category: "画布",
                    });
                } else {
                    const url = imageUriOf(node, serverUrl);
                    if (!url) {
                        Alert.alert("没有可保存的图片");
                        return;
                    }
                    await saveImageAsMyAsset(serverUrl, token, {
                        title: String(meta.prompt ?? "").trim().slice(0, 24) || node.title || "画布图片",
                        url,
                    });
                }
                h.success();
                Alert.alert("已保存", "已加入我的素材。");
            } catch (e) {
                Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, serverUrl, token],
    );
    const uploadNodeToCloud = useCallback(
        async (node: CanvasNodeData) => {
            if (!token) {
                Alert.alert("先登录", "上传到云存储需要登录账号。");
                return;
            }
            const isVideo = node.type === CanvasNodeType.Video;
            const isAudio = node.type === CanvasNodeType.Audio;
            const isImageNode = node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama;
            if (!isImageNode && !isVideo && !isAudio) return;
            if (String(node.metadata?.storageKey ?? "").startsWith("server:")) return;
            const uri = isImageNode ? imageUriOf(node, serverUrl) : mediaUriOf(node, serverUrl);
            if (!uri) {
                Alert.alert("节点还没有可上传的内容");
                return;
            }
            try {
                let local = uri;
                let ext = isVideo ? "mp4" : isAudio ? "mp3" : "png";
                if (isAudio) {
                    const m = /\.(m4a|wav|ogg|mp3)(?:\?|$)/i.exec(uri);
                    if (m) ext = m[1].toLowerCase();
                } else if (!isVideo) {
                    const m = /\.(jpe?g|webp|png)(?:\?|$)/i.exec(uri);
                    if (m) ext = m[1].toLowerCase();
                }
                if (/^https?:/i.test(uri)) {
                    const dest = `${FileSystem.cacheDirectory ?? ""}${uid("cloud")}.${ext}`;
                    const dl = await FileSystem.downloadAsync(uri, dest);
                    local = dl.uri;
                }
                const key = await uploadFileToServer(serverUrl, token, local, `canvas-${node.type}-${node.id}.${ext}`);
                if (!key) throw new Error("服务端对象存储未启用或上传失败");
                const url = storageUrl(serverUrl, key) || uri;
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) =>
                        n.id === node.id ? { ...n, metadata: { ...n.metadata, storageKey: key, content: url } } : n,
                    ),
                }));
                h.success();
                Alert.alert("已上传至云存储", "当前节点已改用云端地址。");
            } catch (e) {
                Alert.alert("上传失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, patch, serverUrl, token],
    );
    const downloadNodeMedia = useCallback(
        async (node: CanvasNodeData) => {
            const isVideo = node.type === CanvasNodeType.Video;
            const isAudio = node.type === CanvasNodeType.Audio;
            const isImageNode = node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama;
            const uri = isImageNode ? imageUriOf(node, serverUrl) : mediaUriOf(node, serverUrl);
            if (!uri) {
                Alert.alert("节点还没有可下载的内容");
                return;
            }
            try {
                const mime = typeof node.metadata?.mimeType === "string" ? node.metadata.mimeType : "";
                let ext = isVideo ? "mp4" : isAudio ? "mp3" : "png";
                if (isAudio) {
                    const m = /\.(m4a|wav|ogg|mp3)(?:\?|$)/i.exec(uri);
                    if (m) ext = m[1].toLowerCase();
                } else if (!isVideo) {
                    const m = /\.(jpe?g|webp|png)(?:\?|$)/i.exec(uri);
                    if (m) ext = m[1].toLowerCase();
                    else if (mime.includes("jpeg")) ext = "jpg";
                    else if (mime.includes("webp")) ext = "webp";
                }
                let local = uri;
                if (uri.startsWith("data:")) {
                    const base64 = uri.slice(uri.indexOf(",") + 1);
                    const dest = `${FileSystem.cacheDirectory ?? ""}${uid("download")}.${ext}`;
                    await FileSystem.writeAsStringAsync(dest, base64, { encoding: FileSystem.EncodingType.Base64 });
                    local = dest;
                } else if (/^https?:/i.test(uri)) {
                    const dest = `${FileSystem.cacheDirectory ?? ""}${uid("download")}.${ext}`;
                    const dl = await FileSystem.downloadAsync(uri, dest);
                    local = dl.uri;
                }
                if (isAudio) {
                    if (await Sharing.isAvailableAsync()) {
                        await Sharing.shareAsync(local, { dialogTitle: node.title || "保存音频" });
                    } else {
                        Alert.alert("已保存", local);
                    }
                } else {
                    const perm = await MediaLibrary.requestPermissionsAsync();
                    if (!perm.granted) {
                        Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
                        return;
                    }
                    await MediaLibrary.createAssetAsync(local);
                    Alert.alert("已保存", "已存进相册。");
                }
                h.success();
            } catch (e) {
                Alert.alert("下载失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, serverUrl],
    );
    const replaceNodeContent = useCallback(
        async (nodeId: string) => {
            const node = nodesRef.current.find((n) => n.id === nodeId);
            if (!node) return;
            try {
                if (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama) {
                    const uri = await pickImageDataUrl();
                    if (!uri) return;
                    patch((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                            n.id === nodeId
                                ? {
                                      ...n,
                                      metadata: {
                                          ...n.metadata,
                                          status: "success" as const,
                                          content: uri,
                                          storageKey: undefined,
                                          dataUrl: undefined,
                                          source: "upload",
                                          mimeType: "image/png",
                                      },
                                  }
                                : n,
                        ),
                    }));
                    h.success();
                    return;
                }
                if (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) {
                    const picked = await DocumentPicker.getDocumentAsync({
                        type: node.type === CanvasNodeType.Video ? "video/*" : "audio/*",
                        copyToCacheDirectory: true,
                    });
                    if (picked.canceled) return;
                    const file = picked.assets?.[0];
                    if (!file?.uri) return;
                    patch((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                            n.id === nodeId
                                ? {
                                      ...n,
                                      metadata: {
                                          ...n.metadata,
                                          status: "success" as const,
                                          content: file.uri,
                                          storageKey: undefined,
                                          mimeType: file.mimeType ?? (node.type === CanvasNodeType.Video ? "video/mp4" : "audio/mpeg"),
                                          bytes: file.size ?? undefined,
                                          source: "upload",
                                      },
                                  }
                                : n,
                        ),
                    }));
                    h.success();
                }
            } catch (e) {
                Alert.alert("替换失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, patch],
    );
    const appendImageChild = useCallback(
        (
            source: CanvasNodeData,
            uri: string,
            options: { title?: string; width?: number; height?: number; prompt?: string; metadata?: CanvasNodeMetadata } = {},
        ) => {
            const id = uid("image");
            const width = options.width ?? source.width;
            const height = options.height ?? source.height;
            const position = { x: source.position.x + source.width + 64, y: source.position.y };
            patch((prev) => ({
                ...prev,
                nodes: [
                    ...prev.nodes,
                    {
                        id,
                        type: CanvasNodeType.Image,
                        title: options.title ?? "图片",
                        position,
                        width,
                        height,
                        metadata: {
                            status: "success" as const,
                            content: uri,
                            prompt: options.prompt ?? source.metadata?.prompt,
                            source: "canvas",
                            ...(options.metadata ?? {}),
                        },
                    },
                ],
                connections: [...prev.connections, { id: uid("conn"), fromNodeId: source.id, toNodeId: id }],
            }));
            setSelectedIds([id]);
            return id;
        },
        [patch],
    );
    const ensureLocalImageUri = useCallback(async (uri: string) => {
        if (/^https?:/i.test(uri)) {
            const ext = /\.(jpe?g|webp|png)(?:\?|$)/i.exec(uri)?.[1]?.toLowerCase() ?? "png";
            const dest = `${FileSystem.cacheDirectory ?? ""}${uid("edit")}.${ext}`;
            const dl = await FileSystem.downloadAsync(uri, dest);
            return dl.uri;
        }
        if (uri.startsWith("data:")) {
            const base64 = uri.slice(uri.indexOf(",") + 1);
            const mime = /^data:([^;]+)/i.exec(uri)?.[1] ?? "image/png";
            const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
            const dest = `${FileSystem.cacheDirectory ?? ""}${uid("edit")}.${ext}`;
            await FileSystem.writeAsStringAsync(dest, base64, { encoding: FileSystem.EncodingType.Base64 });
            return dest;
        }
        return uri;
    }, []);
    const toModelImageUrl = useCallback(async (uri: string) => {
        if (uri.startsWith("data:")) return uri;
        let local = uri;
        if (/^https?:/i.test(uri)) {
            const dest = `${FileSystem.cacheDirectory ?? ""}${uid("ref")}.png`;
            const dl = await FileSystem.downloadAsync(uri, dest);
            local = dl.uri;
        }
        const base64 = await FileSystem.readAsStringAsync(local, { encoding: FileSystem.EncodingType.Base64 });
        const mime = /\.jpe?g(?:\?|$)/i.test(uri) ? "image/jpeg" : /\.webp(?:\?|$)/i.test(uri) ? "image/webp" : "image/png";
        return `data:${mime};base64,${base64}`;
    }, []);
    const generateImageFromSource = useCallback(
        async (
            source: CanvasNodeData,
            prompt: string,
            title: string,
            options?: {
                overrideUri?: string;
                ratio?: string;
                resolution?: "1k" | "2k" | "4k";
                n?: number;
                targetNodeId?: string;
            },
        ) => {
            const sourceUri = imageUriOf(source, serverUrl);
            const uri = options?.overrideUri || sourceUri;
            if (!uri) {
                Alert.alert("图片节点为空", "先给这个节点放一张图片。");
                return;
            }
            const jimengBase = jimengProxy ? (serverUrl ? `${serverUrl.replace(/\/+$/, "")}/api/jimeng` : "") : jimengBaseUrl;
            const canJimeng = Boolean(jimengBase.trim() && (jimengProxy || jimengToken.trim()));
            // 参考图编辑优先走现有生图通道（出图张数可选 1-4）；没有生图令牌时才落到即梦通道。
            const useJimeng = !fitKey && canJimeng;
            if (!useJimeng && !fitKey) {
                Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌，或填好即梦通道。");
                return;
            }
            let localUri: string;
            try {
                localUri = await ensureLocalImageUri(uri);
            } catch (e) {
                Alert.alert("图片读取失败", e instanceof Error ? e.message : "未知错误");
                return;
            }
            const rawSize = typeof source.metadata?.size === "string" && source.metadata.size !== "auto" ? source.metadata.size : "1024x1024";
            const size = resolveRequestSize(options?.ratio || rawSize);
            const preferredModel = String(genModel || imageModel || "gpt-image-2");
            const sourceModel = String(source.metadata?.model || "");
            const fitModel = sourceModel && !/^jimeng/i.test(sourceModel) ? sourceModel : preferredModel;
            const model = useJimeng ? jimengModel || "jimeng-4.5" : fitModel;
            const targetRatio = options?.ratio || jimengRatioOf(source.width, source.height);
            const targetResolution = options?.resolution || "2k";
            const requested = Math.max(1, Math.min(4, Math.floor(Number(options?.n ?? 1)) || 1));
            const targetId = typeof options?.targetNodeId === "string" ? options.targetNodeId : undefined;
            const requestCount = targetId ? 1 : requested;
            let childWidth = source.width;
            let childHeight = source.height;
            if (!targetId && options?.ratio) {
                const aspect = aspectFromSetting(options.ratio);
                if (aspect) {
                    const dims = mediaNodeSizeForAspect(aspect);
                    childWidth = dims.width;
                    childHeight = dims.height;
                }
            }
            const inputRef = sourceUri || uri;
            const childIds: string[] = targetId ? [targetId] : Array.from({ length: requestCount }, () => uid("image"));
            const sharedMeta: CanvasNodeMetadata = {
                status: "loading",
                prompt,
                model,
                size: options?.ratio || size,
                references: inputRef ? [inputRef] : undefined,
                sourceNodeId: source.id,
                channel: useJimeng ? "jimeng" : "fit",
                requestRatio: options?.ratio,
                requestResolution: options?.resolution,
                count: requestCount,
                progress: 0,
                elapsedSec: undefined,
            };
            if (childIds.some((childId) => runningNodeIdsRef.current.has(childId))) {
                Alert.alert("正在生成", "目标节点还在生成，等它结束或先停止。");
                return;
            }
            cancelledTasks.current.delete(childIds[0]);
            setNodesRunning(childIds, true);
            if (targetId) {
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) =>
                        n.id === targetId
                            ? {
                                  ...n,
                                  metadata: {
                                      ...n.metadata,
                                      ...sharedMeta,
                                      content: undefined,
                                      storageKey: undefined,
                                      errorDetails: undefined,
                                  },
                              }
                            : n,
                    ),
                }));
            } else {
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        ...childIds.map((id, i) => ({
                            id,
                            type: CanvasNodeType.Image,
                            title: requestCount > 1 ? `${title} ${i + 1}` : title,
                            position: {
                                x: source.position.x + source.width + 64,
                                y: source.position.y + i * (childHeight + 24),
                            },
                            width: childWidth,
                            height: childHeight,
                            metadata: { ...sharedMeta },
                        })),
                    ],
                    connections: [
                        ...prev.connections,
                        ...childIds.map((id) => ({ id: uid("conn"), fromNodeId: source.id, toNodeId: id })),
                    ],
                }));
            }
            setSelectedIds([childIds[0]]);
            // 面板必须跟着切到新节点，否则仍显示原节点的参考内容，看起来像“提交后参考图消失”。
            setPanelNodeId(childIds[0]);
            /** 把接口结果转成能持久保存的地址（data URL 上传到画布服务器；即梦远程 URL 也先转存） */
            const persistResult = async (item: { b64_json?: string; url?: string }) => {
                const resultUri = item?.b64_json ? `data:image/png;base64,${item.b64_json}` : item?.url || "";
                if (!resultUri) throw new Error("接口没返回图片");
                let stored = resultUri;
                let storageKey: string | undefined;
                if (resultUri.startsWith("data:") && token) {
                    const key = await uploadFileToServer(serverUrl, token, resultUri, `edit-${Date.now()}`);
                    if (key) {
                        stored = storageUrl(serverUrl, key) || resultUri;
                        storageKey = key;
                    }
                } else if (/^https?:/i.test(resultUri) && token && useJimeng) {
                    try {
                        const dest = `${FileSystem.cacheDirectory ?? ""}${uid("jimeng-result")}.png`;
                        const dl = await FileSystem.downloadAsync(resultUri, dest);
                        const key = await uploadFileToServer(serverUrl, token, dl.uri, `jimeng-${Date.now()}.png`);
                        if (key) {
                            stored = storageUrl(serverUrl, key) || resultUri;
                            storageKey = key;
                        }
                    } catch {
                        stored = resultUri;
                    }
                }
                return { stored, storageKey };
            };
            try {
                const request = useJimeng
                    ? generateJimengImages({
                          baseUrl: jimengBase,
                          token: jimengToken,
                          prompt,
                          model,
                          images: [localUri],
                          ratio: targetRatio,
                          resolution: targetResolution,
                          n: requestCount,
                      })
                    : generateImages({
                          fitBaseUrl,
                          fitKey,
                          model,
                          prompt,
                          size,
                          quality: typeof source.metadata?.quality === "string" ? source.metadata.quality : undefined,
                          format: typeof source.metadata?.format === "string" ? source.metadata.format : undefined,
                          n: requestCount,
                          imageUris: [localUri],
                      });
                const items: { b64_json?: string; url?: string }[] = await withHardTimeout(
                    request,
                    250000,
                    "出图超时（240s 内接口未返回）",
                );
                if (cancelledTasks.current.has(childIds[0])) {
                    patch((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                            childIds.includes(n.id)
                                ? { ...n, metadata: { ...n.metadata, status: "stopped" as const, progress: 0, elapsedSec: undefined } }
                                : n,
                        ),
                    }));
                    return;
                }
                const updates = new Map<string, CanvasNodeMetadata>();
                let successCount = 0;
                let firstError = "";
                for (let i = 0; i < childIds.length; i++) {
                    const id = childIds[i];
                    const item = items[i];
                    if (!item) {
                        const msg = `请求 ${childIds.length} 张，接口只返回 ${items.length} 张`;
                        if (!firstError) firstError = msg;
                        updates.set(id, { status: "error", errorDetails: msg, progress: 0 });
                        continue;
                    }
                    try {
                        const { stored, storageKey } = await persistResult(item);
                        updates.set(id, {
                            status: "success",
                            content: stored,
                            storageKey,
                            size: options?.ratio || size,
                            progress: 100,
                            elapsedSec: undefined,
                            errorDetails: undefined,
                        });
                        successCount += 1;
                    } catch (itemError) {
                        const msg = itemError instanceof Error ? itemError.message : "生成失败";
                        if (!firstError) firstError = msg;
                        updates.set(id, { status: "error", errorDetails: msg, progress: 0 });
                    }
                }
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) => (updates.has(n.id) ? { ...n, metadata: { ...n.metadata, ...updates.get(n.id) } } : n)),
                }));
                if (successCount > 0) h.success();
                else {
                    Alert.alert("生成失败", firstError || "接口没返回图片");
                    h.error();
                }
                if (successCount > 0 && successCount < childIds.length) {
                    Alert.alert("部分图片未返回", `请求 ${childIds.length} 张，实际返回 ${items.length} 张。`);
                }
            } catch (e) {
                const msg = e instanceof Error ? e.message : "生成失败";
                const stopped = cancelledTasks.current.has(childIds[0]);
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) =>
                        childIds.includes(n.id)
                            ? {
                                  ...n,
                                  metadata: {
                                      ...n.metadata,
                                      status: stopped ? ("stopped" as const) : ("error" as const),
                                      errorDetails: stopped ? undefined : msg,
                                      progress: 0,
                                  },
                              }
                            : n,
                    ),
                }));
                if (stopped) {
                    h.warn();
                } else {
                    Alert.alert("生成失败", msg);
                    h.error();
                }
            } finally {
                setNodesRunning(childIds, false);
            }
        },
        [
            ensureLocalImageUri,
            fitBaseUrl,
            fitKey,
            genModel,
            h,
            imageModel,
            jimengBaseUrl,
            jimengModel,
            jimengProxy,
            jimengToken,
            patch,
            serverUrl,
            setNodesRunning,
            token,
        ],
    );
    /** 智能工具/预设：只创建带提示词和参考图的子节点，等用户确认画质后在面板点发送。 */
    const stageSmartNode = useCallback(
        (source: CanvasNodeData, preset: SmartImagePreset, count: number, quality: string) => {
            const sourceUri = imageUriOf(source, serverUrl);
            if (!sourceUri) {
                Alert.alert("图片节点为空", "先给这个节点放一张图片。");
                return;
            }
            const initialSize =
                preset.ratio ||
                (typeof source.metadata?.size === "string" && source.metadata.size !== "auto" ? source.metadata.size : "auto");
            let width = source.width;
            let height = source.height;
            if (preset.ratio) {
                const aspect = aspectFromSetting(preset.ratio);
                if (aspect) {
                    const dims = mediaNodeSizeForAspect(aspect);
                    width = dims.width;
                    height = dims.height;
                }
            }
            const childId = uid("image");
            const nextCount = Math.max(1, Math.min(4, Math.floor(Number(count)) || 1));
            patch((prev) => ({
                ...prev,
                nodes: [
                    ...prev.nodes,
                    {
                        id: childId,
                        type: CanvasNodeType.Image,
                        title: preset.title,
                        position: { x: source.position.x + source.width + 64, y: source.position.y },
                        width,
                        height,
                        metadata: {
                            status: "idle",
                            prompt: preset.prompt,
                            references: [sourceUri],
                            sourceNodeId: source.id,
                            channel: "fit",
                            requestRatio: preset.ratio,
                            requestResolution: preset.resolution,
                            quality,
                            count: nextCount,
                            size: initialSize,
                        },
                    },
                ],
                connections: [
                    ...prev.connections,
                    { id: uid("conn"), fromNodeId: source.id, toNodeId: childId },
                ],
            }));
            setSelectedIds([childId]);
            setPanelNodeId(childId);
            setPromptText(preset.prompt);
            setBoardQuality(quality);
            setBoardSize(initialSize);
            setBoardCount(nextCount);
            setBoardPop(null);
            h.tap();
        },
        [h, patch, serverUrl],
    );
    const reversePromptNode = useCallback(
        async (node: CanvasNodeData) => {
            const uri = imageUriOf(node, serverUrl);
            if (!uri) {
                Alert.alert("图片节点为空", "无法反推提示词。");
                return;
            }
            const base = textBaseUrl || fitBaseUrl;
            const key = textKey || fitKey;
            if (!key) {
                Alert.alert("还没填令牌", "去设置里填文本令牌。");
                return;
            }
            const textId = uid("text");
            patch((prev) => ({
                ...prev,
                nodes: [
                    ...prev.nodes,
                    {
                        id: textId,
                        type: CanvasNodeType.Text,
                        title: "反推提示词",
                        position: { x: node.position.x + node.width + 80, y: node.position.y },
                        width: 240,
                        height: 180,
                        metadata: { status: "loading", content: "", prompt: IMAGE_PROMPT_REVERSE_PRESET, fontSize: 14 },
                    },
                ],
                connections: [...prev.connections, { id: uid("conn"), fromNodeId: node.id, toNodeId: textId }],
            }));
            setSelectedIds([textId]);
            try {
                const imageUrl = await toModelImageUrl(uri);
                const reply = await chatCompletion({
                    fitBaseUrl: base,
                    fitKey: key,
                    model: textModel || genModel || "gpt-4o-mini",
                    messages: [
                        { role: "system", content: "你是图像提示词反推助手。只输出可直接用于生图的提示词正文。" },
                        {
                            role: "user",
                            content: [
                                { type: "text", text: IMAGE_PROMPT_REVERSE_PRESET },
                                { type: "image_url", image_url: { url: imageUrl } },
                            ],
                        },
                    ],
                });
                const content = (reply || "").trim();
                if (!content) throw new Error("模型没有返回提示词");
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) =>
                        n.id === textId ? { ...n, metadata: { ...n.metadata, status: "success", content, prompt: content } } : n,
                    ),
                }));
                h.success();
            } catch (e) {
                const msg = e instanceof Error ? e.message : "反推失败";
                patch((prev) => ({
                    ...prev,
                    nodes: prev.nodes.map((n) =>
                        n.id === textId ? { ...n, metadata: { ...n.metadata, status: "error", errorDetails: msg } } : n,
                    ),
                }));
                Alert.alert("反推提示词失败", msg);
            }
        },
        [fitBaseUrl, fitKey, genModel, h, patch, serverUrl, textBaseUrl, textKey, textModel, toModelImageUrl],
    );
    const cropImageNode = useCallback(
        async (source: CanvasNodeData, rect: { x: number; y: number; width: number; height: number }) => {
            setImageToolDialog(null);
            const uri = imageUriOf(source, serverUrl);
            if (!uri) {
                Alert.alert("图片节点为空");
                return;
            }
            try {
                const cropped = await cropImageRect(uri, rect);
                const size = await getImageSize(cropped);
                const width = Math.max(MIN_SIZE, Math.round(source.width));
                const height = Math.max(MIN_SIZE, Math.round(width * (size.height / Math.max(1, size.width))));
                appendImageChild(source, cropped, { title: "裁剪图片", width, height, prompt: source.metadata?.prompt });
                h.success();
            } catch (e) {
                Alert.alert("裁剪失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [appendImageChild, h, serverUrl],
    );
    const splitImageNode = useCallback(
        async (source: CanvasNodeData, rows: number, cols: number) => {
            setImageToolDialog(null);
            const uri = imageUriOf(source, serverUrl);
            if (!uri) {
                Alert.alert("图片节点为空");
                return;
            }
            try {
                const pieces = await splitImageGrid(uri, rows, cols);
                const gap = 16;
                const cellW = Math.max(MIN_SIZE, Math.round(source.width / cols));
                const cellH = Math.max(MIN_SIZE, Math.round(source.height / rows));
                const startX = source.position.x + source.width + 64;
                const startY = source.position.y;
                const childIds: string[] = [];
                patch((prev) => {
                    const nextNodes = [...prev.nodes];
                    const nextConnections = [...prev.connections];
                    pieces.forEach((piece, idx) => {
                        const row = Math.floor(idx / cols);
                        const col = idx % cols;
                        const id = uid("image");
                        childIds.push(id);
                        nextNodes.push({
                            id,
                            type: CanvasNodeType.Image,
                            title: `${source.title || "切图"} ${row + 1}-${col + 1}`,
                            position: { x: startX + col * (cellW + gap), y: startY + row * (cellH + gap) },
                            width: cellW,
                            height: cellH,
                            metadata: { status: "success", content: piece, prompt: source.metadata?.prompt, source: "canvas" },
                        });
                        nextConnections.push({ id: uid("conn"), fromNodeId: source.id, toNodeId: id });
                    });
                    return { ...prev, nodes: nextNodes, connections: nextConnections };
                });
                setSelectedIds(childIds);
                h.success();
            } catch (e) {
                Alert.alert("切图失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, patch, serverUrl],
    );
    const upscaleImageNode = useCallback(
        async (source: CanvasNodeData, targetLongEdge: number) => {
            setImageToolDialog(null);
            const uri = imageUriOf(source, serverUrl);
            if (!uri) {
                Alert.alert("图片节点为空");
                return;
            }
            try {
                const result = await upscaleToLongEdge(uri, targetLongEdge);
                appendImageChild(source, result.dataUrl, {
                    title: "放大的图片",
                    width: source.width,
                    height: source.height,
                    prompt: source.metadata?.prompt,
                    metadata: { naturalWidth: result.width, naturalHeight: result.height },
                });
                h.success();
            } catch (e) {
                Alert.alert("放大失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [appendImageChild, h, serverUrl],
    );
    const generateAngleImage = useCallback(
        async (source: CanvasNodeData, params: { horizontalAngle: number; pitchAngle: number; cameraDistance: number; wideAngle: boolean }) => {
            setImageToolDialog(null);
            const horizontal =
                params.horizontalAngle === 0
                    ? "正面视角"
                    : params.horizontalAngle > 0
                      ? `向右旋转 ${params.horizontalAngle} 度`
                      : `向左旋转 ${Math.abs(params.horizontalAngle)} 度`;
            const pitch =
                params.pitchAngle === 0
                    ? "水平视角"
                    : params.pitchAngle > 0
                      ? `俯视 ${params.pitchAngle} 度`
                      : `仰视 ${Math.abs(params.pitchAngle)} 度`;
            const label = `AI 多角度：${horizontal}，${pitch}，镜头距离 ${params.cameraDistance.toFixed(1)}，${params.wideAngle ? "广角" : "标准"}镜头`;
            const prompt = `基于参考图重新生成同一主体的新视角，保持主体、颜色、材质和画面风格一致，不要只做透视变形。${label}。`;
            await generateImageFromSource(source, prompt, label);
        },
        [generateImageFromSource],
    );
    const maskEditImage = useCallback(
        async (source: CanvasNodeData, prompt: string, markedDataUrl: string) => {
            setImageToolDialog(null);
            const prefix =
                "参考图中蓝色高亮覆盖区域是需要修改的位置，蓝色只是编辑标记，不要保留在最终图像中。只修改蓝色高亮区域，其他区域的构图、人物、文字、光影和风格保持不变。修改要求：";
            await generateImageFromSource(source, `${prefix}${prompt}`, prompt.slice(0, 32) || "局部编辑结果", {
                overrideUri: markedDataUrl,
            });
        },
        [generateImageFromSource],
    );
    /** 视频/音频处理：交给画布服务端 ffmpeg，结果作为新的音频节点放到右侧 */
    const extractAudioFromNode = useCallback(
        async (node: CanvasNodeData, trim?: { start: number; end: number }) => {
            const uri = mediaUriOf(node, serverUrl);
            if (!uri) {
                Alert.alert("节点还没有音视频内容");
                return;
            }
            if (!token) {
                Alert.alert("先登录", "处理音视频需要登录账号。");
                return;
            }
            try {
                let local = uri;
                let ext = node.type === CanvasNodeType.Video ? "mp4" : "mp3";
                if (node.type === CanvasNodeType.Audio) {
                    const m = /\.(m4a|wav|ogg|mp3)(?:\?|$)/i.exec(uri);
                    if (m) ext = m[1].toLowerCase();
                }
                if (uri.startsWith("data:")) {
                    const base64 = uri.slice(uri.indexOf(",") + 1);
                    const dest = `${FileSystem.cacheDirectory ?? ""}${uid("audio-src")}.${ext}`;
                    await FileSystem.writeAsStringAsync(dest, base64, { encoding: FileSystem.EncodingType.Base64 });
                    local = dest;
                } else if (/^https?:/i.test(uri)) {
                    const dest = `${FileSystem.cacheDirectory ?? ""}${uid("audio-src")}.${ext}`;
                    const dl = await FileSystem.downloadAsync(uri, dest);
                    local = dl.uri;
                }
                const form = new FormData();
                const sourceFile = await multipartFile(local, `source.${ext}`);
                form.append("file", sourceFile as unknown as Blob);
                if (trim) {
                    form.append("start", String(trim.start));
                    form.append("end", String(trim.end));
                }
                const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/v1/files/extract-audio`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}` },
                    body: form,
                });
                const text = await res.text();
                type ExtractAudioPayload = {
                    code?: number;
                    msg?: string;
                    data?: { audioBase64?: string; mimeType?: string; durationMs?: number };
                };
                let payload: ExtractAudioPayload | null = null;
                try {
                    payload = JSON.parse(text) as ExtractAudioPayload;
                } catch {
                    payload = null;
                }
                if (!res.ok || !payload || payload.code !== 0) {
                    throw new Error(payload?.msg || text.slice(0, 160) || `HTTP ${res.status}`);
                }
                const audioBase64 = payload.data?.audioBase64;
                if (!audioBase64) throw new Error("服务端没有返回音频");
                const mimeType = payload.data?.mimeType || "audio/mpeg";
                const audioNodeId = uid("audio");
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        {
                            id: audioNodeId,
                            type: CanvasNodeType.Audio,
                            title: trim ? `${node.title || "音频"} 截取` : `${node.title || "视频"} 音频`,
                            position: { x: node.position.x + node.width + 64, y: node.position.y },
                            width: 220,
                            height: 84,
                            metadata: {
                                status: "success",
                                content: `data:${mimeType};base64,${audioBase64}`,
                                mimeType,
                                durationMs: payload.data?.durationMs,
                                source: "canvas",
                                prompt: node.metadata?.prompt,
                            },
                        },
                    ],
                    connections: [...prev.connections, { id: uid("conn"), fromNodeId: node.id, toNodeId: audioNodeId }],
                }));
                setSelectedIds([audioNodeId]);
                h.success();
            } catch (e) {
                Alert.alert("音频处理失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, patch, serverUrl, token],
    );
    const retryNode = useCallback(
        (node: CanvasNodeData) => {
            const meta = node.metadata ?? {};
            const kind = KIND_OF_NODE[node.type] ?? "image";
            const text = String(meta.prompt ?? meta.composerContent ?? meta.content ?? "").trim();
            if (!text) {
                Alert.alert("重试", "这个节点没有可用的提示词。");
                return;
            }
            // 智能工具/预设产生的参考图子节点：用原图 + 同一提示词重跑，并直接回填原节点。
            const smartLike = Boolean(meta.channel || meta.sourceNodeId || /^jimeng/i.test(String(meta.model || "")));
            if ((node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama) && smartLike) {
                const explicitSource =
                    typeof meta.sourceNodeId === "string" ? nodes.find((n) => n.id === meta.sourceNodeId) : undefined;
                const incomingSource = connections
                    .filter((c) => c.toNodeId === node.id)
                    .map((c) => nodes.find((n) => n.id === c.fromNodeId))
                    .find(
                        (src): src is CanvasNodeData =>
                            Boolean(src) &&
                            (src!.type === CanvasNodeType.Image || src!.type === CanvasNodeType.Panorama) &&
                            Boolean(imageUriOf(src!, serverUrl)),
                    );
                const source = explicitSource ?? incomingSource;
                if (source) {
                    const ratioValue =
                        typeof meta.requestRatio === "string"
                            ? meta.requestRatio
                            : typeof meta.size === "string" && meta.size !== "auto"
                              ? meta.size
                              : undefined;
                    const resolutionValue =
                        meta.requestResolution === "1k" || meta.requestResolution === "2k" || meta.requestResolution === "4k"
                            ? meta.requestResolution
                            : undefined;
                    void generateImageFromSource(source, text, node.title, {
                        ratio: ratioValue,
                        resolution: resolutionValue,
                        targetNodeId: node.id,
                        n: 1,
                    });
                    return;
                }
            }
            const nodeModel = nodeModelFor(node);
            let model = nodeModel.model;
            if (kind === "image" && /^jimeng/i.test(model) && fitKey) {
                model = imageModel || prefImageModel || model;
            }
            const isVideo = kind === "video";
            void runTask(node.id, kind, text, {
                ratio: "自动",
                duration: typeof meta.seconds === "string" ? meta.seconds : "5s",
                count: Math.max(1, Number(meta.count ?? 1) || 1),
                model,
                quality: isVideo
                    ? typeof meta.vquality === "string"
                        ? meta.vquality
                        : "720p"
                    : typeof meta.quality === "string"
                      ? meta.quality
                      : undefined,
                size: typeof meta.size === "string" ? meta.size : undefined,
                format: typeof meta.format === "string" ? meta.format : undefined,
            });
        },
        [connections, fitKey, generateImageFromSource, imageModel, nodeModelFor, nodes, prefImageModel, runTask, serverUrl],
    );
    const applyAgentTool = useCallback(
        async (tool: AgentTool) => {
            const spot = nextSpot(project?.nodes ?? []);
            if (tool.tool === "insert_text") {
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        {
                            id: uid("text"),
                            type: CanvasNodeType.Text,
                            title: (tool.title ?? "Agent 文本").slice(0, 24),
                            position: spot,
                            width: 220,
                            height: 110,
                            metadata: { status: "idle", content: tool.content ?? "" },
                        },
                    ],
                }));
                centerOn(spot, { w: 220, h: 110 });
                return;
            }
            if (tool.tool === "attach_image" && tool.uri) {
                let storedUri = tool.uri;
                let storageKey: string | undefined;
                if (token && /^(data:|file:)/i.test(tool.uri)) {
                    const key = await uploadFileToServer(serverUrl, token, tool.uri, `drama-${Date.now()}`);
                    if (key) {
                        storageKey = key;
                        storedUri = storageUrl(serverUrl, key) || tool.uri;
                    }
                }
                const existing = tool.assetKey
                    ? (project?.nodes ?? []).find((n) => n.metadata?.assetKey === tool.assetKey)
                    : undefined;
                if (existing) {
                    patch((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                            n.id === existing.id
                                ? {
                                      ...n,
                                      title: (tool.title ?? n.title).slice(0, 24),
                                      metadata: {
                                          ...n.metadata,
                                          status: "success",
                                          prompt: tool.prompt ?? n.metadata?.prompt,
                                          references: [storedUri],
                                          storageKey: storageKey ?? n.metadata?.storageKey,
                                          source: "drama",
                                          assetKey: tool.assetKey,
                                      },
                                  }
                                : n,
                        ),
                    }));
                    centerOn(existing.position);
                    return;
                }
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        {
                            id: uid("image"),
                            type: CanvasNodeType.Image,
                            title: (tool.title ?? "短剧图片").slice(0, 24),
                            position: spot,
                            width: 150,
                            height: 168,
                            metadata: {
                                status: "success",
                                prompt: tool.prompt,
                                references: [storedUri],
                                storageKey,
                                source: "drama",
                                assetKey: tool.assetKey,
                            },
                        },
                    ],
                }));
                centerOn(spot);
                return;
            }
            if (tool.tool === "attach_video" && tool.uri) {
                const videoUri = tool.uri;
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        {
                            id: uid("video"),
                            type: CanvasNodeType.Video,
                            title: (tool.title ?? "短剧视频").slice(0, 24),
                            position: spot,
                            width: 220,
                            height: 390,
                            metadata: {
                                status: "success",
                                prompt: tool.prompt,
                                content: videoUri,
                                references: [videoUri],
                            },
                        },
                    ],
                }));
                centerOn(spot);
                return;
            }
            if (tool.tool === "insert_image") {
                if (!fitKey) throw new Error("没填 GouGouAPI 令牌");
                const items = await generateImages({
                    fitBaseUrl,
                    fitKey,
                    prompt: tool.prompt ?? tool.content ?? "",
                    model: imageModel,
                    size: "1024x1024",
                    n: 1,
                });
                const item = items[0];
                const uri = item && item.b64_json ? "data:image/png;base64," + item.b64_json : item && item.url;
                if (!uri) throw new Error("接口没返回图片");
                patch((prev) => ({
                    ...prev,
                    nodes: [
                        ...prev.nodes,
                        {
                            id: uid("image"),
                            type: CanvasNodeType.Image,
                            title: (tool.title ?? "Agent 图片").slice(0, 24),
                            position: spot,
                            width: 150,
                            height: 168,
                            metadata: { status: "success", prompt: tool.prompt, references: [uri], model: imageModel },
                        },
                    ],
                }));
                centerOn(spot);
            }
        },
        [centerOn, fitBaseUrl, fitKey, imageModel, patch, project?.nodes, serverUrl, token],
    );
    const polish = useCallback(async () => {
        if (!promptText.trim()) {
            h.warn();
            Alert.alert("先写点内容", "写一句大概想法再点优化。");
            return;
        }
        if (!textBaseUrl || !textKey) {
            h.warn();
            Alert.alert("还没填文本接口", "设置里填上文本 API 与 Key。");
            return;
        }
        setPolishing(true);
        try {
            const reply = await chatCompletion({
                fitBaseUrl: textBaseUrl,
                fitKey: textKey,
                model: textModel || prefTextModel || "gpt-4o-mini",
                messages: [
                    { role: "system", content: "你是图片提示词工程师。把用户的中文想法改写成一条更具体、可出图的中文提示词，只输出提示词本身。" },
                    { role: "user", content: promptText },
                ],
            });
            if (reply.trim()) setPromptText(reply.trim());
            h.success();
        } catch (e) {
            Alert.alert("优化失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setPolishing(false);
        }
    }, [h, prefTextModel, promptText, textBaseUrl, textKey, textModel]);

    const references = useMemo(
        () =>
            nodes
                .filter((n) => imageUriOf(n, serverUrl))
                .slice(0, 6)
                .map((n, i) => ({ id: n.id, uri: imageUriOf(n, serverUrl), label: `图片 ${i + 1}` })),
        [nodes, serverUrl],
    );

    if (loading) {
        return (
            <View style={styles.center}>
                <ActivityIndicator color={c.accent} />
                <Text style={styles.dim}>正在加载画布…</Text>
            </View>
        );
    }
    if (error || !project) {
        return (
            <View style={styles.center}>
                <Text style={styles.title}>打不开这张画布</Text>
                <Text style={styles.dim}>{error ?? "未知原因"}</Text>
            </View>
        );
    }

    const editorNode = nodes.find((n) => n.id === editorId) ?? null;
    const bgGap = Math.max(1, BACKGROUND_GRID_WORLD * vp.k);
    const bgDotRadius = vp.k < 0.12 ? BACKGROUND_DOT_SCREEN_RADIUS_FAR : BACKGROUND_DOT_SCREEN_RADIUS;
    const bgOffsetX = ((vp.tx % bgGap) + bgGap) % bgGap;
    const bgOffsetY = ((vp.ty % bgGap) + bgGap) % bgGap;
    // 在 tile 内移动点/线的位置实现平移；不依赖 RN SVG 的 Pattern x/y 或 patternTransform
    const bgDotCx = (bgOffsetX + bgGap / 2) % bgGap;
    const bgDotCy = (bgOffsetY + bgGap / 2) % bgGap;
    const bgLineX = bgOffsetX % bgGap;
    const bgLineY = bgOffsetY % bgGap;

    return (
        <View style={{ flex: 1 }}>
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
                        <View style={[styles.topBar, { paddingTop: insets.top + gap.sm }]}>
                <Pressable style={styles.barBtn} onPress={() => { h.tap(); setSideOpen((v) => !v); }} hitSlop={8}>
                    {sideOpen ? (
                        <PanelLeftClose size={17} color={c.text} strokeWidth={1.9} />
                    ) : (
                        <PanelLeftOpen size={17} color={c.text} strokeWidth={1.9} />
                    )}
                </Pressable>
                <Pressable style={styles.barBtn} onPress={() => { h.tap(); setMenuOpen(true); }} hitSlop={8}>
                    <Menu size={19} color={c.text} strokeWidth={1.9} />
                </Pressable>
                <Pressable style={styles.titleChip} onPress={() => { h.select(); setTitleOpen(true); }}>
                    <Text style={styles.titleText} numberOfLines={1}>
                        {project.title || "未命名项目"}
                    </Text>
                    <Text style={styles.chev}>⌄</Text>
                </Pressable>
                <View style={{ flex: 1 }} />
                <Pressable style={styles.barBtn} onPress={() => { h.tap(); arrange(); }} hitSlop={8}>
                    <LayoutGrid size={17} color={c.textDim} strokeWidth={1.9} />
                </Pressable>
                <Pressable style={styles.barBtn} onPress={() => { h.select(); toggleTheme(); }} hitSlop={8}>
                    {isDark ? <Sun size={17} color={c.textDim} strokeWidth={1.9} /> : <Moon size={17} color={c.textDim} strokeWidth={1.9} />}
                </Pressable>
                <Pressable style={styles.agentBtn} onPress={() => { h.tap(); setAgentOpen(true); }} hitSlop={8}>
                    <Bot size={16} color={c.accentText} strokeWidth={2} />
                    <Text style={styles.agentBtnText}>Agent</Text>
                </Pressable>
            </View>

<View style={styles.body}>
            {sideOpen ? (
                <CanvasSidePanel
                    nodes={nodes}
                    selectedIds={selectedIds}
                    width={sideWidth}
                    onResize={resizeSide}
                    onResizeEnd={endSideResize}
                    resolveImage={(n) => imageUriOf(n, serverUrl)}
                    onLocate={(nodeId) => {
                        const n = nodes.find((x) => x.id === nodeId);
                        if (!n) return;
                        setSelectedIds([nodeId]);
                        setPanelNodeId(null);
                        setVp((prev) => ({ tx: -n.position.x * prev.k + 120, ty: -n.position.y * prev.k + 220, k: prev.k }));
                    }}
                    onInsertAsset={(uri, title) => {
                        const spot = nextSpot(project?.nodes ?? []);
                        patch((prev) => ({
                            ...prev,
                            nodes: [
                                ...prev.nodes,
                                {
                                    id: uid("image"),
                                    type: CanvasNodeType.Image,
                                    title: title.slice(0, 20) || "素材",
                                    position: spot,
                                    width: 150,
                                    height: 168,
                                    metadata: { status: "success", content: uri, references: [uri], source: "library" },
                                },
                            ],
                        }));
                        h.success();
                    }}
                    onInsertPrompt={(t) => setPromptText(t)}
                    onClose={() => setSideOpen(false)}
                />
            ) : null}
            <View style={styles.canvasLayer}>
            <View
                ref={stageRef}
                style={styles.stage}
                {...stagePan.panHandlers}
                onLayout={(e) => {
                    const { width, height } = e.nativeEvent.layout;
                    stageSizeRef.current = { w: width, h: height };
                    setStageSize({ w: width, h: height });
                    stageRef.current?.measureInWindow((x, y) => {
                        stageOrigin.current = { x, y };
                    });
                }}
            >
                {(moveMode || temporaryPan) && !sideOpen ? (
                    <View style={styles.modeHint} pointerEvents="none">
                        <Text style={styles.modeHintText}>
                            {temporaryPan ? "✥ 临时抓手 · 松开回到选择" : "✥ 抓手模式 · 按住拖动平移"}
                        </Text>
                    </View>
                ) : null}
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Defs>
                        {background === "dots" ? (
                            <Pattern
                                id="bg"
                                width={bgGap}
                                height={bgGap}
                                patternUnits="userSpaceOnUse"
                                patternContentUnits="userSpaceOnUse"
                            >
                                <Circle cx={bgDotCx} cy={bgDotCy} r={bgDotRadius} fill={c.dot} />
                            </Pattern>
                        ) : background === "grid" ? (
                            <Pattern
                                id="bg"
                                width={bgGap}
                                height={bgGap}
                                patternUnits="userSpaceOnUse"
                                patternContentUnits="userSpaceOnUse"
                            >
                                <Path
                                    d={`M ${bgLineX} 0 L ${bgLineX} ${bgGap} M 0 ${bgLineY} L ${bgGap} ${bgLineY}`}
                                    stroke={c.dot}
                                    strokeWidth={1}
                                    fill="none"
                                    opacity={0.45}
                                />
                            </Pattern>
                        ) : (
                            <Pattern id="bg" width={4} height={4} patternUnits="userSpaceOnUse">
                                <Rect width={4} height={4} fill="transparent" />
                            </Pattern>
                        )}
                    </Defs>
                    {background !== "blank" ? <Rect width="100%" height="100%" fill="url(#bg)" /> : null}

                    {!hideConnections
                        ? connections.map((cc) => {
                              // 官方锚点：源节点右边缘中点 → 目标节点左边缘中点，多条入边自然汇聚到同一点
                              const a = edgeAnchor(cc.fromNodeId, "right");
                              const b = edgeAnchor(cc.toNodeId, "left");
                              if (!a || !b) return null;
                              const x1 = a.x * vp.k + vp.tx;
                              const y1 = a.y * vp.k + vp.ty;
                              const x2 = b.x * vp.k + vp.tx;
                              const y2 = b.y * vp.k + vp.ty;
                              const dx = Math.max(36, Math.abs(x2 - x1) * 0.55);
                              const active = selectedSet.has(cc.fromNodeId) || selectedSet.has(cc.toNodeId);
                              const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                              return (
                                  <Fragment key={cc.id}>
                                      {/* 加宽的透明路径给点按留出手指命中区，点一下可删边 */}
                                      <Path d={d} stroke="transparent" strokeWidth={18} fill="none" onPress={() => removeConnection(cc.id)} />
                                      <Path d={d} stroke={active ? c.accent : c.edge} strokeWidth={active ? 2 : 1.4} fill="none" />
                                  </Fragment>
                              );
                          })
                        : null}

                    {linkDrag
                        ? (() => {
                              // 和实际连线同一套贝塞尔规则，拖的时候就能看出连上去是什么形状
                              const x1 = linkDrag.x1;
                              const y1 = linkDrag.y1;
                              const x2 = linkDrag.x;
                              const y2 = linkDrag.y;
                              const bend = Math.max(36, Math.abs(x2 - x1) * 0.55);
                              const d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
                              return (
                                  <>
                                      <Path d={d} stroke={c.accent} strokeWidth={2} fill="none" strokeDasharray="6 4" />
                                      <Circle cx={x2} cy={y2} r={5} fill={c.accent} />
                                  </>
                              );
                          })()
                        : null}
                    {guides.x !== null ? (
                        <Line
                            x1={guides.x * vp.k + vp.tx}
                            y1={0}
                            x2={guides.x * vp.k + vp.tx}
                            y2={4000}
                            stroke={c.accent}
                            strokeWidth={1}
                            strokeDasharray="4 4"
                        />
                    ) : null}
                    {guides.y !== null ? (
                        <Line
                            x1={0}
                            y1={guides.y * vp.k + vp.ty}
                            x2={4000}
                            y2={guides.y * vp.k + vp.ty}
                            stroke={c.accent}
                            strokeWidth={1}
                            strokeDasharray="4 4"
                        />
                    ) : null}
                </Svg>

                {nodes.map((node) => {
                    const left = node.position.x * vp.k + vp.tx;
                    const top = node.position.y * vp.k + vp.ty;
                    return (
                        <NodeCard
                            key={node.id}
                            node={node}
                            uri={imageUriOf(node, serverUrl)}
                            videoUri={node.type === CanvasNodeType.Video ? mediaUriOf(node, serverUrl) : null}
                            screen={{ left, top, width: node.width * vp.k, height: node.height * vp.k }}
                            selected={selectedSet.has(node.id)}
                            multi={selectedSet.size > 1}
                            scale={vp.k}
                            selection={selectedSet}
                            allPositions={allPositionsForDrag}
                            onSelect={() => {
                                if (linkAnchor) {
                                    finishLink(node.id);
                                    return;
                                }
                                setSelectedIds([node.id]);
                                setBoardPop(null);
                                setPanelNodeId(
                                    node.type === CanvasNodeType.Text ||
                                        node.type === CanvasNodeType.Group ||
                                        node.type === CanvasNodeType.Director
                                        ? null
                                        : node.id,
                                );
                            }}
                            onOpen={() => setEditorId(node.id)}
                            onOpenViewer={() => setViewerId(node.id)}
                            onLongPress={(e) => {
                                setSelectedIds([node.id]);
                                h.longPress();
                                setCtxMenu({ nodeId: node.id, x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });
                            }}
                            onOpenDirector={() => router.push(`/director?id=${project.id}&node=${node.id}`)}
                            onDragStart={() => startDrag(node.id)}
                            onDragMove={(dx, dy, positions) => moveSelection(node.id, dx, dy, positions)}
                            onDragEnd={endMove}
                            onResize={(w, hh, position) => resizeNode(node.id, w, hh, position)}
                            onResizeEnd={endMove}
                            linkAnchorId={linkAnchor?.id ?? null}
                            linkAnchorSide={linkAnchor?.side ?? null}
                            linkTargetable={linkCandidates.left.has(node.id)}
                            linkSourceable={linkCandidates.right.has(node.id)}
                            onLinkStart={startLink}
                            onLinkEnd={finishLink}
                            onLinkDragStart={(px, py, side) => startLinkDrag(node.id, px, py, side)}
                            onLinkDragMove={moveLinkDrag}
                            onLinkDragEnd={endLinkDrag}
                        />
                    );
                })}

                {box ? (
                    <View
                        pointerEvents="none"
                        style={{
                            position: "absolute",
                            left: Math.min(box.x1, box.x2),
                            top: Math.min(box.y1, box.y2),
                            width: Math.abs(box.x2 - box.x1),
                            height: Math.abs(box.y2 - box.y1),
                            borderWidth: 1,
                            borderColor: c.accent,
                            backgroundColor: c.accentSoft,
                        }}
                    />
                ) : null}

                <View style={[styles.zoomWrap, sideOpen ? { left: sideWidth + 12 } : null]}>
                    <Pressable
                        style={styles.zoomIconBtn}
                        onPress={() => {
                            h.tap();
                            setMiniMapOpen((v) => !v);
                        }}
                        hitSlop={6}
                    >
                        <Text style={[styles.zoomIconText, miniMapOpen ? { color: c.accent } : null]}>▦</Text>
                    </Pressable>
                    <Pressable
                        style={styles.zoomIconBtn}
                        onPress={() => {
                            h.tap();
                            resetView();
                        }}
                        hitSlop={6}
                    >
                        <Text style={styles.zoomIconText}>◎</Text>
                    </Pressable>
                    <Slider
                        style={{ width: 84, height: 24 }}
                        minimumValue={MIN_ZOOM}
                        maximumValue={MAX_ZOOM}
                        value={vp.k}
                        onValueChange={setZoomAtCenter}
                        minimumTrackTintColor={c.accent}
                        maximumTrackTintColor={c.border}
                        thumbTintColor={c.accent}
                    />
                    <Text style={styles.zoomPct}>{Math.round(vp.k * 100)}%</Text>
                    <Pressable
                        style={styles.zoomIconBtn}
                        onPress={() => {
                            h.tap();
                            setGestureHelpOpen(true);
                        }}
                        hitSlop={6}
                    >
                        <Info size={14} color={c.textDim} strokeWidth={2} />
                    </Pressable>
                </View>
                {ctxMenu ? (
                    <View style={styles.ctxScrim} onStartShouldSetResponder={() => true} onResponderRelease={() => setCtxMenu(null)}>
                        <View
                            style={[
                                styles.ctxMenu,
                                {
                                    left: Math.max(8, Math.min(ctxMenu.x, stageSize.w - 176)),
                                    top: Math.max(8, Math.min(ctxMenu.y, stageSize.h - 132)),
                                },
                            ]}
                        >
                            <Pressable
                                style={styles.ctxItem}
                                onPress={() => {
                                    duplicateNode(ctxMenu.nodeId, false);
                                    setCtxMenu(null);
                                }}
                            >
                                <Plus size={15} color={c.text} strokeWidth={2} />
                                <Text style={styles.ctxText}>复制</Text>
                            </Pressable>
                            <Pressable
                                style={styles.ctxItem}
                                onPress={() => {
                                    duplicateNode(ctxMenu.nodeId, true);
                                    setCtxMenu(null);
                                }}
                            >
                                <Plus size={15} color={c.text} strokeWidth={2} />
                                <Text style={styles.ctxText}>复制生成配置</Text>
                            </Pressable>
                            <Pressable
                                style={styles.ctxItem}
                                onPress={() => {
                                    setDisconnectNodeId(ctxMenu.nodeId);
                                    setDisconnectPicked([]);
                                    setDisconnectMode("list");
                                    setDisconnectOpen(true);
                                    setCtxMenu(null);
                                }}
                            >
                                <Scissors size={15} color={c.text} strokeWidth={2} />
                                <Text style={styles.ctxText}>断开引用</Text>
                            </Pressable>
                            <Pressable
                                style={styles.ctxItem}
                                onPress={() => {
                                    deleteNodeById(ctxMenu.nodeId);
                                    setCtxMenu(null);
                                }}
                            >
                                <Trash2 size={15} color={c.danger} strokeWidth={2} />
                                <Text style={[styles.ctxText, { color: c.danger }]}>删除</Text>
                            </Pressable>
                        </View>
                    </View>
                ) : null}

                {miniMapOpen && minimap ? (
                    <View style={styles.miniWrap}>
                        <View
                            ref={minimapViewRef}
                            style={[styles.miniMap, { width: minimap.width, height: minimap.height }]}
                            onLayout={() => {
                                minimapViewRef.current?.measureInWindow((x, y) => {
                                    minimapOrigin.current = { x, y };
                                });
                            }}
                            {...minimapPan.panHandlers}
                        >
                            <Svg width={minimap.width} height={minimap.height}>
                                {nodes.map((n) => (
                                    <Rect
                                        key={n.id}
                                        x={(n.position.x - minimap.minX) * minimap.scale + minimap.offsetX}
                                        y={(n.position.y - minimap.minY) * minimap.scale + minimap.offsetY}
                                        width={Math.max(2, n.width * minimap.scale)}
                                        height={Math.max(2, n.height * minimap.scale)}
                                        rx={1.5}
                                        fill={selectedSet.has(n.id) ? c.accent : minimapNodeColor(n.type, c.textDim)}
                                        opacity={selectedSet.has(n.id) ? 1 : 0.8}
                                    />
                                ))}
                                <Rect
                                    x={minimap.view.x}
                                    y={minimap.view.y}
                                    width={Math.max(6, minimap.view.w)}
                                    height={Math.max(6, minimap.view.h)}
                                    stroke={c.info}
                                    strokeWidth={1.2}
                                    fill={c.accentSoft}
                                />
                            </Svg>
                        </View>
                    </View>
                ) : null}
                {selectedIds.length > 1
                    ? (() => {
                          const picked = nodes.filter((n) => selectedSet.has(n.id));
                          if (!picked.length) return null;
                          const minX = Math.min(...picked.map((n) => n.position.x));
                          const minY = Math.min(...picked.map((n) => n.position.y));
                          const maxX = Math.max(...picked.map((n) => n.position.x + n.width));
                          const maxY = Math.max(...picked.map((n) => n.position.y + n.height));
                          return (
                              <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                                  <Rect
                                      x={minX * vp.k + vp.tx - 8}
                                      y={minY * vp.k + vp.ty - 8}
                                      width={(maxX - minX) * vp.k + 16}
                                      height={(maxY - minY) * vp.k + 16}
                                      stroke={c.info}
                                      strokeWidth={1.5}
                                      strokeDasharray="6 4"
                                      fill="none"
                                  />
                              </Svg>
                          );
                      })()
                    : null}
                {nodes.length === 0 ? (
                    <View pointerEvents="none" style={styles.emptyOverlay}>
                        <Text style={styles.emptyTitle}>空画布</Text>
                        <Text style={styles.emptyText}>底栏「图片 / 视频 / 文本」加节点，单指拖动平移，长按空白框选</Text>
                    </View>
                ) : null}
                {linkAnchor ? (
                    <View pointerEvents="none" style={styles.linkHint}>
                        <Text style={styles.linkHintText}>
                            点击你要连接的节点完成连线，点空白取消
                        </Text>
                    </View>
                ) : null}
            </View>
                {nodeCreateMenu
                    ? (() => {
                          const mm = nodeCreateMenu;
                          const left = Math.min(Math.max(8, mm.screenX), Math.max(8, stageSize.w - 296));
                          const top = Math.min(Math.max(8, mm.screenY), Math.max(8, stageSize.h - 420));
                          const world = { x: mm.worldX, y: mm.worldY };
                          const rows: { key: string; title?: string; desc?: string; icon?: ReactNode; section?: string; onPress?: () => void }[] = [
                              { key: "text", title: "文本生成", desc: "脚本、广告词、品牌文案", icon: <AlignJustify size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Text, world) },
                              { key: "image", title: "图片生成", icon: <ImageIcon size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Image, world) },
                              { key: "video", title: "视频生成", icon: <VideoIcon size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Video, world) },
                              { key: "audio", title: "音频参考", icon: <Music size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Audio, world) },
                              { key: "panorama", title: "全景图", desc: "文生全景、图生全景", icon: <Globe2 size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Panorama, world) },
                              { key: "director", title: "3D 导演台", desc: "3D场景、角色、机位", icon: <Layers3 size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Director, world) },
                              { key: "config", title: "配置节点", desc: "模型、尺寸、数量和输入顺序", icon: <Settings2 size={20} color={c.textDim} strokeWidth={1.9} />, onPress: () => addNodeAt(CanvasNodeType.Config, world) },
                              { key: "section-assets", section: "添加资源" },
                              {
                                  key: "upload",
                                  title: "上传",
                                  desc: "图片、视频或音频",
                                  icon: <Upload size={20} color={c.textDim} strokeWidth={1.9} />,
                                  onPress: () => {
                                      setNodeCreateMenu(null);
                                      Alert.alert("上传", "选择要上传的类型", [
                                          { text: "图片", onPress: () => void uploadAsset("image", undefined, world) },
                                          { text: "视频", onPress: () => void uploadAsset("video", undefined, world) },
                                          { text: "音频", onPress: () => void uploadAsset("audio", undefined, world) },
                                          { text: "取消", style: "cancel" },
                                      ]);
                                  },
                              },
                              {
                                  key: "library",
                                  title: "从素材库选择",
                                  desc: "文本、图片或视频",
                                  icon: <Images size={20} color={c.textDim} strokeWidth={1.9} />,
                                  onPress: () => {
                                      setNodeCreateMenu(null);
                                      router.push({ pathname: "/library", params: { tab: "library", canvasId: id } });
                                  },
                              },
                          ];
                          return (
                              <>
                                  <Pressable
                                      style={[StyleSheet.absoluteFill, { zIndex: 110 }]}
                                      onPress={() => setNodeCreateMenu(null)}
                                      onStartShouldSetResponder={() => true}
                                  />
                                  <View
                                      style={[
                                          styles.nodeCreateMenu,
                                          { left, top, maxHeight: Math.max(240, stageSize.h - top - 8) },
                                      ]}
                                  >
                                      <View style={styles.nodeCreateHead}>
                                          <Text style={styles.nodeCreateTitle}>添加节点</Text>
                                          <Pressable onPress={() => setNodeCreateMenu(null)} hitSlop={8}>
                                              <X size={16} color={c.textDim} strokeWidth={2} />
                                          </Pressable>
                                      </View>
                                      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                                          {rows.map((row) =>
                                              row.section ? (
                                                  <Text key={row.key} style={styles.nodeCreateSection}>
                                                      {row.section}
                                                  </Text>
                                              ) : (
                                                  <Pressable key={row.key} style={styles.nodeCreateRow} onPress={row.onPress}>
                                                      <View style={styles.nodeCreateIcon}>{row.icon}</View>
                                                      <View style={{ flex: 1, minWidth: 0 }}>
                                                          <Text style={styles.nodeCreateRowTitle}>{row.title}</Text>
                                                          {row.desc ? (
                                                              <Text style={styles.nodeCreateRowDesc} numberOfLines={1}>
                                                                  {row.desc}
                                                              </Text>
                                                          ) : null}
                                                      </View>
                                                  </Pressable>
                                              ),
                                          )}
                                      </ScrollView>
                                  </View>
                              </>
                          );
                      })()
                    : null}
                {(() => {
                    // 选中节点就显示工具条；只有正在选择模型/图像设置/摄像机参数（面板内弹出选项）时
                    // 临时收起，选完或关闭选项后自动恢复；重叠部分由输入面板盖在最上层。
                    if (boardPop !== null) return null;
                    if (selectedIds.length !== 1) return null;
                    const n = nodes.find((x) => x.id === selectedIds[0]);
                    if (!n) return null;
                    const meta = n.metadata ?? {};
                    const isImageType = n.type === CanvasNodeType.Image;
                    const isPanorama = n.type === CanvasNodeType.Panorama;
                    const isImageNode = isImageType || isPanorama;
                    const hasImage = isImageNode && Boolean(imageUriOf(n, serverUrl));
                    const isVideo = n.type === CanvasNodeType.Video;
                    const hasVideo = isVideo && Boolean(mediaUriOf(n, serverUrl));
                    const isAudio = n.type === CanvasNodeType.Audio;
                    const hasAudio = isAudio && Boolean(mediaUriOf(n, serverUrl));
                    const isText = n.type === CanvasNodeType.Text;
                    const isConfig = n.type === CanvasNodeType.Config;
                    const canOpenDialog = isText || hasImage || hasVideo;
                    const storedOnServer = typeof meta.storageKey === "string" && meta.storageKey.startsWith("server:");
                    const quickConfig = isPanorama ? panoramaQuickConfig : imageQuickConfig;
                    const quickSet = new Set(quickConfig.ids);
                    const entries: { tool: NodeTool; quickId?: ImageQuickToolId; always?: boolean }[] = [];
                    const addTool = (tool: NodeTool, quickId?: ImageQuickToolId, always = false) => {
                        entries.push({ tool, quickId, always });
                    };

                    addTool(
                        {
                            key: "info",
                            label: "信息",
                            icon: <Info size={15} color={c.text} strokeWidth={2} />,
                            onPress: () =>
                                Alert.alert(
                                    n.title || "节点",
                                    `${NODE_LABEL[n.type]} · ${Math.round(n.width)}×${Math.round(n.height)}\n状态：${meta.status ?? "idle"}` +
                                        (meta.prompt ? `\n提示词：${String(meta.prompt).slice(0, 400)}` : ""),
                                ),
                        },
                        "info",
                    );
                    addTool(
                        {
                            key: "delete",
                            label: "删除",
                            danger: true,
                            icon: <Trash2 size={15} color={c.danger} strokeWidth={2} />,
                            onPress: () => deleteNodeById(n.id),
                        },
                        "delete",
                    );
                    if (meta.status === "error") {
                        addTool(
                            // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                            {
                                key: "retry",
                                label: "重试",
                                icon: <RefreshCw size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => retryNode(n),
                            },
                            undefined,
                            true,
                        );
                    }
                    if (hasImage || hasVideo || isText) {
                        addTool(
                            {
                                key: "saveAsset",
                                label: "存素材",
                                icon: <FolderPlus size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void saveNodeAsset(n),
                            },
                            "saveAsset",
                        );
                    }
                    if ((hasVideo || hasAudio) && !storedOnServer) {
                        addTool(
                            {
                                key: "uploadMediaToCloud",
                                label: "上传至云存储",
                                icon: <CloudUpload size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void uploadNodeToCloud(n),
                            },
                            undefined,
                            true,
                        );
                    }
                    if (hasImage && !storedOnServer) {
                        addTool(
                            {
                                key: "uploadImageToCloud",
                                label: "上传至云存储",
                                icon: <CloudUpload size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void uploadNodeToCloud(n),
                            },
                            undefined,
                            true,
                        );
                    }
                    if (hasVideo) {
                        addTool(
                            {
                                key: "extractAudio",
                                label: "分离音频",
                                icon: <Music2 size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void extractAudioFromNode(n),
                            },
                            undefined,
                            true,
                        );
                    }
                    if (hasAudio) {
                        addTool(
                            {
                                key: "trimAudio",
                                label: "截取",
                                icon: <Scissors size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setImageToolDialog({ kind: "trimAudio", nodeId: n.id }),
                            },
                            undefined,
                            true,
                        );
                    }
                    if (hasImage || hasVideo || hasAudio) {
                        addTool(
                            {
                                key: "download",
                                label: "下载",
                                icon: <Download size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void downloadNodeMedia(n),
                            },
                            "download",
                        );
                    }
                    if (canOpenDialog) {
                        addTool(
                            {
                                key: "edit",
                                label: "编辑",
                                icon: <MessageSquare size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setPanelNodeId((cur) => (cur === n.id ? null : n.id)),
                            },
                            "edit",
                        );
                    }
                    if (isText) {
                        // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                        addTool({
                            key: "generateImage",
                            label: "生图",
                            icon: <ImageIcon size={15} color={c.text} strokeWidth={2} />,
                            onPress: () => generateImageFromTextNode(n),
                        });
                    }
                    if (isConfig) {
                        // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                        addTool({
                            key: "batch",
                            label: "批量生成",
                            icon: <Settings2 size={15} color={c.text} strokeWidth={2} />,
                            onPress: () => void runConfigBatch(n),
                        });
                    }
                    if (isText) {
                        addTool({
                            key: "decreaseFont",
                            label: "缩小",
                            icon: <Minus size={15} color={c.text} strokeWidth={2} />,
                            onPress: () => changeFontSize(n.id, -2),
                        });
                        addTool({
                            key: "increaseFont",
                            label: "放大",
                            icon: <Plus size={15} color={c.text} strokeWidth={2} />,
                            onPress: () => changeFontSize(n.id, 2),
                        });
                    }
                    if (isImageNode && !hasImage) {
                        addTool(
                            // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                            {
                                key: "uploadImage",
                                label: isPanorama ? "上传全景" : "上传图片",
                                icon: <Upload size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void replaceNodeContent(n.id),
                            },
                            undefined,
                            true,
                        );
                    }
                    if (isVideo) {
                        // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                        addTool({
                            key: "uploadVideo",
                            label: hasVideo ? "替换视频" : "上传视频",
                            icon: <VideoIcon size={15} color={c.text} strokeWidth={2} />,
                            onPress: () => void replaceNodeContent(n.id),
                        });
                    }
                    if (isAudio) {
                        // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                        addTool({
                            key: "uploadAudio",
                            label: hasAudio ? "替换音频" : "上传音频",
                            icon: <Music size={15} color={c.text} strokeWidth={2} />,
                            onPress: () => void replaceNodeContent(n.id),
                        });
                    }
                    if (hasImage) {
                        addTool(
                            {
                                key: "copyPrompt",
                                label: "复制提示词",
                                icon: <Copy size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void copyNodePrompt(n),
                            },
                            "copyPrompt",
                        );
                        addTool(
                            {
                                key: "reversePrompt",
                                label: "反推提示词",
                                icon: <FileText size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => void reversePromptNode(n),
                            },
                            "reversePrompt",
                        );
                        if (!isPanorama) {
                            addTool(
                                // eslint-disable-next-line react-hooks/refs -- 菜单 onPress 只在点按时执行
                                {
                                    key: "replace",
                                    label: "替换图片",
                                    icon: <Upload size={15} color={c.text} strokeWidth={2} />,
                                    onPress: () => void replaceNodeContent(n.id),
                                },
                                "replace",
                            );
                        }
                        const freeRatio = Boolean(meta.freeResize);
                        addTool(
                            {
                                key: "resize",
                                label: freeRatio ? "自由比例" : "锁比例",
                                icon: freeRatio ? (
                                    <LockOpen size={15} color={c.text} strokeWidth={2} />
                                ) : (
                                    <Lock size={15} color={c.text} strokeWidth={2} />
                                ),
                                active: freeRatio,
                                onPress: () => toggleFreeResize(n.id),
                            },
                            "resize",
                        );
                        addTool(
                            {
                                key: "maskEdit",
                                label: "局部编辑",
                                icon: <Brush size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setImageToolDialog({ kind: "maskEdit", nodeId: n.id }),
                            },
                            "maskEdit",
                        );
                        addTool(
                            {
                                key: "crop",
                                label: "裁剪",
                                icon: <Scissors size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setImageToolDialog({ kind: "crop", nodeId: n.id }),
                            },
                            "crop",
                        );
                        addTool(
                            {
                                key: "split",
                                label: "切图",
                                icon: <Grid2x2 size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setImageToolDialog({ kind: "split", nodeId: n.id }),
                            },
                            "split",
                        );
                        addTool(
                            {
                                key: "upscale",
                                label: "放大",
                                icon: <ZoomIn size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setImageToolDialog({ kind: "upscale", nodeId: n.id }),
                            },
                            "upscale",
                        );
                        addTool(
                            {
                                key: "superResolve",
                                label: "超分",
                                icon: <Sparkles size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => Alert.alert("AI 超分", "这个功能在网页端暂未实现。"),
                            },
                            "superResolve",
                        );
                        addTool(
                            {
                                key: "angle",
                                label: "多角度",
                                icon: <Aperture size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setImageToolDialog({ kind: "angle", nodeId: n.id }),
                            },
                            "angle",
                        );
                        addTool(
                            {
                                key: "view",
                                label: "查看大图",
                                icon: <Maximize2 size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => setViewerId(n.id),
                            },
                            "view",
                        );
                    }
                    const batchCount =
                        Array.isArray(meta.batchRefs) && meta.batchRefs.length > 1
                            ? meta.batchRefs.length
                            : (meta.references?.length ?? 0);
                    if (batchCount > 1) {
                        addTool(
                            {
                                key: "expandBatch",
                                label: `展开批次（${batchCount} 张）`,
                                icon: <Layers3 size={15} color={c.text} strokeWidth={2} />,
                                onPress: () => expandBatch(n.id),
                            },
                            undefined,
                            true,
                        );
                    }
                    const visibleEntries = hasImage
                        ? entries.filter((entry) => entry.always || (entry.quickId ? quickSet.has(entry.quickId) : false))
                        : entries;
                    const items = visibleEntries.map((entry) => entry.tool);
                    const trailing: NodeTool | undefined = hasImage
                        ? {
                              key: "more",
                              label: "更多",
                              icon: <Ellipsis size={15} color={c.text} strokeWidth={2} />,
                              active: toolbarSettingsOpen,
                              onPress: () => setToolbarSettingsOpen(true),
                          }
                        : undefined;
                    const leading: NodeTool | undefined = hasImage
                        ? {
                              key: "smartTools",
                              label: "智能",
                              icon: <Sparkles size={15} color={c.text} strokeWidth={2} />,
                              onPress: () => setSmartToolsFor(n.id),
                          }
                        : undefined;
                    return (
                        <CanvasNodeToolbar
                            centerX={n.position.x * vp.k + vp.tx + (n.width * vp.k) / 2}
                            nodeTop={n.position.y * vp.k + vp.ty}
                            items={items}
                            showLabels={hasImage ? quickConfig.showLabels : true}
                            leading={leading}
                            trailing={trailing}
                        />
                    );
                })()}

            {panelNodeId !== null && !linkAnchor && !linkDrag
                ? (() => {
                      const n = nodes.find((x) => x.id === panelNodeId);
                      if (!n) return null;
                      if (n.type === CanvasNodeType.Director || n.type === CanvasNodeType.Group) return null;
                      // 只跟随当前面板节点的任务状态，其他节点在生成时这个按钮仍可提交
                      const panelBusy = runningNodeIds.has(n.id);
                      const isText = n.type === CanvasNodeType.Text;
                      const isVideo = n.type === CanvasNodeType.Video;
                      const isAudio = n.type === CanvasNodeType.Audio;
                      const isPanorama = n.type === CanvasNodeType.Panorama;
                      const hasContent = Boolean((n.metadata as { content?: string } | undefined)?.content);
                      const nodeModelInfo = nodeModelFor(n);
                      const nodeKind = nodeModelInfo.kind;
                      const nodeModelValue = nodeModelInfo.model;
                      const nodeModelLabel = nodeModelInfo.label;
                      const nodeModelChoices = (() => {
                          const list =
                              nodeKind === "video"
                                  ? videoOptions.map((option) => ({ value: option.value, label: option.label }))
                                  : (nodeKind === "text" ? nodeTextModels : nodeKind === "audio" ? nodeAudioModels : nodeImageModels).map(
                                        (model) => ({ value: model, label: model }),
                                    );
                          if (nodeModelValue && !list.some((item) => item.value === nodeModelValue)) {
                              list.unshift({ value: nodeModelValue, label: nodeModelLabel || nodeModelValue });
                          }
                          return list;
                      })();
                      const nodeImageQuality = typeof n.metadata?.quality === "string" ? n.metadata.quality : boardQuality;
                      const nodeImageSize = typeof n.metadata?.size === "string" ? n.metadata.size : boardSize;
                      const nodeImageCount =
                          typeof n.metadata?.count === "number" && n.metadata.count > 0 ? n.metadata.count : boardCount;
                      const nodeImageFormat = typeof n.metadata?.format === "string" ? n.metadata.format : boardFormat;
                      const nodeImageSnap16 = typeof n.metadata?.snap16 === "boolean" ? n.metadata.snap16 : boardSnap16;
                      const nodeVideoQuality = typeof n.metadata?.vquality === "string" ? n.metadata.vquality : "720p";
                      const nodeVideoSize = typeof n.metadata?.size === "string" ? n.metadata.size : "1280x720";
                      const refs = ((n.metadata as { references?: string[] } | undefined)?.references ?? []).filter(
                          (uri) => typeof uri === "string" && uri.length > 0,
                      );
                      const promptRefs = refs.map((uri, i) => ({
                          label: `图片 ${i + 1}`,
                          uri: /^(https?:|data:)/i.test(uri) ? uri : storageUrl(serverUrl, uri),
                      }));
                      const mentionMatches = promptRefs.filter((item) => {
                          const q = mentionQuery.trim().toLowerCase();
                          return !q || item.label.toLowerCase().includes(q);
                      });
                      const hasTextContent = Boolean((n.metadata as { content?: string } | undefined)?.content?.trim());
                      const promptPlaceholder = isText
                          ? hasTextContent
                              ? "请输入你想要将本段文本修改成什么"
                              : "请输入你想要生成的文本内容"
                          : isVideo
                            ? "描述要生成的视频内容"
                            : isAudio
                              ? "描述要生成的音频内容"
                              : isPanorama
                                ? "描述想生成的全景，或上传/连接图片作为参考"
                                : hasContent
                                  ? "请输入你想要把这张图修改成什么"
                                  : "描述要生成的图片内容";
                      const panelMaxHeight = Math.max(200, stageSize.h - 24);
                      const closeComposer = () => {
                          Keyboard.dismiss();
                          setBoardPop(null);
                          setComposerCollapsed(false);
                          setPanelNodeId(null);
                          h.tap();
                      };
                      return (
                          <View
                              style={[
                                  styles.promptCard,
                                  styles.nodePromptCard,
                                  { left: 8, right: 8, bottom: 8, maxHeight: panelMaxHeight },
                              ]}
                              onLayout={(e) => {
                                  panelHeightRef.current = e.nativeEvent.layout.height;
                              }}
                          >
                              <ScrollView
                                  style={{ flexShrink: 1, maxHeight: Math.max(80, panelMaxHeight - 86) }}
                                  contentContainerStyle={{ gap: gap.sm }}
                                  keyboardShouldPersistTaps="handled"
                                  showsVerticalScrollIndicator={false}
                              >
                              {boardPop === "model" ? (
                                  <View style={{ gap: 2 }}>
                                      <View style={styles.boardPopHeader}>
                                          <Text style={styles.boardPopTitle}>选择模型</Text>
                                          <Pressable onPress={() => setBoardPop(null)} hitSlop={8}>
                                              <X size={15} color={c.textDim} strokeWidth={2} />
                                          </Pressable>
                                      </View>
                                      {nodeModelChoices.map((choice) => (
                                          <Pressable
                                              key={choice.value}
                                              style={styles.boardRow}
                                              onPress={() => {
                                                  patchNodeMeta(n.id, { model: choice.value });
                                                  setBoardPop(null);
                                              }}
                                          >
                                              <Text
                                                  style={[styles.boardRowText, choice.value === nodeModelValue ? { color: c.accent } : null]}
                                                  numberOfLines={1}
                                              >
                                                  {choice.label}
                                              </Text>
                                              {choice.value === nodeModelValue ? <Text style={{ color: c.accent }}>✓</Text> : null}
                                          </Pressable>
                                      ))}
                                  </View>
                              ) : boardPop === "settings" ? (
                                  <View style={{ gap: 10 }}>
                                      <View style={styles.boardPopHeader}>
                                          <Text style={styles.boardPopTitle}>{isVideo ? "视频设置" : "图像设置"}</Text>
                                          <Pressable onPress={() => setBoardPop(null)} hitSlop={8}>
                                              <X size={15} color={c.textDim} strokeWidth={2} />
                                          </Pressable>
                                      </View>
                                      {nodeKind === "video" ? (
                                          <VideoSettingsContent
                                              quality={nodeVideoQuality}
                                              size={nodeVideoSize}
                                              onQuality={(v) => patchNodeMeta(n.id, { vquality: v })}
                                              onSize={(v) => {
                                                  patchNodeMeta(n.id, { size: v });
                                                  resizeNodeToAspect(n.id, aspectFromSetting(v));
                                              }}
                                          />
                                      ) : nodeKind === "image" || nodeKind === "panorama" ? (
                                          <ImageSettingsContent
                                              quality={nodeImageQuality}
                                              size={nodeImageSize}
                                              count={nodeImageCount}
                                              format={nodeImageFormat}
                                              snap16={nodeImageSnap16}
                                              showSize={!isPanorama}
                                              showCount={!isVideo && !isAudio}
                                              onQuality={(v) => patchNodeMeta(n.id, { quality: v })}
                                              onSize={(v) => {
                                                  patchNodeMeta(n.id, { size: v });
                                                  resizeNodeToAspect(n.id, aspectFromSetting(v));
                                              }}
                                              onCount={(v) => patchNodeMeta(n.id, { count: v })}
                                              onFormat={(v) => patchNodeMeta(n.id, { format: v })}
                                              onSnap16={(v) => patchNodeMeta(n.id, { snap16: v })}
                                          />
                                      ) : null}
                                  </View>
                              ) : boardPop === "camera" ? (
                                  <View style={{ gap: gap.sm }}>
                                      <View style={styles.boardPopHeader}>
                                          <Text style={styles.boardPopTitle}>摄像机参数</Text>
                                          <Pressable onPress={() => setBoardPop(null)} hitSlop={8}>
                                              <X size={15} color={c.textDim} strokeWidth={2} />
                                          </Pressable>
                                      </View>
                                      <Text style={styles.camLabel}>相机</Text>
                                      <View style={styles.camRow}>
                                          {CAMERAS.map((v) => (
                                              <Chip
                                                  key={v}
                                                  label={v}
                                                  active={((n.metadata?.cameraControl as { camera?: string } | undefined)?.camera ?? "") === v}
                                                  onPress={() => setCameraControl(n.id, { enabled: true, camera: v })}
                                              />
                                          ))}
                                      </View>
                                      <Text style={styles.camLabel}>镜头</Text>
                                      <View style={styles.camRow}>
                                          {LENSES.map((v) => (
                                              <Chip
                                                  key={v}
                                                  label={v}
                                                  active={((n.metadata?.cameraControl as { lens?: string } | undefined)?.lens ?? "") === v}
                                                  onPress={() => setCameraControl(n.id, { enabled: true, lens: v })}
                                              />
                                          ))}
                                      </View>
                                      <Text style={styles.camLabel}>焦距</Text>
                                      <View style={styles.camRow}>
                                          {[24, 35, 50, 85].map((v) => (
                                              <Chip
                                                  key={v}
                                                  label={`${v}mm`}
                                                  active={Number((n.metadata?.cameraControl as { focalLength?: number } | undefined)?.focalLength) === v}
                                                  onPress={() => setCameraControl(n.id, { enabled: true, focalLength: v })}
                                              />
                                          ))}
                                      </View>
                                      <Text style={styles.camLabel}>光圈</Text>
                                      <View style={styles.camRow}>
                                          {APERTURES.map((v) => (
                                              <Chip
                                                  key={v}
                                                  label={`f/${v}`}
                                                  active={String((n.metadata?.cameraControl as { aperture?: number } | undefined)?.aperture ?? "") === v}
                                                  onPress={() => setCameraControl(n.id, { enabled: true, aperture: Number(v) })}
                                              />
                                          ))}
                                      </View>
                                      <Text style={styles.camHint}>{cameraHint(n.metadata) || "还没选参数"}</Text>
                                      <Button title="清除摄像机参数" variant="ghost" onPress={() => setCameraControl(n.id, null)} />
                                  </View>
                              ) : composerCollapsed ? (
                                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                      <Pressable
                                          style={[styles.promptCollapsedRow, { flex: 1 }]}
                                          onPress={() => setComposerCollapsed(false)}
                                          hitSlop={6}
                                      >
                                          <Text
                                              style={[styles.promptCollapsedText, { color: promptText.trim() ? c.text : c.textDim }]}
                                              numberOfLines={1}
                                          >
                                              {promptText.trim() || promptPlaceholder}
                                          </Text>
                                          <Text style={{ color: c.accent, fontSize: font.xs }}>展开</Text>
                                      </Pressable>
                                      <Pressable onPress={closeComposer} hitSlop={10}>
                                          <X size={15} color={c.textDim} strokeWidth={2} />
                                      </Pressable>
                                  </View>
                              ) : (
                                  <>
                              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                                  <Text style={styles.promptRefLabel}>参考内容</Text>
                                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                                      <Pressable
                                          onPress={() => {
                                              Keyboard.dismiss();
                                              setComposerCollapsed(true);
                                              h.tap();
                                          }}
                                          hitSlop={8}
                                      >
                                          <Text style={{ color: c.textDim, fontSize: font.xs }}>收起</Text>
                                      </Pressable>
                                      <Pressable onPress={closeComposer} hitSlop={10}>
                                          <X size={15} color={c.textDim} strokeWidth={2} />
                                      </Pressable>
                                  </View>
                              </View>
                              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promptRefRow}>
                                  {refs.map((uri, i) => {
                                      const label = `图片 ${i + 1}`;
                                      const cited = new RegExp(`@图片\\s*${i + 1}(?!\\d)`).test(promptText);
                                      return (
                                          <View
                                              key={n.id + "-ref-" + String(i)}
                                              style={[styles.promptRefWrap, cited ? { borderColor: c.accent } : null]}
                                          >
                                              <Pressable
                                                  style={styles.promptRefPress}
                                                  onPress={() => {
                                                      // 点缩略图把 @图片 N 插进正文，编辑器里落成缩略图 + 名称 chip
                                                      // eslint-disable-next-line react-hooks/refs -- 按下缩略图才执行的引用插入
                                                      promptEditorRef.current?.insertRef(label);
                                                      h.tap();
                                                  }}
                                              >
                                                  <ExpoImage
                                                      source={{ uri: promptRefs[i].uri }}
                                                      style={styles.promptRefTile}
                                                      contentFit="cover"
                                                      cachePolicy="memory-disk"
                                                  />
                                              </Pressable>
                                              <View pointerEvents="none" style={styles.promptRefIndex}>
                                                  <Text style={styles.promptRefIndexText}>@{i + 1}</Text>
                                              </View>
                                              <Pressable
                                                  style={styles.promptRefRemove}
                                                  hitSlop={8}
                                                  onPress={() => {
                                                      const nextRefs = refs.filter((_, k) => k !== i);
                                                      patch((prev) => ({
                                                          ...prev,
                                                          nodes: prev.nodes.map((item) =>
                                                              item.id === n.id
                                                                  ? { ...item, metadata: { ...item.metadata, references: nextRefs } }
                                                                  : item,
                                                          ),
                                                      }));
                                                      const num = i + 1;
                                                      setPromptText((prev) => {
                                                          const out = prev
                                                              .replace(new RegExp(`@图片\\s*${num}(?!\\d)`, "g"), "")
                                                              .replace(/@图片\s*(\d+)/g, (m, d) =>
                                                                  Number(d) > num ? `@图片 ${Number(d) - 1}` : m,
                                                              );
                                                          return out;
                                                      });
                                                      h.tap();
                                                  }}
                                              >
                                                  <X size={11} color="#ffffff" strokeWidth={2.4} />
                                              </Pressable>
                                          </View>
                                      );
                                  })}
                                  <Pressable style={styles.promptRefAddTile} onPress={() => setRefPickFor(n.id)} hitSlop={6}>
                                      <Plus size={16} color={c.textDim} strokeWidth={1.8} />
                                      <Text style={[styles.promptRefAddText, { color: c.textDim }]}>添加参考</Text>
                                  </Pressable>
                              </ScrollView>

                              <PromptChipEditor
                                  ref={promptEditorRef}
                                  value={promptText}
                                  refs={promptRefs}
                                  palette={c}
                                  placeholder={promptPlaceholder}
                                  onChange={setPromptText}
                                  onFocus={handlePromptFocus}
                                  onBlur={handlePromptBlur}
                                  onMentionChange={(query) => {
                                      setMentionOpen(query !== null);
                                      setMentionQuery(query ?? "");
                                  }}
                                  onImagePreview={(uri) => {
                                      setPreviewUri(uri);
                                      h.tap();
                                  }}
                              />
                                  </>
                              )}
                              </ScrollView>

                              <View style={styles.promptToolRow}>
                                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promptTools}>
                                      <Pressable
                                          style={styles.promptIconBtn}
                                          onPress={() => {
                                              setMentionOpen(false);
                                              setMentionQuery("");
                                              setEditorId(n.id);
                                          }}
                                          hitSlop={6}
                                      >
                                          <Maximize2 size={15} color={c.textDim} strokeWidth={1.9} />
                                      </Pressable>
                                      <Pressable
                                          style={styles.promptIconBtn}
                                          onPress={() => {
                                              setMentionOpen(false);
                                              setMentionQuery("");
                                              setListOpen(true);
                                          }}
                                          hitSlop={6}
                                      >
                                          <BookOpen size={15} color={c.textDim} strokeWidth={1.9} />
                                      </Pressable>
                                      <Pressable
                                          style={styles.promptChip}
                                          onPress={() => {
                                              setMentionOpen(false);
                                              setMentionQuery("");
                                              Keyboard.dismiss();
                                              setBoardPop((v) => (v === "model" ? null : "model"));
                                          }}
                                      >
                                          <Text style={styles.promptChipText} numberOfLines={1}>
                                              {nodeModelLabel || "选择模型"}
                                          </Text>
                                          <ChevronDown size={12} color={c.textDim} strokeWidth={2} />
                                      </Pressable>
                                      {nodeKind === "image" || nodeKind === "panorama" || nodeKind === "video" ? (
                                          <Pressable
                                              style={styles.promptChip}
                                              onPress={() => {
                                                  setMentionOpen(false);
                                                  setMentionQuery("");
                                                  Keyboard.dismiss();
                                                  setBoardPop((v) => (v === "settings" ? null : "settings"));
                                              }}
                                          >
                                              <Text style={styles.promptChipText} numberOfLines={1}>
                                                  {nodeKind === "video"
                                                      ? `视频 ${nodeVideoQuality} · ${nodeVideoSize}`
                                                      : `画质 ${imageQualityLabel(nodeImageQuality)} · 尺寸 ${imageSizeLabel(nodeImageSize)}${
                                                            nodeImageCount > 1 ? ` · ${nodeImageCount} 张` : ""
                                                        }`}
                                              </Text>
                                              <ChevronDown size={12} color={c.textDim} strokeWidth={2} />
                                          </Pressable>
                                      ) : null}
                                      {nodeKind === "image" || nodeKind === "video" ? (
                                          <Pressable
                                              style={styles.promptChip}
                                              onPress={() => {
                                                  setMentionOpen(false);
                                                  setMentionQuery("");
                                                  Keyboard.dismiss();
                                                  setBoardPop((v) => (v === "camera" ? null : "camera"));
                                              }}
                                          >
                                              <Aperture size={13} color={c.textDim} strokeWidth={2} />
                                              <Text style={styles.promptChipText}>摄像机</Text>
                                          </Pressable>
                                      ) : null}
                                      <Pressable
                                          style={styles.promptIconBtn}
                                          onPress={() => {
                                              // LibTV 工具条上的 @：有参考就插一个 @ 并弹出引用列表，没参考就去添加
                                              if (refs.length === 0) {
                                                  setRefPickFor(n.id);
                                                  return;
                                              }
                                              promptEditorRef.current?.insertText("@");
                                              promptEditorRef.current?.focus();
                                          }}
                                          hitSlop={6}
                                      >
                                          <AtSign size={15} color={c.textDim} strokeWidth={1.9} />
                                      </Pressable>
                                  </ScrollView>
                                  <Pressable
                                      style={[styles.promptSend, panelBusy && { backgroundColor: c.danger }]}
                                      onPress={onSendPressFor(n.id)}
                                  >
                                      {panelBusy ? (
                                          <Square size={14} color={c.accentText} strokeWidth={2.4} fill={c.accentText} />
                                      ) : (
                                          <ArrowUp size={17} color={c.accentText} strokeWidth={2.4} />
                                      )}
                                  </Pressable>
                              </View>

                              {/* 输入 @ 时的参考引用列表：位置和行高对齐 LibTV 的 MentionMenu（256 宽 / 224 高 / 36 缩略图） */}
                              {mentionOpen && mentionMatches.length > 0 ? (
                                  <View style={styles.mentionMenu}>
                                      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always">
                                          {mentionMatches.map((item, mi) => (
                                              <Pressable
                                                  key={"m-" + n.id + "-" + item.label}
                                                  style={[styles.mentionRow, mi === 0 ? styles.mentionRowActive : null]}
                                                  onPress={() => {
                                                      promptEditorRef.current?.insertRef(item.label);
                                                      setMentionOpen(false);
                                                      setMentionQuery("");
                                                      h.tap();
                                                  }}
                                              >
                                                  <ExpoImage
                                                      source={{ uri: item.uri }}
                                                      style={styles.mentionThumb}
                                                      contentFit="cover"
                                                      cachePolicy="memory-disk"
                                                  />
                                                  <View style={styles.mentionRowText}>
                                                      <Text style={styles.mentionRowLabel}>{item.label}</Text>
                                                      <Text style={styles.mentionRowSub} numberOfLines={1}>
                                                          引用为 @{item.label}
                                                      </Text>
                                                  </View>
                                              </Pressable>
                                          ))}
                                      </ScrollView>
                                  </View>
                              ) : null}

                          </View>
                      );
                  })()
                : null}
            </View>


            </View>

            <View
                style={[
                    styles.bottomBar,
                    { paddingBottom: insets.bottom + gap.sm },
                    keyboardVisible ? { display: "none" } : null,
                ]}
            >

                {/* 一行工具条，横向滑动，不占额外高度 */}
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.toolStrip}
                    contentContainerStyle={[styles.toolScroll, { flexGrow: 1, justifyContent: "center" }]}
                >
                    {/* eslint-disable-next-line react-hooks/refs -- 工具条按钮都是按下才执行的闭包 */}
                    {([
                    {
                        key: "tool",
                        icon: moveMode ? Hand : MousePointer2,
                        label: moveMode ? "抓手" : "选择",
                        active: true,
                        onPress: () => {
                            setMoveMode((v) => !v);
                            setBoxArmed(false);
                        },
                    },
                    { key: "undo", icon: Undo2, label: "撤销", onPress: undo },
                    { key: "redo", icon: Redo2, label: "重做", onPress: redo },
                    { key: "d1", divider: true },
                    { key: "text", icon: Type, label: "文本", onPress: () => addNode(CanvasNodeType.Text) },
                    { key: "image", icon: ImageIcon, label: "图片", onPress: () => addNode(CanvasNodeType.Image) },
                    { key: "video", icon: VideoIcon, label: "视频", onPress: () => addNode(CanvasNodeType.Video) },
                    { key: "audio", icon: Music, label: "音频", onPress: () => addNode(CanvasNodeType.Audio) },
                    { key: "panorama", icon: Globe2, label: "全景图", onPress: () => addNode(CanvasNodeType.Panorama) },
                    { key: "director", icon: Layers3, label: "导演台", onPress: () => addNode(CanvasNodeType.Director) },
                    { key: "config", icon: Settings2, label: "生成配置", onPress: () => addNode(CanvasNodeType.Config) },
                    { key: "upload", icon: Upload, label: "上传素材", onPress: () => void uploadAsset() },
                    { key: "d2", divider: true },
                    { key: "library", icon: Library, label: "素材库", onPress: () => router.push("/library?tab=library") },
                    { key: "mine", icon: FolderOpen, label: "我的素材", onPress: () => router.push("/library?tab=mine") },
                    {
                        key: "style",
                        icon: Palette,
                        label: "画布外观",
                        active: appearanceOpen,
                        onPress: () => setAppearanceOpen(true),
                    },
                    ...(selectedIds.length
                        ? [
                              { key: "d3", divider: true },
                              { key: "copy", icon: Copy, label: "复制选中", onPress: () => copySelection() },
                              { key: "delete", icon: Trash2, label: "删除选中", danger: true, onPress: () => deleteSelected() },
                          ]
                        : []),
                    { key: "d4", divider: true },
                    {
                        key: "clear",
                        icon: Eraser,
                        label: "清空画布",
                        danger: true,
                        onPress: () =>
                            Alert.alert("清空画布", "所有节点与连线会被删除，可用撤销恢复。", [
                                { text: "取消", style: "cancel" },
                                {
                                    text: "清空",
                                    style: "destructive",
                                    onPress: () => patch((prev) => ({ ...prev, nodes: [], connections: [] })),
                                },
                            ]),
                    },
                ] as {
                    key: string;
                    icon?: typeof Type;
                    label?: string;
                    onPress?: () => void;
                    danger?: boolean;
                    active?: boolean;
                    divider?: boolean;
                }[]).map((t) => {
                    if (t.divider) return <View key={t.key} style={styles.toolDivider} />;
                    const Icon = t.icon ?? Type;
                    return (
                        <Pressable
                            key={t.key}
                            style={[styles.toolItem, t.active && { backgroundColor: c.surfaceAlt }]}
                            onPress={() => {
                                h.tap();
                                t.onPress?.();
                            }}
                        >
                            <Icon size={18} color={t.danger ? c.danger : c.text} strokeWidth={1.8} />
                            <Text style={[styles.toolLabel, t.danger && { color: c.danger }]}>{t.label}</Text>
                        </Pressable>
                    );
                })}                </ScrollView>

                <Pressable style={styles.smallRound} onPress={() => { h.tap(); setMoreOpen(true); }} hitSlop={6}>
                    <Text style={styles.smallIcon}>···</Text>
                </Pressable>
            </View>

            <BottomSheet visible={appearanceOpen} onClose={() => setAppearanceOpen(false)} title="画布外观">
                <View style={{ paddingHorizontal: gap.md, paddingBottom: gap.lg, gap: gap.md }}>
                    <Text style={styles.appLabel}>主题模式</Text>
                    <View style={styles.appRow}>
                        <Chip label="☀ 浅色" active={!isDark} onPress={() => setTheme("light")} />
                        <Chip label="☾ 深色" active={isDark} onPress={() => setTheme("dark")} />
                    </View>

                    <Text style={styles.appLabel}>网格样式</Text>
                    <View style={styles.appRow}>
                        <Chip label="· 点" active={background === "dots"} onPress={() => setBackground("dots")} />
                        <Chip label="▦ 线" active={background === "grid"} onPress={() => setBackground("grid")} />
                        <Chip label="□ 空白" active={background === "blank"} onPress={() => setBackground("blank")} />
                    </View>

                    <View style={styles.appRow}>
                        <Text style={styles.appLabel}>图片信息</Text>
                        <Switch
                            value={showImageInfo}
                            onValueChange={setShowImageInfo}
                            trackColor={{ true: c.accent, false: c.border }}
                            thumbColor={c.text}
                        />
                    </View>
                    <Text style={styles.hint}>图片信息打开后，图片节点标题栏会显示尺寸与模型。</Text>
                </View>
            </BottomSheet>

            <BottomSheet visible={gestureHelpOpen} onClose={() => setGestureHelpOpen(false)} title="画布手势">
                <View style={{ paddingHorizontal: gap.md, paddingBottom: gap.lg, gap: 12 }}>
                    {[
                        ["单指拖动", "选择模式下框选节点；抓手模式下平移画布"],
                        ["双指拖动", "选择 / 抓手两种模式都能平移画布"],
                        ["双指捏合", "以两指中点为中心放大或缩小，范围 5%–114%"],
                        ["长按空白后拖动", "临时抓手，松开回到选择（对应网页端按住 Space）"],
                        ["切换工具", "点底部「选择 / 抓手」按钮；抓手模式下拖任何位置都平移画布"],
                    ].map(([title, desc]) => (
                        <View key={title} style={{ gap: 3 }}>
                            <Text style={{ color: c.text, fontSize: font.sm, fontWeight: "600" }}>{title}</Text>
                            <Text style={{ color: c.textDim, fontSize: font.xs, lineHeight: 18 }}>{desc}</Text>
                        </View>
                    ))}
                </View>
            </BottomSheet>

            <NodeTypeSheet visible={addOpen} onClose={() => setAddOpen(false)} onPick={onPickNodeType} />

            {/* 双击节点：图片 / 视频全屏查看 */}
            <MediaViewer
                visible={viewerId !== null}
                node={viewerNode}
                uri={viewerUri}
                kind={viewerKind}
                prompt={String(viewerNode?.metadata?.prompt ?? "")}
                onClose={() => setViewerId(null)}
                onEditPrompt={() => {
                    const text = String(viewerNode?.metadata?.prompt ?? "");
                    if (text) setPromptText(text);
                    setViewerId(null);
                    setPromptOpen(true);
                }}
                actions={viewerActions}
            />
            {smartToolsFor
                ? (() => {
                      const node = nodes.find((n) => n.id === smartToolsFor);
                      if (!node) return null;
                      return (
                          <SmartToolsSheet
                              onClose={() => setSmartToolsFor(null)}
                              onMaskEdit={() => {
                                  setSmartToolsFor(null);
                                  setImageToolDialog({ kind: "maskEdit", nodeId: node.id });
                              }}
                              onUpscale={() => {
                                  setSmartToolsFor(null);
                                  setImageToolDialog({ kind: "upscale", nodeId: node.id });
                              }}
                              onAngle={() => {
                                  setSmartToolsFor(null);
                                  setImageToolDialog({ kind: "angle", nodeId: node.id });
                              }}
                              onCrop={() => {
                                  setSmartToolsFor(null);
                                  setImageToolDialog({ kind: "crop", nodeId: node.id });
                              }}
                              onSplit={() => {
                                  setSmartToolsFor(null);
                                  setImageToolDialog({ kind: "split", nodeId: node.id });
                              }}
                              onToolbarSettings={() => {
                                  setSmartToolsFor(null);
                                  setToolbarSettingsOpen(true);
                              }}
                              onGenerate={(preset, count, quality) => {
                                  setSmartToolsFor(null);
                                  stageSmartNode(node, preset, count, quality);
                              }}
                          />
                      );
                  })()
                : null}
            {toolbarSettingsOpen && toolbarSettingsNode
                ? (() => {
                      const isPanorama = toolbarSettingsNode.type === CanvasNodeType.Panorama;
                      const order = isPanorama ? PANORAMA_QUICK_ORDER : IMAGE_QUICK_ORDER;
                      const config = isPanorama ? panoramaQuickConfig : imageQuickConfig;
                      const settingTools: ToolbarSettingTool[] = order.map((id) => {
                          let label: string = id;
                          let icon: ReactNode = null;
                          switch (id) {
                              case "info":
                                  label = "信息";
                                  icon = <Info size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "delete":
                                  label = "删除";
                                  icon = <Trash2 size={15} color={c.danger} strokeWidth={2} />;
                                  break;
                              case "saveAsset":
                                  label = "存素材";
                                  icon = <FolderPlus size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "download":
                                  label = "下载";
                                  icon = <Download size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "edit":
                                  label = "编辑";
                                  icon = <MessageSquare size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "copyPrompt":
                                  label = "复制提示词";
                                  icon = <Copy size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "reversePrompt":
                                  label = "反推提示词";
                                  icon = <FileText size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "replace":
                                  label = "替换图片";
                                  icon = <Upload size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "resize":
                                  label = "锁比例";
                                  icon = <Lock size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "maskEdit":
                                  label = "局部编辑";
                                  icon = <Brush size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "crop":
                                  label = "裁剪";
                                  icon = <Scissors size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "split":
                                  label = "切图";
                                  icon = <Grid2x2 size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "upscale":
                                  label = "放大";
                                  icon = <ZoomIn size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "superResolve":
                                  label = "超分";
                                  icon = <Sparkles size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "angle":
                                  label = "多角度";
                                  icon = <Aperture size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              case "view":
                                  label = "查看大图";
                                  icon = <Maximize2 size={15} color={c.text} strokeWidth={2} />;
                                  break;
                              default:
                                  break;
                          }
                          return { id, label, icon, danger: id === "delete" };
                      });
                      return (
                          <ImageToolbarSettingsModal
                              tools={settingTools}
                              selectedIds={config.ids}
                              showLabels={config.showLabels}
                              onCancel={() => setToolbarSettingsOpen(false)}
                              onSave={(ids, showLabels) => {
                                  const normalized = order.filter((id) => ids.includes(id));
                                  const next: ImageQuickConfig = { ids: normalized, showLabels };
                                  if (isPanorama) setPanoramaQuickConfig(next);
                                  else setImageQuickConfig(next);
                                  void AsyncStorage.setItem(
                                      isPanorama ? PANORAMA_QUICK_TOOLS_STORAGE_KEY : IMAGE_QUICK_TOOLS_STORAGE_KEY,
                                      JSON.stringify({ ids: normalized, showLabels }),
                                  ).catch(() => undefined);
                                  setToolbarSettingsOpen(false);
                              }}
                          />
                      );
                  })()
                : null}
            {imageToolDialog && imageToolDialogNode && imageToolDialog.kind !== "trimAudio" && imageToolDialogUri ? (
                imageToolDialog.kind === "crop" ? (
                    <CropDialog
                        uri={imageToolDialogUri}
                        onCancel={() => setImageToolDialog(null)}
                        onConfirm={(rect) => void cropImageNode(imageToolDialogNode, rect)}
                    />
                ) : imageToolDialog.kind === "split" ? (
                    <SplitDialog
                        uri={imageToolDialogUri}
                        onCancel={() => setImageToolDialog(null)}
                        onConfirm={(rows, cols) => void splitImageNode(imageToolDialogNode, rows, cols)}
                    />
                ) : imageToolDialog.kind === "upscale" ? (
                    <UpscaleDialog
                        uri={imageToolDialogUri}
                        onCancel={() => setImageToolDialog(null)}
                        onConfirm={(target) => void upscaleImageNode(imageToolDialogNode, target)}
                    />
                ) : imageToolDialog.kind === "angle" ? (
                    <AngleDialog
                        uri={imageToolDialogUri}
                        onCancel={() => setImageToolDialog(null)}
                        onConfirm={(params) => void generateAngleImage(imageToolDialogNode, params)}
                    />
                ) : (
                    <MaskEditDialog
                        uri={imageToolDialogUri}
                        onCancel={() => setImageToolDialog(null)}
                        onConfirm={(prompt, markedDataUrl) => void maskEditImage(imageToolDialogNode, prompt, markedDataUrl)}
                    />
                )
            ) : null}
            {imageToolDialog?.kind === "trimAudio" && imageToolDialogNode ? (
                <AudioTrimDialog
                    durationSec={
                        typeof imageToolDialogNode.metadata?.durationMs === "number"
                            ? Math.max(0, imageToolDialogNode.metadata.durationMs / 1000)
                            : undefined
                    }
                    onCancel={() => setImageToolDialog(null)}
                    onConfirm={(start, end) => {
                        const node = imageToolDialogNode;
                        setImageToolDialog(null);
                        void extractAudioFromNode(node, { start, end });
                    }}
                />
            ) : null}
            {/* 参考内容：可以上传，也可以直接引用画布上已有的图片 / 视频 / 音频节点 */}
            <BottomSheet visible={refPickFor !== null} onClose={() => setRefPickFor(null)} title="添加参考内容">
                <SheetList
                    onClose={() => setRefPickFor(null)}
                    items={[
                        {
                            key: "upload",
                            label: "上传图片",
                            subtitle: "追加到当前节点的参考图",
                            onPress: () => {
                                void uploadAsset("image", refPickFor ?? undefined);
                            },
                        },
                        ...nodes
                            .filter((n) => n.id !== refPickFor)
                            .map((n) => {
                                const uri = imageUriOf(n, serverUrl) ?? mediaUriOf(n, serverUrl);
                                return {
                                    key: `ref-${n.id}`,
                                    label: n.title || NODE_LABEL[n.type],
                                    subtitle: uri ? NODE_LABEL[n.type] : "还没有内容",
                                    disabled: !uri,
                                    onPress: () => {
                                        if (!uri || !refPickFor) return;
                                        const target = refPickFor;
                                        patch((prev) => ({
                                            ...prev,
                                            nodes: prev.nodes.map((item) => {
                                                if (item.id !== target) return item;
                                                const list = Array.isArray(item.metadata?.references)
                                                    ? (item.metadata?.references as string[])
                                                    : [];
                                                if (list.includes(uri)) return item;
                                                return { ...item, metadata: { ...item.metadata, references: [...list, uri] } };
                                            }),
                                        }));
                                        setRefPickFor(null);
                                        h.success();
                                    },
                                };
                            }),
                    ]}
                />
            </BottomSheet>
            {/* 顶栏 ≡ 菜单：锚定在按钮下方的下拉卡片，与官方 Dropdown 同序 */}
            {menuOpen ? (
                <>
                    <Pressable style={styles.menuScrim} onPress={() => setMenuOpen(false)} />
                    <View style={[styles.menuCard, { top: insets.top + 44, left: 44 }]}>
                        {MENU_ROWS_TOP.map((row) => (
                            <Pressable
                                key={row.key}
                                style={styles.menuRow}
                                onPress={() => {
                                    setMenuOpen(false);
                                    row.onPress();
                                }}
                            >
                                <row.icon size={16} color={row.danger ? c.danger : c.text} strokeWidth={1.9} />
                                <Text style={[styles.menuLabel, row.danger ? { color: c.danger } : null]}>{row.label}</Text>
                                {row.hint ? <Text style={styles.menuHint}>{row.hint}</Text> : null}
                            </Pressable>
                        ))}
                        <View style={styles.menuDivider} />
                        <Pressable
                            style={styles.menuRow}
                            onPress={() => {
                                setMenuOpen(false);
                                void uploadAsset();
                            }}
                        >
                            <Upload size={16} color={c.text} strokeWidth={1.9} />
                            <Text style={styles.menuLabel}>导入素材</Text>
                        </Pressable>
                        <View style={styles.menuDivider} />
                        <Pressable style={styles.menuRow} onPress={() => { setMenuOpen(false); undo(); }}>
                            <Undo2 size={16} color={c.text} strokeWidth={1.9} />
                            <Text style={styles.menuLabel}>撤销</Text>
                            <Text style={styles.menuHint}>⌘ Z</Text>
                        </Pressable>
                        <Pressable style={styles.menuRow} onPress={() => { setMenuOpen(false); redo(); }}>
                            <Redo2 size={16} color={c.text} strokeWidth={1.9} />
                            <Text style={styles.menuLabel}>重做</Text>
                            <Text style={styles.menuHint}>⌘ ⇧ Z / ⌘ Y</Text>
                        </Pressable>
                    </View>
                </>
            ) : null}

            <BottomSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="画布操作">
                <SheetList
                    onClose={() => setMoreOpen(false)}
                    items={[
                        { key: "selectAll", label: selectedIds.length === nodes.length && nodes.length ? "取消全选" : "全选节点", subtitle: `${nodes.length} 个`, onPress: () => { if (nodes.length && selectedIds.length === nodes.length) setSelectedIds([]); else selectAll(); } },
                        { key: "paste", label: "粘贴", subtitle: clipCount ? `剪贴板 ${clipCount} 个` : "空", onPress: paste },
                        { key: "group", label: "分组选中节点", subtitle: selectedIds.length > 1 ? `${selectedIds.length} 个节点` : "先多选两个以上", onPress: groupSelection },
                        { key: "arrange", label: "整理画布", subtitle: "按网格重排所有节点", onPress: arrange },
                        {
                            key: "bg",
                            label: `背景：${background === "dots" ? "点阵" : background === "grid" ? "网格线" : "空白"}`,
                            subtitle: "点一下切换",
                            onPress: () => setBackground((b) => (b === "dots" ? "grid" : b === "grid" ? "blank" : "dots")),
                        },
                        { key: "hide", label: hideConnections ? "显示连线" : "隐藏连线", onPress: () => setHideConnections((v) => !v) },
                        { key: "prompt", label: "新建生成", subtitle: "写提示词直接在画布上出图", onPress: () => setPromptOpen(true) },
                        { key: "theme", label: "切换深浅色", onPress: () => toggleTheme() },
                        { key: "save", label: dirty ? "保存改动" : "已保存", onPress: () => void save() },
                        { key: "credits", label: "积分", subtitle: String(Math.round(credits)), onPress: () => undefined },
                        { key: "back", label: "返回画布列表", subtitle: "自动保存后退出", onPress: () => void save().then((saved) => { if (saved) router.back(); }) },
                    ]}
                />
            </BottomSheet>

            <BottomSheet visible={titleOpen} onClose={() => setTitleOpen(false)} title="画布">
                <SheetList
                    onClose={() => setTitleOpen(false)}
                    items={[
                        {
                            key: "rename",
                            label: "重命名画布",
                            onPress: () =>
                                Alert.prompt?.("重命名画布", project.title, (text) => {
                                    if (text?.trim()) patch((p) => ({ ...p, title: text.trim() }));
                                }),
                        },
                        { key: "list", label: "所有节点", subtitle: `${nodes.length} 个`, onPress: () => setListOpen(true) },
                        { key: "arrange", label: "整理画布", onPress: arrange },
                        { key: "save", label: "保存", onPress: () => void save() },
                        { key: "back", label: "回画布列表", onPress: () => void save().then((saved) => { if (saved) router.back(); }) },
                    ]}
                />
            </BottomSheet>


            <NodeListDrawer
                visible={listOpen}
                nodes={nodes}
                onClose={() => setListOpen(false)}
                onLocate={(nodeId) => {
                    const n = nodes.find((x) => x.id === nodeId);
                    if (!n) return;
                    setSelectedIds([nodeId]);
                    setVp((prev) => ({ tx: -n.position.x * prev.k + 80, ty: -n.position.y * prev.k + 220, k: prev.k }));
                }}
                resolveImage={(n) => imageUriOf(n, serverUrl)}
            />

            <PromptSheet
                visible={promptOpen}
                onClose={() => setPromptOpen(false)}
                onSubmit={(opts) => void generate(opts)}
                credits={credits}
                references={references}
                mode={genMode}
                onModeChange={switchGenMode}
                model={activeGenModel}
                models={genModels}
                modelLabels={videoModelLabels}
                onModelChange={setGenModel}
                prompt={promptText}
                onPromptChange={setPromptText}
                onPolish={() => void polish()}
                polishing={polishing}
                notify={(msg) => Alert.alert("提示", msg)}
            />

            <Modal visible={!!previewUri} transparent animationType="fade" onRequestClose={() => setPreviewUri(null)}>
                <Pressable style={styles.previewBackdrop} onPress={() => setPreviewUri(null)}>
                    {previewUri ? <ExpoImage source={{ uri: previewUri }} style={styles.previewImage} contentFit="contain" cachePolicy="memory-disk" /> : null}
                </Pressable>
            </Modal>

            <Modal visible={!!previewMedia} transparent animationType="fade" onRequestClose={() => setPreviewMedia(null)}>
                <Pressable style={styles.previewBackdrop} onPress={() => setPreviewMedia(null)}>
                    {previewMedia ? <MediaPreview uri={previewMedia} /> : null}
                </Pressable>
            </Modal>

                        {/* 断开引用：LibTV 的 列表/画布 两种视图 */}
            <Modal visible={disconnectOpen} animationType="slide" onRequestClose={() => setDisconnectOpen(false)}>
                <View style={[styles.disconnectRoot, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
                    <View style={[styles.disconnectSeg, { backgroundColor: c.surfaceAlt }]}>
                        <Pressable
                            onPress={() => setDisconnectMode("list")}
                            style={[styles.disconnectSegItem, disconnectMode === "list" ? { backgroundColor: c.surface } : null]}
                        >
                            <Text style={[styles.disconnectSegText, { color: disconnectMode === "list" ? c.text : c.textDim }]}>列表</Text>
                        </Pressable>
                        <Pressable
                            onPress={() => setDisconnectMode("canvas")}
                            style={[styles.disconnectSegItem, disconnectMode === "canvas" ? { backgroundColor: c.surface } : null]}
                        >
                            <Text style={[styles.disconnectSegText, { color: disconnectMode === "canvas" ? c.text : c.textDim }]}>画布</Text>
                        </Pressable>
                    </View>
                    <Text style={[styles.disconnectHint, { color: c.textDim }]}>
                        {disconnectMode === "list" ? "选择你要断开的节点" : "点击你要断开的节点"}
                    </Text>

                    {(() => {
                        const related = connections.filter(
                            (cc) => cc.fromNodeId === disconnectNodeId || cc.toNodeId === disconnectNodeId,
                        );
                        if (!related.length) {
                            return <Text style={[styles.disconnectHint, { color: c.textFaint }]}>这个节点没有可断开的连线</Text>;
                        }
                        const toggle = (edgeId: string) =>
                            setDisconnectPicked((prev) => (prev.includes(edgeId) ? prev.filter((x) => x !== edgeId) : [...prev, edgeId]));

                        if (disconnectMode === "list") {
                            return (
                                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
                                    {related.map((cc) => {
                                        const otherId = cc.fromNodeId === disconnectNodeId ? cc.toNodeId : cc.fromNodeId;
                                        const other = nodes.find((n) => n.id === otherId);
                                        if (!other) return null;
                                        const uri = imageUriOf(other, serverUrl) ?? mediaUriOf(other, serverUrl);
                                        const pickedNow = disconnectPicked.includes(cc.id);
                                        return (
                                            <Pressable key={cc.id} style={styles.disconnectRow} onPress={() => toggle(cc.id)}>
                                                <View
                                                    style={[
                                                        styles.disconnectCheck,
                                                        { borderColor: pickedNow ? c.accent : c.border },
                                                        pickedNow ? { backgroundColor: c.accent } : null,
                                                    ]}
                                                >
                                                    {pickedNow ? <Text style={styles.disconnectCheckMark}>✓</Text> : null}
                                                </View>
                                                {uri ? (
                                                    <ExpoImage source={{ uri }} style={styles.disconnectThumb} contentFit="cover" cachePolicy="memory-disk" />
                                                ) : (
                                                    <View style={[styles.disconnectThumb, { backgroundColor: c.surfaceAlt }]} />
                                                )}
                                                <Text style={[styles.disconnectTitle, { color: c.text }]} numberOfLines={1}>
                                                    {other.title || NODE_LABEL[other.type]}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}
                                </ScrollView>
                            );
                        }

                        // 画布视图：把相关节点与连线按比例缩到屏幕里，每根线中间一个剪刀
                        const involvedIds = new Set<string>();
                        related.forEach((cc) => {
                            involvedIds.add(cc.fromNodeId);
                            involvedIds.add(cc.toNodeId);
                        });
                        const involved = nodes.filter((n) => involvedIds.has(n.id));
                        if (!involved.length) return null;
                        const minX = Math.min(...involved.map((n) => n.position.x));
                        const minY = Math.min(...involved.map((n) => n.position.y));
                        const maxX = Math.max(...involved.map((n) => n.position.x + n.width));
                        const maxY = Math.max(...involved.map((n) => n.position.y + n.height));
                        const spanW = Math.max(1, maxX - minX);
                        const spanH = Math.max(1, maxY - minY);
                        const boxW = Math.max(1, disconnectBox.w - 40);
                        const boxH = Math.max(1, disconnectBox.h - 40);
                        const scale = Math.min(boxW / spanW, boxH / spanH, 1);
                        const offsetX = (disconnectBox.w - spanW * scale) / 2;
                        const offsetY = (disconnectBox.h - spanH * scale) / 2;
                        const pos = (n: (typeof involved)[number]) => ({
                            x: offsetX + (n.position.x - minX) * scale,
                            y: offsetY + (n.position.y - minY) * scale,
                        });
                        return (
                            <View
                                style={{ flex: 1 }}
                                onLayout={(e) => setDisconnectBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
                            >
                                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                                    {related.map((cc) => {
                                        const a = edgeAnchor(cc.fromNodeId, "right");
                                        const b = edgeAnchor(cc.toNodeId, "left");
                                        if (!a || !b) return null;
                                        const x1 = offsetX + (a.x - minX) * scale;
                                        const y1 = offsetY + (a.y - minY) * scale;
                                        const x2 = offsetX + (b.x - minX) * scale;
                                        const y2 = offsetY + (b.y - minY) * scale;
                                        const bend = Math.max(20, Math.abs(x2 - x1) * 0.4);
                                        const d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
                                        return (
                                            <Path
                                                key={cc.id}
                                                d={d}
                                                stroke={disconnectPicked.includes(cc.id) ? c.accent : c.edge}
                                                strokeWidth={disconnectPicked.includes(cc.id) ? 3 : 2}
                                                fill="none"
                                            />
                                        );
                                    })}
                                </Svg>
                                {involved.map((n) => {
                                    const p = pos(n);
                                    const uri = imageUriOf(n, serverUrl) ?? mediaUriOf(n, serverUrl);
                                    const w = Math.max(24, n.width * scale);
                                    const h = Math.max(24, n.height * scale);
                                    return (
                                        <View
                                            key={n.id}
                                            pointerEvents="none"
                                            style={[styles.disconnectNode, { left: p.x, top: p.y, width: w, height: h }]}
                                        >
                                            {uri ? (
                                                <ExpoImage source={{ uri }} style={{ width: "100%", height: "100%", borderRadius: 10 }} contentFit="cover" cachePolicy="memory-disk" />
                                            ) : (
                                                <View style={{ flex: 1, backgroundColor: c.surfaceAlt, borderRadius: 10 }} />
                                            )}
                                        </View>
                                    );
                                })}
                                {related.map((cc) => {
                                    const a = edgeAnchor(cc.fromNodeId, "right");
                                    const b = edgeAnchor(cc.toNodeId, "left");
                                    if (!a || !b) return null;
                                    const x1 = offsetX + (a.x - minX) * scale;
                                    const y1 = offsetY + (a.y - minY) * scale;
                                    const x2 = offsetX + (b.x - minX) * scale;
                                    const y2 = offsetY + (b.y - minY) * scale;
                                    const mx = (x1 + x2) / 2;
                                    const my = (y1 + y2) / 2;
                                    return (
                                        <Pressable
                                            key={`cut-${cc.id}`}
                                            onPress={() => toggle(cc.id)}
                                            style={[styles.disconnectCut, { left: mx - 18, top: my - 18, backgroundColor: c.surface }]}
                                        >
                                            <Text style={{ fontSize: 16 }}>✂</Text>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        );
                    })()}

                    <View style={styles.disconnectFooter}>
                        <Pressable
                            style={[styles.disconnectBtn, { backgroundColor: c.surfaceAlt, borderColor: c.border }]}
                            onPress={() => {
                                setDisconnectOpen(false);
                                setDisconnectPicked([]);
                            }}
                        >
                            <Text style={[styles.disconnectBtnText, { color: c.text }]}>取消</Text>
                        </Pressable>
                        <Pressable
                            style={[
                                styles.disconnectBtn,
                                { backgroundColor: disconnectPicked.length ? c.text : c.surfaceAlt, borderColor: c.border },
                            ]}
                            disabled={!disconnectPicked.length}
                            onPress={() => {
                                const kill = new Set(disconnectPicked);
                                patch((p) => ({ ...p, connections: p.connections.filter((cc) => !kill.has(cc.id)) }));
                                setDisconnectPicked([]);
                                setDisconnectOpen(false);
                                h.success();
                            }}
                        >
                            <Text style={[styles.disconnectBtnText, { color: disconnectPicked.length ? c.bg : c.textFaint }]}>确认</Text>
                        </Pressable>
                    </View>
                </View>
            </Modal>

<NodeEditorModal
                visible={!!editorNode}
                node={editorNode}
                uri={editorNode ? imageUriOf(editorNode, serverUrl) : null}
                onClose={() => setEditorId(null)}
                onDelete={() => {
                    if (editorNode) {
                        const ids = new Set([editorNode.id]);
                        patch((p) => ({
                            ...p,
                            nodes: p.nodes.filter((n) => !ids.has(n.id)),
                            connections: p.connections.filter((cc) => !ids.has(cc.fromNodeId) && !ids.has(cc.toNodeId)),
                        }));
                    }
                    setEditorId(null);
                }}
                onRename={(title) => {
                    if (editorNode) patch((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === editorNode.id ? { ...n, title } : n)) }));
                }}
                onPromptChange={(text) => {
                    setPromptText(text);
                    setPromptOpen(true);
                }}
                onPolish={() => {
                    if (editorNode?.metadata?.prompt) setPromptText(String(editorNode.metadata.prompt));
                    setPromptOpen(true);
                }}
                polishing={polishing}
                onRegenerate={() => {
                    if (editorNode?.metadata?.prompt) setPromptText(String(editorNode.metadata.prompt));
                    setEditorId(null);
                    setPromptOpen(true);
                }}
                onAddNode={() => {
                    setEditorId(null);
                    setAddOpen(true);
                }}
            />
        </KeyboardAvoidingView>

            <CanvasAgentPanel
                visible={agentOpen}
                onClose={() => setAgentOpen(false)}
                onOpen={() => setAgentOpen(true)}
                onUpload={() => void uploadAsset()}
                onOpenAssets={() => { setAgentOpen(false); setListOpen(true); }}
                availableRefs={nodes.filter((n) => n.type === CanvasNodeType.Image || n.type === CanvasNodeType.Panorama).map((n) => ({ id: n.id, label: n.title || "图片" }))}
                catalog={catalog}
                fitBaseUrl={textBaseUrl}
                fitKey={textKey}
                onApply={applyAgentTool}
            />
        </View>
    );
}

type NodeCardProps = {
    node: CanvasNodeData;
    uri: string | null;
    videoUri?: string | null;
    screen: { left: number; top: number; width: number; height: number };
    selected: boolean;
    multi: boolean;
    scale: number;
    selection: Set<string>;
    allPositions: Record<string, { x: number; y: number }>;
    onSelect: () => void;
    onOpen: () => void;
    onLongPress: (event: GestureResponderEvent) => void;
    onOpenViewer: () => void;
    onLinkDragStart: (pageX: number, pageY: number, side: "left" | "right") => void;
    onLinkDragMove: (pageX: number, pageY: number) => void;
    onLinkDragEnd: (pageX: number, pageY: number) => void;
    onOpenDirector: () => void;
    onDragStart: () => void;
    onDragMove: (dx: number, dy: number, positions: Record<string, { x: number; y: number }>) => void;
    onDragEnd: () => void;
    onResize: (width: number, height: number, position?: { x: number; y: number }) => void;
    onResizeEnd: () => void;
    linkAnchorId: string | null;
    linkAnchorSide: "left" | "right" | null;
    linkTargetable: boolean;
    linkSourceable: boolean;
    onLinkStart: (nodeId: string, side: "left" | "right") => void;
    onLinkEnd: (nodeId: string) => void;
};

/** 连接手柄手势：按住并移动才拉线；轻点进入连线态，或作为连线态的目标完成连接 */
function makeLinkResponder(
    side: "left" | "right",
    live: { current: NodeCardProps },
    moved: { current: boolean },
    origin: { current: { x: number; y: number } },
) {
    const allowed = (node: CanvasNodeData) => (side === "right" ? canStartConnectionFrom(node) : canReceiveConnection(node));
    return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // 双指捏合优先：节点/连线手柄在第二根手指加入时让画布接管
        onPanResponderTerminationRequest: (evt) => (evt.nativeEvent.touches?.length ?? 0) >= 2,
        onPanResponderGrant: (e) => {
            moved.current = false;
            origin.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        },
        onPanResponderMove: (e) => {
            if (!moved.current) {
                const dx = e.nativeEvent.pageX - origin.current.x;
                const dy = e.nativeEvent.pageY - origin.current.y;
                if (Math.abs(dx) + Math.abs(dy) < 8) return;
                if (!allowed(live.current.node)) return;
                moved.current = true;
                live.current.onLinkDragStart(origin.current.x, origin.current.y, side);
            }
            live.current.onLinkDragMove(e.nativeEvent.pageX, e.nativeEvent.pageY);
        },
        onPanResponderRelease: (e) => {
            if (moved.current) {
                moved.current = false;
                live.current.onLinkDragEnd(e.nativeEvent.pageX, e.nativeEvent.pageY);
                return;
            }
            const anchorId = live.current.linkAnchorId;
            if (anchorId && anchorId !== live.current.node.id) {
                live.current.onLinkEnd(live.current.node.id);
                return;
            }
            if (allowed(live.current.node)) live.current.onLinkStart(live.current.node.id, side);
        },
        onPanResponderTerminate: () => {
            if (moved.current) {
                moved.current = false;
                live.current.onLinkDragEnd(0, 0);
            }
        },
    });
}

function NodeCard(props: NodeCardProps) {
    const styles = useStyles();
    const c = useColors();
    const { node, screen, selected, scale, selection, allPositions } = props;
    const linkAnchorActive = props.linkAnchorId !== null;
    const showLeftHandle = linkAnchorActive
        ? props.linkTargetable || (props.linkAnchorId === node.id && props.linkAnchorSide === "left")
        : canReceiveConnection(node);
    const showRightHandle = linkAnchorActive
        ? props.linkSourceable || (props.linkAnchorId === node.id && props.linkAnchorSide === "right")
        : canStartConnectionFrom(node);
    const batchCount =
        Array.isArray(node.metadata?.batchRefs) && node.metadata.batchRefs.length > 1
            ? node.metadata.batchRefs.length
            : (node.metadata?.references?.length ?? 0);

    const live = useRef(props);
    // 用 layout effect 同步，连线锚点更新后的第一次点击就能读到新状态
    useLayoutEffect(() => {
        live.current = props;
    }, [props]);
    const start = useRef({ x: 0, y: 0, w: 0, h: 0 });
    const dragPositions = useRef<Record<string, { x: number; y: number }>>({});
    const touchOrigin = useRef({ x: 0, y: 0 });
    const resizeCorner = useRef<ResizeCorner>("bottom-right");

    const onTouchStart = useCallback((e: GestureResponderEvent) => {
        touchOrigin.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
    }, []);
    const shouldDrag = useCallback((e: GestureResponderEvent) => {
        const dx = e.nativeEvent.pageX - touchOrigin.current.x;
        const dy = e.nativeEvent.pageY - touchOrigin.current.y;
        return Math.abs(dx) + Math.abs(dy) > 3;
    }, []);
    const dragGrant = useCallback(() => {
        const { node: n, selection: sel, allPositions: pos } = live.current;
        start.current = { x: n.position.x, y: n.position.y, w: 0, h: 0 };
        live.current.onSelect();
        live.current.onDragStart();
        // 多选时记录所有选中节点的起始位置
        const picked: Record<string, { x: number; y: number }> = {};
        const ids = sel.size > 1 && sel.has(n.id) ? sel : new Set([n.id]);
        ids.forEach((nid) => {
            const p = pos[nid];
            if (p) picked[nid] = { x: p.x, y: p.y };
        });
        dragPositions.current = picked;
    }, []);
    const dragMove = useCallback((e: GestureResponderEvent) => {
        const dx = e.nativeEvent.pageX - touchOrigin.current.x;
        const dy = e.nativeEvent.pageY - touchOrigin.current.y;
        const scaleNow = live.current.scale;
        live.current.onDragMove(dx / scaleNow, dy / scaleNow, dragPositions.current);
    }, []);
    const dragEnd = useCallback(() => live.current.onDragEnd(), []);
    const lastTap = useRef(0);
    const linkMoved = useRef(false);
    const linkOrigin = useRef({ x: 0, y: 0 });
    /* eslint-disable react-hooks/refs -- 手势响应器只在触摸事件里读 ref，编译器无法静态确认 */
    const linkHandlers = useMemo(
        () => ({
            left: makeLinkResponder("left", live, linkMoved, linkOrigin),
            right: makeLinkResponder("right", live, linkMoved, linkOrigin),
        }),
        [],
    );
    /* eslint-enable react-hooks/refs */
    /** 连线态下点击目标节点直接成边；平时单击选中，300ms 内再点一次进全屏查看器 */
    const handleTap = useCallback(() => {
        if (live.current.linkAnchorId && live.current.linkAnchorId !== live.current.node.id) {
            live.current.onLinkEnd(live.current.node.id);
            return;
        }
        const now = Date.now();
        const node = live.current.node;
        if (now - lastTap.current < 300) {
            lastTap.current = 0;
            // 对齐网页端：只有带内容的图片 / 全景 / 视频双击才进全屏预览；文本双击进入编辑
            const media = node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama || node.type === CanvasNodeType.Video;
            if (media && (live.current.uri || node.metadata?.content || node.metadata?.storageKey)) {
                live.current.onOpenViewer();
                return;
            }
            if (node.type === CanvasNodeType.Text) {
                live.current.onOpen();
                return;
            }
        } else {
            lastTap.current = now;
        }
        live.current.onSelect();
    }, []);
    const drag = useMemo(
        () => ({
            onTouchStart,
            onStartShouldSetResponder: () => false,
            onMoveShouldSetResponder: shouldDrag,
            // 双指捏合优先：节点拖动在第二根手指加入时让画布接管
            onResponderTerminationRequest: (evt: GestureResponderEvent) => (evt.nativeEvent.touches?.length ?? 0) >= 2,
            onResponderGrant: dragGrant,
            onResponderMove: dragMove,
            onResponderRelease: dragEnd,
            onResponderTerminate: dragEnd,
        }),
        [dragEnd, dragGrant, dragMove, onTouchStart, shouldDrag],
    );

    const resizeMove = useCallback((e: GestureResponderEvent) => {
        const n = live.current.node;
        const scaleNow = live.current.scale;
        const dx = (e.nativeEvent.pageX - touchOrigin.current.x) / scaleNow;
        const dy = (e.nativeEvent.pageY - touchOrigin.current.y) / scaleNow;
        const corner = resizeCorner.current;
        const fromLeft = corner === "top-left" || corner === "bottom-left";
        const fromTop = corner === "top-left" || corner === "top-right";
        const startW = start.current.w;
        const startH = start.current.h;
        let width = Math.max(MIN_SIZE, startW + (fromLeft ? -dx : dx));
        let height = Math.max(MIN_SIZE, startH + (fromTop ? -dy : dy));
        const freeResize = Boolean(n.metadata?.freeResize);
        const keepRatio =
            !freeResize &&
            (n.type === CanvasNodeType.Image || n.type === CanvasNodeType.Video || n.type === CanvasNodeType.Panorama);
        if (keepRatio) {
            // 与网页端 canvas-node 一致：取移动量更大的轴，另一轴按比例推出
            const ratio = startW > 0 && startH > 0 ? startW / startH : 1;
            if (Math.abs(dx) >= Math.abs(dy)) {
                height = width / ratio;
            } else {
                width = height * ratio;
            }
            if (height < MIN_SIZE) {
                height = MIN_SIZE;
                width = height * ratio;
            }
            if (width < MIN_SIZE) {
                width = MIN_SIZE;
                height = width / ratio;
            }
        }
        live.current.onResize(width, height, {
            x: fromLeft ? start.current.x + startW - width : start.current.x,
            y: fromTop ? start.current.y + startH - height : start.current.y,
        });
    }, []);
    const resizeEnd = useCallback(() => live.current.onResizeEnd(), []);
    /** 四个角各自一套响应器：在 grant 里直接记录起点，避免依赖 onTouchStart 的触发顺序 */
    /* eslint-disable react-hooks/refs -- 手势响应器只在触摸事件里读 ref，编译器无法静态确认 */
    const resizeHandlers = useMemo(() => {
        const make = (corner: ResizeCorner) => ({
            onStartShouldSetResponder: () => true,
            onStartShouldSetResponderCapture: () => true,
            onMoveShouldSetResponder: () => true,
            onMoveShouldSetResponderCapture: () => true,
            onResponderTerminationRequest: (evt: GestureResponderEvent) =>
                (evt.nativeEvent.touches?.length ?? 0) >= 2,
            onResponderGrant: (e: GestureResponderEvent) => {
                const n = live.current.node;
                start.current = { x: n.position.x, y: n.position.y, w: n.width, h: n.height };
                touchOrigin.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
                resizeCorner.current = corner;
            },
            onResponderMove: resizeMove,
            onResponderRelease: resizeEnd,
            onResponderTerminate: resizeEnd,
        });
        return {
            "top-left": make("top-left"),
            "top-right": make("top-right"),
            "bottom-left": make("bottom-left"),
            "bottom-right": make("bottom-right"),
        };
    }, [resizeEnd, resizeMove]);
    /* eslint-enable react-hooks/refs */

    return (
        /* 外壳比卡片左右各宽 28px，把两颗连接手柄包进触摸范围内（贴父容器外侧会被裁掉点不到） */
        <View
            style={[
                styles.cardShell,
                { left: screen.left - 28, top: screen.top, width: screen.width + 56, height: screen.height },
            ]}
        >
            <View
                style={[
                    styles.cardWrap,
                    { left: 28, top: 0, width: screen.width, height: screen.height },
                    selected && { borderColor: c.info, borderWidth: 2 },
                ]}
                {...drag}
            >
            {/* 节点内容按世界坐标排布，再整体 scale，保证文字/图标跟着画布缩放 */}
            <View
                style={{
                    width: node.width,
                    height: node.height,
                    transform: [{ scale }],
                    transformOrigin: "top left",
                }}
            >
            <Pressable style={{ flex: 1 }} onPress={handleTap} onLongPress={props.onLongPress} delayLongPress={2000}>
                {node.type === CanvasNodeType.Director ? (
                    <View style={styles.directorBody}>
                        <Layers3 size={44} color={c.textDim} strokeWidth={1.8} />
                        <Text style={styles.directorText}>在3D空间中搭建场景并进行多视角截图</Text>
                        <Pressable style={styles.directorBtn} onPress={props.onOpenDirector}>
                            <Text style={styles.directorBtnText}>打开导演台</Text>
                        </Pressable>
                    </View>
                ) : node.type === CanvasNodeType.Text ? (
                    <View style={styles.cardTextWrap}>
                        <Text
                            style={[
                                styles.cardText,
                                {
                                    color: c.text,
                                    fontSize: clamp(Number(node.metadata?.fontSize ?? 14), 10, 32),
                                    lineHeight: clamp(Number(node.metadata?.fontSize ?? 14), 10, 32) * 1.35,
                                },
                            ]}
                            numberOfLines={Math.max(2, Math.floor(node.height / (clamp(Number(node.metadata?.fontSize ?? 14), 10, 32) * 1.35)))}
                            ellipsizeMode="tail"
                        >
                            {String(node.metadata?.content ?? "") || "双击编辑文字"}
                        </Text>
                    </View>
                ) : node.type === CanvasNodeType.Video && props.videoUri ? (
                    <View pointerEvents="none" style={styles.cardVideoWrap}>
                        <InlineVideoPreview uri={props.videoUri} />
                    </View>
                ) : props.uri ? (
                    <ExpoImage source={{ uri: props.uri }} style={styles.cardImage} contentFit="cover" cachePolicy="memory-disk" />
                ) : (
                    <View style={styles.cardEmpty}>
                        <Text style={[styles.cardEmptyText, { color: c.textDim }]}>{NODE_LABEL[node.type]?.[0] ?? "N"}</Text>
                    </View>
                )}
            </Pressable>
            {/* 生成中：节点上直接显示百分比进度 */}
            {node.metadata?.status === "loading" ? (
                <View style={styles.progressOverlay} pointerEvents="none">
                    <Text style={[styles.progressText, { color: c.text }]}>
                        {Math.round(Number(node.metadata?.progress ?? 0))}%
                        {Number(node.metadata?.elapsedSec ?? 0) > 0 ? ` · ${Number(node.metadata?.elapsedSec)}s` : ""}
                    </Text>
                    <View style={[styles.progressTrack, { backgroundColor: c.border }]}>
                        <View
                            style={[
                                styles.progressFill,
                                {
                                    backgroundColor: c.accent,
                                    width: `${Math.max(3, Math.min(100, Number(node.metadata?.progress ?? 0)))}%`,
                                },
                            ]}
                        />
                    </View>
                </View>
            ) : null}            <View style={styles.cardTitleBar} pointerEvents="none">
                <Text style={styles.cardTitleText} numberOfLines={1}>
                    {node.title || NODE_LABEL[node.type]}
                </Text>
            </View>

            {node.metadata?.starred ? <Text style={styles.star}>★</Text> : null}
            {batchCount > 1 ? (
                <View style={[styles.batchBadge, { backgroundColor: c.accent }]}>
                    <Text style={[styles.batchBadgeText, { color: c.accentText }]}>×{batchCount}</Text>
                </View>
            ) : null}
            {node.metadata?.status === "error" ? <View style={[styles.errorDot, { backgroundColor: c.danger }]} /> : null}
            </View>
        </View>
            {/* 四角缩放手柄放在卡片外层（屏幕坐标），触控区固定 36px，不随画布缩放变小 */}
            {selected
                ? RESIZE_CORNERS.map((corner) => {
                      const isLeft = corner === "top-left" || corner === "bottom-left";
                      const isTop = corner === "top-left" || corner === "top-right";
                      const cornerX = isLeft ? 28 : 28 + screen.width;
                      const cornerY = isTop ? 0 : screen.height;
                      return (
                          <View
                              key={corner}
                              style={[styles.resizeHandle, { left: cornerX - 18, top: cornerY - 18 }]}
                              {...resizeHandlers[corner]}
                          >
                              <View
                                  pointerEvents="none"
                                  style={[styles.resizeGrip, { borderColor: c.info, backgroundColor: c.surface }]}
                              />
                          </View>
                      );
                  })
                : null}
            {/* 连接手柄：只有点/拖「＋」才进入连线，节点边角不再抢手势 */}
            {node.type === CanvasNodeType.Group ? null : (
                <>
                    {showLeftHandle ? (
                        <View style={[styles.connDotWrap, styles.connDotWrapLeft]} {...linkHandlers.left.panHandlers}>
                            <View
                                pointerEvents="none"
                                style={[
                                    styles.connDot,
                                    { transform: [{ scale }] },
                                    props.linkTargetable || (props.linkAnchorId === node.id && props.linkAnchorSide === "left")
                                        ? { borderColor: c.accent, backgroundColor: c.accentSoft }
                                        : null,
                                ]}
                            >
                                <Text
                                    style={[
                                        styles.connPlus,
                                        {
                                            color:
                                                props.linkTargetable || (props.linkAnchorId === node.id && props.linkAnchorSide === "left")
                                                    ? c.accent
                                                    : c.textFaint,
                                        },
                                    ]}
                                >
                                    ＋
                                </Text>
                            </View>
                        </View>
                    ) : null}
                    {showRightHandle ? (
                        <View style={[styles.connDotWrap, styles.connDotWrapRight]} {...linkHandlers.right.panHandlers}>
                            <View
                                pointerEvents="none"
                                style={[
                                    styles.connDot,
                                    { transform: [{ scale }] },
                                    props.linkSourceable || (props.linkAnchorId === node.id && props.linkAnchorSide === "right")
                                        ? { borderColor: c.accent, backgroundColor: c.accentSoft }
                                        : null,
                                ]}
                            >
                                <Text
                                    style={[
                                        styles.connPlus,
                                        {
                                            color:
                                                props.linkSourceable || (props.linkAnchorId === node.id && props.linkAnchorSide === "right")
                                                    ? c.accent
                                                    : c.textFaint,
                                        },
                                    ]}
                                >
                                    ＋
                                </Text>
                            </View>
                        </View>
                    ) : null}
                </>
            )}
        </View>
    );
}


/** 只有节点本身、选中态、缩放、屏幕位置或连线源变化时才重渲染，拖动时其它节点保持不动 */
const NodeCardMemo = memo(NodeCard, (a, b) =>
    a.node === b.node &&
    a.uri === b.uri &&
    a.videoUri === b.videoUri &&
    a.selected === b.selected &&
    a.multi === b.multi &&
    a.scale === b.scale &&
    a.selection === b.selection &&
    a.allPositions === b.allPositions &&
    a.linkAnchorId === b.linkAnchorId &&
    a.linkAnchorSide === b.linkAnchorSide &&
    a.linkTargetable === b.linkTargetable &&
    a.linkSourceable === b.linkSourceable &&
    a.screen.left === b.screen.left &&
    a.screen.top === b.screen.top &&
    a.screen.width === b.screen.width &&
    a.screen.height === b.screen.height,
);

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.canvasBg },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: gap.md, backgroundColor: c.canvasBg },
    title: { color: c.text, fontSize: font.lg, fontWeight: "600" },
    dim: { color: c.textDim, fontSize: font.sm },
    menuScrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 },
    menuCard: {
        position: "absolute",
        zIndex: 41,
        minWidth: 224,
        paddingVertical: 6,
        borderRadius: radius.md,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.14,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 8 },
        elevation: 10,
    },
    menuRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
    menuLabel: { color: c.text, fontSize: font.sm, flex: 1 },
    menuHint: { color: c.textFaint, fontSize: 11 },
    menuDivider: { height: StyleSheet.hairlineWidth, backgroundColor: c.borderSoft, marginVertical: 4, marginHorizontal: 8 },
    topBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.md,
        paddingBottom: gap.sm,
        gap: gap.sm,
        backgroundColor: c.bg,
    },
    roundBtn: {
        width: 36,
        height: 36,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
    },
    roundBtnText: { color: c.text, fontSize: 18, marginTop: -1 },
    menuBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
    menuGlyph: { color: c.text, fontSize: font.lg },
    listIcon: { color: c.text, fontSize: 16 },
    titleChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.xs,
        paddingHorizontal: gap.md,
        paddingVertical: 8,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        flexShrink: 1,
    },
    titleText: { color: c.text, fontSize: font.md, fontWeight: "600", maxWidth: 140 },
    chev: { color: c.textDim, fontSize: font.xs },
    topRight: { flexDirection: "row", gap: gap.sm, alignItems: "center" },
    creditChip: { backgroundColor: c.chipBg, borderRadius: radius.pill, paddingHorizontal: gap.md, paddingVertical: 8 },
    creditText: { color: c.text, fontSize: font.sm },
    body: { flex: 1, flexDirection: "row" },
    sideToggle: {
        position: "absolute",
        left: gap.sm,
        top: gap.sm,
        zIndex: 20,
        width: 34,
        height: 34,
        borderRadius: radius.sm,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
    },
    sideToggleText: { color: c.text, fontSize: font.md },
    modeHint: {
        position: "absolute",
        alignSelf: "center",
        top: gap.sm,
        zIndex: 25,
        backgroundColor: c.chipBg,
        borderRadius: radius.pill,
        paddingHorizontal: gap.md,
        paddingVertical: 6,
    },
    modeHintText: { color: c.textDim, fontSize: font.xs },
    zoomWrap: {
        position: "absolute",
        left: gap.md,
        bottom: gap.md,
        flexDirection: "row",
        alignItems: "center",
        gap: gap.xs,
        paddingHorizontal: gap.sm,
        paddingVertical: 4,
        backgroundColor: c.surface,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
    },
    zoomBtn: { color: c.text, fontSize: font.lg, paddingHorizontal: 4 },
    zoomPct: { color: c.textDim, fontSize: font.xs, paddingHorizontal: 4, minWidth: 38, textAlign: "right" },
    stage: { flex: 1, overflow: "hidden" },
    canvasLayer: { flex: 1, position: "relative" },
    cardShell: { position: "absolute" },
    cardWrap: {
        position: "absolute",
        borderRadius: radius.md,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    cardImage: { width: "100%", height: "100%", borderRadius: radius.md },
    cardTextWrap: { flex: 1, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 22, overflow: "hidden" },
    cardVideoWrap: { flex: 1, borderRadius: 12, overflow: "hidden" },
    cardText: { color: c.text },
    progressOverlay: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 18,
        paddingHorizontal: 8,
        gap: 4,
        alignItems: "center",
    },
    progressText: { fontSize: 11, fontWeight: "700" },
    progressTrack: { width: "80%", height: 3, borderRadius: 2, overflow: "hidden" },
    progressFill: { height: 3, borderRadius: 2 },
    cardEmpty: { flex: 1, alignItems: "center", justifyContent: "center" },
    cardEmptyText: { fontSize: font.sm },
    star: { position: "absolute", right: 4, top: 2, color: "#fadb14", fontSize: font.xs },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 17 },
    appLabel: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    appRow: { flexDirection: "row", alignItems: "center", gap: gap.sm, flexWrap: "wrap", justifyContent: "space-between" },
    nodeToolbar: {
        position: "absolute",
        flexDirection: "row",
        gap: 4,
        padding: 3,
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        zIndex: 30,
    },
    nodeToolBtn: { width: 28, height: 26, alignItems: "center", justifyContent: "center" },
    nodeToolGlyph: { color: c.text, fontSize: 14 },
    cardTitleBar: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(0,0,0,0.45)",
        paddingHorizontal: 5,
        paddingVertical: 3,
    },
    cardTitleText: { color: "#fff", fontSize: 9 },
    nodeCreateMenu: {
        position: "absolute",
        zIndex: 120,
        width: 288,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        padding: 10,
        shadowColor: "#000",
        shadowOpacity: 0.22,
        shadowRadius: 20,
        shadowOffset: { width: 0, height: 10 },
        elevation: 16,
    },
    nodeCreateHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 6,
        paddingVertical: 4,
    },
    nodeCreateTitle: { color: c.textDim, fontSize: font.sm, fontWeight: "700" },
    nodeCreateSection: {
        color: c.textDim,
        fontSize: font.sm,
        fontWeight: "700",
        paddingHorizontal: 6,
        marginTop: 10,
        marginBottom: 4,
    },
    nodeCreateRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 6,
        paddingVertical: 6,
        borderRadius: 14,
    },
    nodeCreateIcon: {
        width: 42,
        height: 42,
        borderRadius: 12,
        backgroundColor: c.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
    },
    nodeCreateRowTitle: { color: c.text, fontSize: font.md, fontWeight: "600" },
    nodeCreateRowDesc: { color: c.textDim, fontSize: font.xs, marginTop: 2 },
    connDot: {
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.borderSoft,
        alignItems: "center",
        justifyContent: "center",
    },
    connPlus: { fontSize: 13, lineHeight: 15, marginTop: -1 },
    connDotWrap: {
        position: "absolute",
        top: "50%",
        marginTop: -17,
        width: 34,
        height: 34,
        alignItems: "center",
        justifyContent: "center",
        zIndex: 25,
    },
    connDotWrapLeft: { left: 11 },
    connDotWrapRight: { right: 11 },
    linkHint: {
        position: "absolute",
        top: 12,
        alignSelf: "center",
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        zIndex: 35,
    },
    linkHintText: { color: c.text, fontSize: font.xs },
    connDotRing: {
        position: "absolute",
        left: -4,
        top: -4,
        width: 15,
        height: 15,
        borderRadius: 8,
        borderWidth: 2,
    },
    errorDot: { position: "absolute", right: 4, bottom: 4, width: 6, height: 6, borderRadius: 3 },
    batchBadge: { position: "absolute", right: 4, bottom: 4, minWidth: 22, paddingHorizontal: 4, borderRadius: 6, alignItems: "center" },
    batchBadgeText: { fontSize: 9, fontWeight: "700" },
    resizeHandle: {
        position: "absolute",
        width: 36,
        height: 36,
        zIndex: 60,
        alignItems: "center",
        justifyContent: "center",
    },
    resizeGrip: { width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
    camLabel: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    camRow: { flexDirection: "row", gap: gap.sm, flexWrap: "wrap" },
    camHint: { color: c.accent, fontSize: font.sm },
    previewBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", alignItems: "center", justifyContent: "center" },
    previewImage: { width: "100%", height: "80%" },
    miniWrap: { position: "absolute", right: gap.md, bottom: gap.md, alignItems: "flex-end", gap: gap.xs },
    miniZoomBtn: { backgroundColor: c.chipBg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
    miniZoomText: { color: c.text, fontSize: font.xs, fontWeight: "700" },
    miniMap: {
        width: 92,
        height: 92,
        borderRadius: radius.sm,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        overflow: "hidden",
    },
    emptyOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: gap.xs },
    emptyTitle: { color: c.text, fontSize: font.md, fontWeight: "600" },
    emptyText: { color: c.textFaint, fontSize: font.sm },
    selectionBar: {
        position: "absolute",
        alignSelf: "center",
        bottom: 96,
        flexDirection: "row",
        alignItems: "center",
        gap: gap.md,
        paddingHorizontal: gap.lg,
        paddingVertical: 8,
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 4,
    },
    selectionText: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    selectionAction: { color: c.accent, fontSize: font.sm, fontWeight: "600" },
    bottomRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: gap.lg, paddingTop: gap.sm, gap: gap.sm },
    toolStrip: { flex: 1, marginHorizontal: gap.sm },
    toolScroll: { paddingHorizontal: 2, gap: 6, alignItems: "center" },
    directorBody: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16, paddingHorizontal: 16 },
    directorText: { color: c.textDim, fontSize: 15, lineHeight: 22, textAlign: "center", fontWeight: "500" },
    directorBtn: {
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
        paddingHorizontal: 22,
        paddingVertical: 8,
    },
    directorBtnText: { color: c.text, fontSize: 15, fontWeight: "500" },
    ctxScrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 },
    ctxMenu: {
        position: "absolute",
        minWidth: 176,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        paddingVertical: 4,
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 10 },
        elevation: 10,
    },
    ctxItem: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 9 },
    ctxText: { color: c.text, fontSize: font.xs },
    barBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    agentBtn: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 34,
        paddingHorizontal: 12,
        borderRadius: radius.md,
        backgroundColor: c.accent,
        marginLeft: 4,
    },
    agentBtnText: { color: c.accentText, fontSize: font.sm, fontWeight: "600" },
    toolDivider: { width: 1, height: 22, backgroundColor: c.border, marginHorizontal: 2 },
    toolItem: {
        width: 48,
        paddingVertical: 4,
        borderRadius: radius.sm,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
    },
    toolLabel: { color: c.textFaint, fontSize: 9 },
    toolIcon: {
        width: 40,
        height: 40,
        borderRadius: radius.sm,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "transparent",
    },
    toolGlyph: { color: c.text, fontSize: font.lg },
    expandBtn: {
        paddingHorizontal: gap.md,
        paddingVertical: 8,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
    },
    expandText: { color: c.textDim, fontSize: font.xs, fontWeight: "600" },
    nodePanel: {
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
        backgroundColor: c.bg,
        paddingHorizontal: gap.md,
        paddingTop: gap.sm,
        gap: gap.xs,
    },
    nodePanelHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    nodePanelLabel: { color: c.textDim, fontSize: font.xs },
    nodePanelAdd: {
        width: 28,
        height: 28,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
    },
    nodePanelAddText: { color: c.textDim, fontSize: font.md },
    nodePanelTools: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        marginTop: 2,
    },
    nodePanelIcon: { color: c.textDim, fontSize: font.md, paddingHorizontal: 2 },
    nodePanelChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: gap.sm,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
        maxWidth: 150,
    },
    nodePanelChipText: { color: c.text, fontSize: font.xs },
    nodePanelChipChev: { color: c.textFaint, fontSize: font.xs },
    nodePanelSpacer: { flex: 1 },
    nodePanelSend: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
    nodePanelSendText: { color: c.accentText, fontSize: font.md, fontWeight: "800" },
    nodePanelInput: {
        backgroundColor: c.surface,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        color: c.text,
        fontSize: font.sm,
        paddingHorizontal: gap.md,
        paddingVertical: 9,
        minHeight: 44,
        maxHeight: 96,
        textAlignVertical: "top",
    },
    nodePanelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    nodePanelMeta: { color: c.textFaint, fontSize: font.xs, flexShrink: 1 },
    nodePanelBtn: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    nodePanelPrimary: { color: c.accent, fontSize: font.sm, fontWeight: "800" },
    disconnectRoot: { flex: 1, paddingHorizontal: 16, backgroundColor: c.bg },
    disconnectSeg: { flexDirection: "row", alignSelf: "center", borderRadius: 999, padding: 4, gap: 4 },
    disconnectSegItem: { paddingHorizontal: 18, paddingVertical: 6, borderRadius: 999 },
    disconnectSegText: { fontSize: 14, fontWeight: "600" },
    disconnectHint: { textAlign: "center", fontSize: 13, marginTop: 14, marginBottom: 12 },
    disconnectRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
    disconnectCheck: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
    disconnectCheckMark: { color: "#fff", fontSize: 13, fontWeight: "700" },
    disconnectThumb: { width: 64, height: 64, borderRadius: 10 },
    disconnectTitle: { flex: 1, fontSize: 15, fontWeight: "600" },
    disconnectNode: { position: "absolute", borderRadius: 10, overflow: "hidden" },
    disconnectCut: { position: "absolute", width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
    disconnectFooter: { flexDirection: "row", gap: 12, paddingTop: 12 },
    disconnectBtn: { flex: 1, height: 50, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
    disconnectBtnText: { fontSize: 15, fontWeight: "700" },    bottomBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.lg,
        paddingTop: gap.md,
        backgroundColor: c.bg,
    },
    addBtn: {
        width: 46,
        height: 46,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: c.border,
    },
    addBtnText: { color: c.text, fontSize: 22, marginTop: -2 },
    bottomRight: { flexDirection: "row", gap: gap.sm, alignItems: "center" },
    smallRound: {
        width: 42,
        height: 36,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "transparent",
    },
    smallIcon: { color: c.text, fontSize: font.md },
    promptCard: {
        marginHorizontal: 12,
        marginTop: gap.xs,
        marginBottom: gap.sm,
        padding: gap.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        gap: gap.sm,
        shadowColor: "#000",
        shadowOpacity: 0.08,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 3,
    },
    nodePromptCard: {
        position: "absolute",
        zIndex: 70,
        marginHorizontal: 0,
        marginTop: 0,
        marginBottom: 0,
        elevation: 12,
    },
    promptRefLabel: { color: c.textDim, fontSize: 11, fontWeight: "500", marginBottom: 6 },
    promptCollapsedRow: { flexDirection: "row", alignItems: "center", gap: gap.sm, minHeight: 34, paddingHorizontal: 2 },
    promptCollapsedText: { flex: 1, fontSize: font.sm },
    promptRefRow: { flexDirection: "row", gap: gap.sm, alignItems: "center", minHeight: 48, paddingBottom: 4, paddingRight: gap.sm },
    promptRefTile: {
        width: 44,
        height: 44,
        borderRadius: 10,
        backgroundColor: c.surfaceAlt,
    },
    mentionThumb: { width: 36, height: 36, borderRadius: 6, backgroundColor: c.surfaceAlt },
    promptRefWrap: {
        width: 48,
        height: 48,
        borderWidth: 2,
        borderColor: "transparent",
        borderRadius: 14,
    },
    promptRefPress: { flex: 1, borderRadius: 10, overflow: "hidden" },
    promptRefIndex: {
        position: "absolute",
        top: 3,
        left: 3,
        height: 15,
        minWidth: 20,
        paddingHorizontal: 4,
        borderRadius: 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    promptRefIndexText: { color: "#ffffff", fontSize: 9, lineHeight: 13, fontWeight: "700" },
    promptRefRemove: {
        position: "absolute",
        top: 1,
        right: 1,
        width: 18,
        height: 18,
        borderRadius: 9,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0, 0, 0, 0.72)",
        zIndex: 4,
    },
    promptRefAddTile: {
        width: 56,
        height: 48,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
    },
    promptRefAddText: { fontSize: 9, lineHeight: 11, fontWeight: "500" },
    promptToolRow: { flexDirection: "row", alignItems: "center", gap: gap.sm, marginTop: 8 },
    promptTools: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingRight: gap.sm },
    promptIconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    boardScrim: { position: "absolute", top: -2000, left: -2000, right: -2000, bottom: -2000, zIndex: 60 },
    boardPop: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: "100%",
        marginBottom: 8,
        zIndex: 61,
        padding: 14,
        borderRadius: radius.lg,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.16,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
        elevation: 16,
    },
    boardPopHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 4 },
    boardPopTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    boardRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.borderSoft },
    boardRowText: { color: c.text, fontSize: font.sm, flex: 1 },
    mentionMenu: {
        position: "absolute",
        left: 0,
        bottom: "100%",
        marginBottom: 8,
        width: 256,
        maxWidth: "100%",
        maxHeight: 224,
        zIndex: 61,
        padding: 4,
        borderRadius: 12,
        backgroundColor: c.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.16,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
        elevation: 16,
    },
    mentionRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 48,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
    },
    mentionRowActive: { backgroundColor: c.surfaceAlt },
    mentionRowText: { flex: 1, minWidth: 0 },
    mentionRowLabel: { color: c.text, fontSize: 12, fontWeight: "600" },
    mentionRowSub: { color: c.textDim, fontSize: 11, marginTop: 2 },
    promptChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 40,
        paddingHorizontal: 12,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        maxWidth: 176,
    },
    promptChipText: { color: c.text, fontSize: font.sm },
    promptSend: {
        minWidth: 64,
        paddingHorizontal: 16,
        height: 40,
        borderRadius: radius.pill,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
    zoomIconBtn: { width: 30, height: 30, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
    zoomIconText: { color: c.textDim, fontSize: font.md },
}));
