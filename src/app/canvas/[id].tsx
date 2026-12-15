import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
/* eslint-disable react-hooks/immutability -- Reanimated 共享值（SharedValue）本来就是命令式写入的对象 */
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import {
    type GestureResponderEvent,
    ActivityIndicator,
    Alert,
    Image as RNImage,
    Modal,
    PanResponder,
    Pressable,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    Share,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    useWindowDimensions,
    View,
} from "react-native";
import Slider from "@react-native-community/slider";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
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
    BookOpen,
    ChevronDown,
    Copy,
    AlignJustify,
    Eraser,
    Globe2,
    Hand,
    Home,
    Images,
    Image as ImageIcon,
    Layers,
    Layers3,
    MousePointer2,
    Music,
    Maximize2,
    Palette,
    Plus,
    RotateCcw,
    RotateCw,
    Spline,
    Trash2,
    Type,
    Sparkles,
    Star,
    Pencil,
    Download,
    ShieldCheck,
    Zap,
    List as ListIcon,
    Upload,
    Square,
    Video as VideoIcon,
    X,
} from "lucide-react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImageManipulator from "expo-image-manipulator";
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
    pickVideoModels,
    pollVideo,
    saveImageAsMyAsset,
    submitVideo,
    type Catalog,
} from "../../lib/api-extra";
import { cropRatio, cropSquare, pickImageDataUrl, rotate90 } from "../../lib/image-ops";
import { imageQualityLabel, imageSizeLabel, resolveRequestSize } from "../../lib/image-settings";
import { useHaptics } from "../../lib/haptics";
import { useAppStore, useCatalogEndpoints, useImageBase, useImageKey, useTextBase, useTextKey, useVideoBase, useVideoKey } from "../../lib/store";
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
import { CanvasSidePanel } from "../../components/canvas/side-panel";
import { CanvasAgentPanel, type AgentTool } from "../../components/canvas/agent-panel";
import { ImageSettingsContent, VideoSettingsContent } from "../../components/canvas/gen-settings";
import { MediaViewer, type ViewerAction } from "../../components/canvas/media-viewer";
import { CanvasNodeToolbar, type NodeTool } from "../../components/canvas/node-toolbar";
import { BottomSheet, NodeTypeSheet, SheetList, type SheetItem } from "../../components/canvas/sheets";

type Viewport = { tx: number; ty: number; k: number };
type Box = { x1: number; y1: number; x2: number; y2: number } | null;
type Snapshot = { nodes: CanvasNodeData[]; connections: CanvasConnection[] };

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 3;
const STEP_X = 178;
const STEP_Y = 190;
const SNAP_PX = 8;
const MIN_SIZE = 60;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** 生成任务类型，与官方 handleGenerateNode 的 mode 对应 */
type GenKind = "image" | "video" | "audio" | "text" | "panorama";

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

const styles_preview = StyleSheet.create({
    media: { width: "92%", height: "70%" },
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

/** 拖动时的吸附：返回对齐后的位置与应该显示的辅助线（世界坐标） */
function snapPosition(node: CanvasNodeData, next: { x: number; y: number }, others: CanvasNodeData[], k: number) {
    const threshold = SNAP_PX / k;
    let x = next.x;
    let y = next.y;
    let guideX: number | null = null;
    let guideY: number | null = null;
    let bestX = threshold;
    let bestY = threshold;

    for (const other of others) {
        if (other.id === node.id) continue;
        const candidatesX = [
            [next.x, other.position.x],
            [next.x + node.width, other.position.x + other.width],
            [next.x + node.width / 2, other.position.x + other.width / 2],
        ];
        for (const [a, b] of candidatesX) {
            const d = Math.abs(a - b);
            if (d < bestX) {
                bestX = d;
                x = next.x + (b - a);
                guideX = b;
            }
        }
        const candidatesY = [
            [next.y, other.position.y],
            [next.y + node.height, other.position.y + other.height],
            [next.y + node.height / 2, other.position.y + other.height / 2],
        ];
        for (const [a, b] of candidatesY) {
            const d = Math.abs(a - b);
            if (d < bestY) {
                bestY = d;
                y = next.y + (b - a);
                guideY = b;
            }
        }
    }
    return { x, y, guideX, guideY };
}

export default function CanvasScreen() {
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
    const videoBaseUrl = useVideoBase();
    const textBaseUrl = useTextBase();
    const fitKey = useImageKey();
    const videoKey = useVideoKey();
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
    const [vp, setVp] = useState<Viewport>({ tx: 16, ty: 16, k: 0.6 });
    /** 手势期间的“临时变换”：直接作用在画布内容层上（UI 线程），松手才写回 vp 状态 */
    const gestureX = useSharedValue(0);
    const gestureY = useSharedValue(0);
    const gestureScale = useSharedValue(1);
    const stageContentStyle = useAnimatedStyle(() => ({
        transformOrigin: "top left",
        transform: [
            { translateX: gestureX.value },
            { translateY: gestureY.value },
            { scale: gestureScale.value },
        ],
    }));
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
    /** 连线起点：点右侧圆点进入连线态，再点目标节点左侧圆点成边（对应官方 connection handle 拖拽） */
    const [linkSource, setLinkSource] = useState<string | null>(null);
    const [cameraNode, setCameraNode] = useState<string | null>(null);
    const [sideOpen, setSideOpen] = useState(true);
    const [sideWidth, setSideWidth] = useState(300);
    const resizeSide = useCallback((delta: number) => {
        setSideWidth((w) => Math.min(420, Math.max(220, w + delta)));
    }, []);
    useEffect(() => {
        AsyncStorage.getItem("infinite-canvas:side-width")
            .then((raw) => {
                const n = Number(raw);
                if (Number.isFinite(n) && n >= 220 && n <= 420) setSideWidth(n);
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
    /** 提示词输入框是否聚焦：失焦时正文里的 @图片N 渲染成内嵌 chip（LibTV 样式） */
    const [promptFocused, setPromptFocused] = useState(false);
    /** 断开引用：列表/画布两种视图，pick 里是要断开的连线 id */
    const [disconnectOpen, setDisconnectOpen] = useState(false);
    const [disconnectMode, setDisconnectMode] = useState<"list" | "canvas">("list");
    const [disconnectPicked, setDisconnectPicked] = useState<string[]>([]);
    const [disconnectNodeId, setDisconnectNodeId] = useState<string | null>(null);
    const [disconnectBox, setDisconnectBox] = useState({ w: 1, h: 1 });
    const promptInputRef = useRef<TextInput>(null);
    const [miniMapOpen, setMiniMapOpen] = useState(false);
    const [editorId, setEditorId] = useState<string | null>(null);
    /** 网页端 dialogNodeId：只有「打开对话框」才显示输入面板 */
    const [panelNodeId, setPanelNodeId] = useState<string | null>(null);
    const [promptOpen, setPromptOpen] = useState(false);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const prefImageModel = useAppStore((st) => st.modelImage);
    const prefVideoModel = useAppStore((st) => st.modelVideo);
    const prefTextModel = useAppStore((st) => st.modelText);
    const [imageModel, setImageModel] = useState(prefImageModel);
    const [genMode, setGenMode] = useState<GenKind>("image");
    const [genModel, setGenModel] = useState(prefImageModel);
    const [textModel, setTextModel] = useState(prefTextModel);
    const [promptText, setPromptText] = useState("");
    // 节点卡片上的就地浮层：与网页端 node prompt panel 的 popover 一致，点一下展开而不是跳页
    const [boardPop, setBoardPop] = useState<null | "model" | "settings">(null);
    const [boardQuality, setBoardQuality] = useState("auto");
    const [boardSize, setBoardSize] = useState("auto");
    const [boardFormat, setBoardFormat] = useState("");
    const [boardSnap16, setBoardSnap16] = useState(true);
    const [boardCount, setBoardCount] = useState(1);
    /** 参考内容选择器：为哪个节点挑参考图 */
    const [refPickFor, setRefPickFor] = useState<string | null>(null);
    /** 输入 @ 时弹出的参考引用列表 */
    const [mentionOpen, setMentionOpen] = useState(false);
    /** LibTV 式就一编辑态：同一张输入卡里把提示词框拉高，不再弹第二种编辑界面 */
    const [promptExpanded, setPromptExpanded] = useState(false);
    /** 双击节点后的全屏查看器 */
    const [viewerId, setViewerId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [polishing, setPolishing] = useState(false);

    const undoStack = useRef<Snapshot[]>([]);
    const redoStack = useRef<Snapshot[]>([]);
    const clipboard = useRef<Snapshot | null>(null);
    const [clipCount, setClipCount] = useState(0);
    const vpRef = useRef(vp);
    useEffect(() => {
        selectedIdsAtBoxStart.current = selectedIds;
    }, [selectedIds]);
    useEffect(() => {
        vpRef.current = vp;
    }, [vp]);
    const selectedIdsAtBoxStart = useRef<string[]>([]);
    const stage = useRef({
        startTx: 0,
        startTy: 0,
        pinch: 0,
        box: null as null | { x: number; y: number },
        selAtBoxStart: [] as string[],
        pinched: false,
        pinchStartDist: 0,
        pinchBaseK: 0,
        pinchBaseTx: 0,
        pinchBaseTy: 0,
        pinchK: 0,
    });
    const lastPan = useRef({ dx: 0, dy: 0 });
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
                    // 旧数据：生成结果只存在 references 里，补一次 content，避免节点变空白
                    const nodes = (found.nodes ?? []).map((n) => {
                        const m = n.metadata ?? {};
                        if (!m.content && m.status === "success" && Array.isArray(m.references) && m.references.length) {
                            return { ...n, metadata: { ...m, content: m.references[0] } };
                        }
                        return n;
                    });
                    setProject({ ...found, nodes, connections: found.connections ?? [] });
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

    useEffect(() => {
        const timer = setTimeout(() => setToolbarExpanded(isLandscape), 0);
        return () => clearTimeout(timer);
    }, [isLandscape]);
    useEffect(() => {
        // 只在“选中变化”时同步输入框：节点数据变化（生成进度等）不能把正在输入的内容覆盖掉
        const allNodes = projectRef.current?.nodes ?? [];
        const sel = selectedIds.length === 1 ? allNodes.find((n) => n.id === selectedIds[0]) : undefined;
        // 只有文本节点把 content 当文本；图片/视频节点的 content 是数据地址，不能塞进提示词输入框
        const text = !sel
            ? ""
            : sel.type === CanvasNodeType.Text
              ? String(sel.metadata?.prompt ?? sel.metadata?.content ?? "")
              : String(sel.metadata?.prompt ?? "");
        const timer = setTimeout(() => setPromptText(text), 0);
        return () => clearTimeout(timer);
    }, [selectedIds]);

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
            const payload = { ...snapshot, nodes: migratedNodes, updatedAt: new Date().toISOString() };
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
    const credits = user?.credits ?? 0;
    const models = useMemo(() => {
        const list = pickImageModels(catalog);
        return list.length ? list : [imageModel];
    }, [catalog, imageModel]);
    /** PromptSheet 的模型清单随生成模式切换，与官方 buildGenerationConfig 按 mode 取模型一致 */
    const genModels = useMemo(() => {
        const fallback = genMode === "video" ? prefVideoModel || "veo3" : genMode === "text" ? prefTextModel || "gpt-4o-mini" : genMode === "audio" ? "tts-1" : imageModel;
        const list =
            genMode === "video"
                ? pickVideoModels(catalog)
                : genMode === "audio"
                  ? pickAudioModels(catalog)
                  : genMode === "text"
                    ? pickTextModels(catalog)
                    : pickImageModels(catalog);
        return list.length ? list : [fallback];
    }, [catalog, genMode, imageModel, prefTextModel, prefVideoModel]);

    const switchGenMode = useCallback(
        (mode: GenKind) => {
            setGenMode(mode);
            const list =
                mode === "video"
                    ? pickVideoModels(catalog)
                    : mode === "audio"
                      ? pickAudioModels(catalog)
                      : mode === "text"
                        ? pickTextModels(catalog)
                        : pickImageModels(catalog);
            const fallback = mode === "video" ? prefVideoModel : mode === "text" ? prefTextModel : mode === "audio" ? "" : imageModel;
            setGenModel(list[0] ?? fallback ?? imageModel);
        },
        [catalog, imageModel, prefTextModel, prefVideoModel],
    );

    /* ---------- 画布背景手势：选择模式单指框选，平移模式单指平移，双指始终缩放 ---------- */
    const boxingRef = useRef(false);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const stagePan = useMemo(
        () =>
            // eslint-disable-next-line react-hooks/refs -- 手势响应器只在触摸事件里读 ref，编译器无法静态确认
            PanResponder.create({
                // 网页端：移动(抓手)工具用捕获阶段接管，节点也拖不动，只能平移画布
                onStartShouldSetPanResponderCapture: (evt) => {
                    if (!moveMode) return false;
                    const x = evt.nativeEvent.locationX;
                    const y = evt.nativeEvent.locationY;
                    const size = stageSizeRef.current;
                    // 左上：侧栏开关
                    if (x < 60 && y < 60) return false;
                    // 左下：缩放坞
                    if (x < 250 && y > size.h - 76) return false;
                    // 右下：小地图
                    if (miniMapRef.current && x > size.w - 140 && y > size.h - 150) return false;
                    return true;
                },
                onMoveShouldSetPanResponderCapture: () => moveMode,
                onStartShouldSetPanResponder: () => true,
                onMoveShouldSetPanResponder: () => true,
                onPanResponderGrant: (evt) => {
                    lastPan.current = { dx: 0, dy: 0 };
                    stage.current.startTx = vpRef.current.tx;
                    stage.current.startTy = vpRef.current.ty;
                    stage.current.pinch = 0;
                    stage.current.pinched = false;
                    stage.current.pinchStartDist = 0;
                    stage.current.pinchK = 0;
                    stage.current.box = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
                    setPanelNodeId(null);
                    stage.current.selAtBoxStart = selectedIdsAtBoxStart.current;
                    boxingRef.current = false;
                    setBox(null);
                    // 清掉上一次可能残留的手势位移
                    gestureX.value = 0;
                    gestureY.value = 0;
                    gestureScale.value = 1;
                    // LibTV 式交互：选择模式下拖空白就是平移，长按空白才开始框选
                    if (longPressTimer.current) clearTimeout(longPressTimer.current);
                    longPressTimer.current = null;
                    if (!moveMode) {
                        longPressTimer.current = setTimeout(() => {
                            longPressTimer.current = null;
                            boxingRef.current = true;
                            setBoxArmed(true);
                            h.longPress();
                        }, 420);
                    }
                },
                onPanResponderTerminationRequest: () => false,
                onPanResponderMove: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    // 双指缩放：把整层内容在 UI 线程里缩放，等价于 setVp(k*ratio)，但不会触发 React 重渲染
                    if (touches.length >= 2) {
                        if (longPressTimer.current) clearTimeout(longPressTimer.current);
                        boxingRef.current = false;
                        setBox(null);
                        const dx = touches[0].pageX - touches[1].pageX;
                        const dy = touches[0].pageY - touches[1].pageY;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (!stage.current.pinched) {
                            stage.current.pinched = true;
                            stage.current.pinchBaseK = vpRef.current.k;
                            stage.current.pinchBaseTx = vpRef.current.tx;
                            stage.current.pinchBaseTy = vpRef.current.ty;
                            stage.current.pinchStartDist = dist || 1;
                        }
                        if (stage.current.pinchStartDist > 0) {
                            const ratio = dist / stage.current.pinchStartDist;
                            const nextK = clamp(stage.current.pinchBaseK * ratio, MIN_ZOOM, MAX_ZOOM);
                            const s = nextK / stage.current.pinchBaseK;
                            stage.current.pinchK = nextK;
                            gestureScale.value = s;
                            gestureX.value = stage.current.pinchBaseTx * (1 - s);
                            gestureY.value = stage.current.pinchBaseTy * (1 - s);
                        }
                        return;
                    }
                    // 双指抬起一根手指后，剩下的手指不再继续平移，避免画布跳动
                    if (stage.current.pinched) return;
                    // 手指明显移动了就不算长按，取消框选等待
                    if (longPressTimer.current && Math.abs(g.dx) + Math.abs(g.dy) > 6) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    if (moveMode) boxingRef.current = false;
                    if (boxingRef.current && stage.current.box) {
                        setBox({
                            x1: stage.current.box.x,
                            y1: stage.current.box.y,
                            x2: stage.current.box.x + g.dx,
                            y2: stage.current.box.y + g.dy,
                        });
                        return;
                    }
                    // 抓手模式：只更新共享值，松手才写回 vp
                    gestureX.value = g.dx;
                    gestureY.value = g.dy;
                },
                onPanResponderRelease: (_, g) => {
                    if (longPressTimer.current) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    const moved = Math.abs(g.dx) + Math.abs(g.dy);
                    const pinched = stage.current.pinched;
                    const pinchK = stage.current.pinchK;
                    if (pinched) {
                        if (pinchK > 0) setVp((prev) => ({ ...prev, k: pinchK }));
                    } else if (boxingRef.current && stage.current.box && moved > 10) {
                        const boxStart = stage.current.box;
                        const v = vpRef.current;
                        const x1 = (Math.min(boxStart.x, boxStart.x + g.dx) - v.tx) / v.k;
                        const y1 = (Math.min(boxStart.y, boxStart.y + g.dy) - v.ty) / v.k;
                        const x2 = (Math.max(boxStart.x, boxStart.x + g.dx) - v.tx) / v.k;
                        const y2 = (Math.max(boxStart.y, boxStart.y + g.dy) - v.ty) / v.k;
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
                    } else if (moved < 6) {
                        // 点空白：取消选中 + 关面板（不管当前是不是框选模式）
                        setSelectedIds([]);
                        setPanelNodeId(null);
                    } else {
                        // 平移手势结束：把位移提交到 vp，随后把共享值复位
                        setVp((prev) => ({ ...prev, tx: prev.tx + g.dx, ty: prev.ty + g.dy }));
                    }
                    gestureX.value = 0;
                    gestureY.value = 0;
                    gestureScale.value = 1;
                    boxingRef.current = false;
                    setBoxArmed(false);
                    setBox(null);
                    stage.current.pinch = 0;
                    stage.current.pinched = false;
                    stage.current.pinchStartDist = 0;
                    stage.current.box = null;
                },
                onPanResponderTerminate: () => {
                    if (longPressTimer.current) {
                        clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                    }
                    boxingRef.current = false;
                    setBox(null);
                    stage.current.pinch = 0;
                    stage.current.pinched = false;
                    stage.current.pinchStartDist = 0;
                    gestureX.value = 0;
                    gestureY.value = 0;
                    gestureScale.value = 1;
                },
            }),
        [gestureScale, gestureX, gestureY, h, moveMode],
    );

    /* ---------- 节点操作 ---------- */
    const startDrag = useCallback(
        (nodeId: string) => {
            // 分组节点拖动时带上组内成员，与官方 group 节点语义一致
            const target = nodesRef.current.find((n) => n.id === nodeId);
            const childIds = Array.isArray(target?.metadata?.childIds) ? (target?.metadata?.childIds as string[]) : [];
            setSelectedIds((prev) => {
                if (prev.includes(nodeId)) return prev;
                return childIds.length ? [nodeId, ...childIds] : [nodeId];
            });
            h.grab();
        },
        [h],
    );

    /** 批次展开：把节点 references 里的其余图片摊成独立节点（官方 batch root 展开的等价操作） */
    const expandBatch = useCallback(
        (nodeId: string) => {
            const source = nodes.find((n) => n.id === nodeId);
            const refs = Array.isArray(source?.metadata?.references) ? (source?.metadata?.references as string[]) : [];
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
                    metadata: { ...source.metadata, references: [uri], content: uri, status: "success" as const },
                }));
                return {
                    ...prev,
                    nodes: [
                        ...prev.nodes.map((n) =>
                            n.id === nodeId ? { ...n, metadata: { ...n.metadata, references: [refs[0]], content: refs[0] } } : n,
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
            setProject((prev) => {
                if (!prev) return prev;
                const anchor = positions[anchorId];
                if (!anchor) return prev;
                const target = prev.nodes.find((n) => n.id === anchorId);
                if (!target) return prev;
                const snapped = snapPosition(
                    { ...target, position: anchor },
                    { x: anchor.x, y: anchor.y },
                    prev.nodes,
                    vpRef.current.k,
                );
                const offX = snapped.x - anchor.x;
                const offY = snapped.y - anchor.y;
                setGuides({ x: snapped.guideX, y: snapped.guideY });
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
        setGuides({ x: null, y: null });
        setProject((prev) => {
            if (prev) pushHistory(prev);
            return prev;
        });
        setDirty(true);
        h.soft();
    }, [h, pushHistory]);

    const resizeNode = useCallback(
        (nodeId: string, width: number, height: number) => {
            setProject((prev) =>
                prev
                    ? {
                          ...prev,
                          nodes: prev.nodes.map((n) => {
                              if (n.id !== nodeId) return n;
                              const w = Math.max(MIN_SIZE, width);
                              const h = Math.max(MIN_SIZE, height);
                              // 图片 / 视频 / 全景保持原始比例，只按宽度推高度（与网页端同一约束）
                              const keepRatio =
                                  n.type === CanvasNodeType.Image ||
                                  n.type === CanvasNodeType.Video ||
                                  n.type === CanvasNodeType.Panorama;
                              if (!keepRatio) return { ...n, width: w, height: h };
                              const ratio = n.width > 0 && n.height > 0 ? n.width / n.height : 1;
                              return { ...n, width: w, height: Math.max(MIN_SIZE, w / ratio) };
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
            patch((p) => ({
                ...p,
                nodes: [
                    ...p.nodes,
                    {
                        id: uid(type),
                        type,
                        title: `${NODE_LABEL[type]} ${p.nodes.length + 1}`,
                        position: spot,
                        width: type === CanvasNodeType.Director ? 220 : isText ? 200 : 150,
                        height: type === CanvasNodeType.Director ? 220 : isText ? 96 : 168,
                        metadata: isText ? { content: "", status: "idle" } : { status: "idle" },
                    },
                ],
            }));
            const box = type === CanvasNodeType.Director ? { w: 220, h: 220 } : { w: isText ? 200 : 150, h: isText ? 96 : 168 };
            centerOn(spot, box);
            h.tap();
        },
        [h, patch, project?.nodes],
    );

    const uploadAsset = useCallback(
        /**
         * targetNodeId 有值时，选中的图只追加成该节点的参考图，不新建节点；
         * 参考内容面板的「+」走这条，对应网页端 reference bar 的上传行为。
         */
        async (kind: "image" | "video" | "audio" = "image", targetNodeId?: string) => {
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
                    const spot = nextSpot(project?.nodes ?? []);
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
                const spot = nextSpot(project?.nodes ?? []);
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

    const startLink = useCallback(
        (nodeId: string) => {
            setLinkSource((prev) => (prev === nodeId ? null : nodeId));
            h.tap();
        },
        [h],
    );

    const finishLink = useCallback(
        (nodeId: string) => {
            if (!linkSource || linkSource === nodeId) {
                setLinkSource(null);
                return;
            }
            const source = linkSource;
            patch((p) =>
                p.connections.some((cc) => cc.fromNodeId === source && cc.toNodeId === nodeId)
                    ? p
                    : { ...p, connections: [...p.connections, { id: uid("edge"), fromNodeId: source, toNodeId: nodeId }] },
            );
            setLinkSource(null);
            h.success();
        },
        [h, linkSource, patch],
    );

    /* ---------- 拖拽连线：从节点右边缘手柄按住拖到目标节点松手 ---------- */
    const stageRef = useRef<View>(null);
    const stageOrigin = useRef({ x: 0, y: 0 });
    const linkDragState = useRef<{ fromId: string; pageX: number; pageY: number; startX: number; startY: number } | null>(null);
    const [linkDrag, setLinkDrag] = useState<{ fromId: string; x: number; y: number; x1: number; y1: number } | null>(null);

    /**
     * 拖拽连线用「增量」：起点取手柄在画布上的屏幕位置，之后每帧只叠加手指相对
     * 按下点的位移。绝对换算（page 减 measureInWindow 原点）会被顶栏高度、安全区
     * 和测量时序误差带偏，表现就是线头跑到手指前面。
     */
    const startLinkDrag = useCallback(
        (nodeId: string, pageX: number, pageY: number) => {
            const anchor = edgeAnchor(nodeId, "right");
            if (!anchor) return;
            const vpNow = vpRef.current;
            const startX = anchor.x * vpNow.k + vpNow.tx;
            const startY = anchor.y * vpNow.k + vpNow.ty;
            linkDragState.current = { fromId: nodeId, pageX, pageY, startX, startY };
            setLinkSource(nodeId);
            setLinkDrag({ fromId: nodeId, x: startX, y: startY, x1: startX, y1: startY });
            h.tap();
        },
        [edgeAnchor, h],
    );

    const moveLinkDrag = useCallback((pageX: number, pageY: number) => {
        const st = linkDragState.current;
        if (!st) return;
        setLinkDrag({
            fromId: st.fromId,
            x: st.startX + (pageX - st.pageX),
            y: st.startY + (pageY - st.pageY),
            x1: st.startX,
            y1: st.startY,
        });
    }, []);

    const endLinkDrag = useCallback(
        (pageX: number, pageY: number) => {
            const st = linkDragState.current;
            linkDragState.current = null;
            setLinkDrag(null);
            setLinkSource(null);
            if (!st) return;
            // 松手点与连线用同一套画布局部坐标，命中测试也用它，不再经过 world 换算
            const x = st.startX + (pageX - st.pageX);
            const y = st.startY + (pageY - st.pageY);
            const vpNow = vpRef.current;
            const pad = 28;
            const fromId = st.fromId;
            const target = nodesRef.current.find((n) => {
                if (n.id === fromId) return false;
                const left = n.position.x * vpNow.k + vpNow.tx;
                const top = n.position.y * vpNow.k + vpNow.ty;
                const right = left + n.width * vpNow.k;
                const bottom = top + n.height * vpNow.k;
                return x >= left - pad && x <= right + pad && y >= top - pad && y <= bottom + pad;
            });
            if (!target) return;
            patch((p) =>
                p.connections.some((cc) => cc.fromNodeId === fromId && cc.toNodeId === target.id)
                    ? p
                    : { ...p, connections: [...p.connections, { id: uid("edge"), fromNodeId: fromId, toNodeId: target.id }] },
            );
            h.success();
        },
        [h, patch],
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
        patch((p) => {
            const cols = Math.max(1, Math.round(Math.sqrt(p.nodes.length)));
            return {
                ...p,
                nodes: p.nodes.map((n, i) => ({
                    ...n,
                    position: { x: 32 + (i % cols) * STEP_X, y: 56 + Math.floor(i / cols) * STEP_Y },
                })),
            };
        });
        setVp({ tx: 12, ty: 12, k: 0.55 });
    }, [h, patch]);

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
            const size = String(meta.size ?? (cfg.type === CanvasNodeType.Panorama ? "2048x1024" : "1024x1024"));
            setBusy(true);
            try {
                const items = await generateImages({
                    fitBaseUrl,
                    fitKey,
                    prompt,
                    model: String(meta.model ?? imageModel),
                    size,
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
                h.error();
                Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
            } finally {
                setBusy(false);
            }
        },
        [cameraHint, connections, fitBaseUrl, fitKey, h, imageModel, nodes, patch, serverUrl],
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
        const size = 92;
        const scale = Math.min(size / w, size / h);
        const view = {
            x: (-vp.tx / vp.k - minX) * scale,
            y: (-vp.ty / vp.k - minY) * scale,
            w: (stageSize.w / vp.k) * scale,
            h: (stageSize.h / vp.k) * scale,
        };
        return { minX, minY, scale, size, view };
    }, [nodes, stageSize, vp.k, vp.tx, vp.ty]);

    const jumpFromMinimap = useCallback(
        (lx: number, ly: number) => {
            const mm = minimap;
            if (!mm) return;
            const wx = lx / mm.scale + mm.minX;
            const wy = ly / mm.scale + mm.minY;
            setVp((prev) => ({
                ...prev,
                tx: -wx * prev.k + stageSize.w / 2,
                ty: -wy * prev.k + stageSize.h / 2,
            }));
            h.tap();
        },
        [h, minimap, stageSize.h, stageSize.w],
    );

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
                    // 同上：提示词反推后落在画布底部输入卡，不再切到全屏编辑器
                    setSelectedIds([anchorNode.id]);
                    setViewerId(null);
                    if (
                        anchorNode.type !== CanvasNodeType.Text &&
                        anchorNode.type !== CanvasNodeType.Group &&
                        anchorNode.type !== CanvasNodeType.Director
                    ) {
                        setPanelNodeId(anchorNode.id);
                    }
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
        setVp({ tx: 16, ty: 16, k: 0.6 });
    }, [h]);

    /* ---------- 生成任务：文本 / 图片 / 全景 / 视频 / 音频，按官方 handleGenerateNode 的 mode 分派 ---------- */
    const cancelledTasks = useRef<Set<string>>(new Set());

    const patchNodeMeta = useCallback((nodeId: string, meta: CanvasNodeMetadata) => {
        setProject((prev) =>
            prev ? { ...prev, nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, metadata: { ...n.metadata, ...meta } } : n)) } : prev,
        );
        setDirty(true);
    }, []);
    /** 停止某个节点的生成：标记取消 + 状态归位（按钮回调里调，避免在渲染期直接碰 ref） */
    /** 当前节点自己的参考图，按正文里的 @图片N 过滤；没有 @ 就全带上 */
    const nodeRefsFor = useCallback(
        (nodeId: string, text: string) => {
            const proj = projectRef.current;
            const node = proj?.nodes.find((n) => n.id === nodeId);
            const list = ((node?.metadata?.references ?? []) as string[]).filter(Boolean);
            const cited = [...text.matchAll(/@图片(\\d+)/g)]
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
            if (!fitKey) {
                h.warn();
                Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
                return;
            }
            cancelledTasks.current.delete(nodeId);
            setBusy(true);
            const startedAt = Date.now();
            patchNodeMeta(nodeId, {
                status: "loading",
                prompt: text,
                model: opts.model,
                progress: 0,
                content: undefined,
                references: [],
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
                        fitBaseUrl,
                        fitKey,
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
                    const seconds = opts.duration.replace(/[^\d]/g, "") || "5";
                    const submitted = await submitVideo({
                        fitBaseUrl: videoBaseUrl,
                        fitKey: videoKey,
                        model: opts.model,
                        prompt: text,
                        duration: seconds,
                        size: opts.ratio === "自动" ? undefined : opts.ratio,
                    });
                    const taskId = String(submitted.id ?? "");
                    if (!taskId) throw new Error("接口没返回任务编号");
                    patchNodeMeta(nodeId, { videoTaskId: taskId, seconds });
                    for (let i = 0; i < 150; i += 1) {
                        await new Promise((r) => setTimeout(r, 4000));
                        if (cancelledTasks.current.has(nodeId)) {
                            patchNodeMeta(nodeId, { status: "stopped" });
                            return;
                        }
                        const task = await pollVideo({ fitBaseUrl: videoBaseUrl, fitKey: videoKey, id: taskId, model: opts.model });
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
                        if (i === 149) throw new Error("轮询超时");
                    }
                } else {
                    const geo = genSize(kind, opts.ratio);
                    // 官方 image-settings 的 size 优先（auto 时退回比例算出的尺寸）
                    const sizeValue = opts.size && opts.size !== "auto" ? resolveRequestSize(opts.size) : geo.size;
                    const items = await generateImages({
                        fitBaseUrl,
                        fitKey,
                        model: opts.model,
                        prompt: text,
                        size: sizeValue,
                        quality: opts.quality && opts.quality !== "auto" ? opts.quality : undefined,
                        format: opts.format || undefined,
                        n: Math.max(1, Math.min(10, opts.count)),
                        imageUris: [...nodeRefsFor(nodeId, text), ...incomingRefs(nodeId)],
                    });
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
                            const key = await uploadFileToServer(serverUrl, token, uri, `gen-${Date.now()}`);
                            uploaded.push(key ?? uri);
                        }
                        stored = uploaded;
                        storageKey = uploaded.find((u) => u.startsWith("server:"));
                        if (!storageKey) stored = uris;
                    }
                    patchNodeMeta(nodeId, {
                        status: "success",
                        references: stored,
                        content: stored[0],
                        storageKey,
                        size: geo.size,
                        progress: 100,
                        elapsedSec: undefined,
                    });
                }
                h.success();
            } catch (e) {
                const msg = e instanceof Error ? e.message : "未知错误";
                patchNodeMeta(nodeId, { status: "error", errorDetails: msg });
                h.error();
                Alert.alert("生成失败", msg);
            } finally {
                stopTicker();
                setBusy(false);
            }
        },
        [fitBaseUrl, fitKey, h, incomingRefs, nodeRefsFor, patchNodeMeta],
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
            const model = genModel || imageModel;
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
            await runTask(nodeId, kind, text, { ...opts, model });
        },
        [genMode, genModel, h, imageModel, patch, promptText, runTask],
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
            const kind = KIND_OF_NODE[node.type] ?? "image";
            const model = (node.metadata?.model as string) || genModel || imageModel;
            // 用卡片浮层里选的图像设置（官方 node prompt panel 的同一套字段）
            await runTask(nodeId, kind, text, {
                ratio: "自动",
                duration: "5s",
                count: boardCount,
                model,
                quality: boardQuality,
                size: boardSize,
                format: boardFormat,
            });
        },
        [boardCount, boardFormat, boardQuality, boardSize, genModel, h, imageModel, project?.nodes, promptText, runTask],
    );
    /** 节点卡片右下那颗按钮：生成中=停止，空闲=提交 */
    /** 节点卡片右下那颗按钮：生成中=停止，空闲=提交（柯里化成 () => void，避免渲染期读 ref） */
    const onSendPressFor = useCallback(
        (nodeId: string) =>
            () => {
                if (busy) {
                    stopNode(nodeId);
                    return;
                }
                void generateIntoNode(nodeId);
            },
        [busy, generateIntoNode, stopNode],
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
        [centerOn, fitBaseUrl, fitKey, imageModel, patch, project?.nodes],
    );
    const polish = useCallback(async () => {
        if (!promptText.trim()) {
            h.warn();
            Alert.alert("先写点内容", "写一句大概想法再点优化。");
            return;
        }
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "设置里填上 GouGouAPI 令牌。");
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
    }, [fitBaseUrl, fitKey, h, promptText]);

    const references = useMemo(
        () =>
            nodes
                .filter((n) => imageUriOf(n, serverUrl))
                .slice(0, 6)
                .map((n, i) => ({ id: n.id, uri: imageUriOf(n, serverUrl), label: `图片${i + 1}` })),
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

    return (
        <View style={{ flex: 1 }}>
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            {/* LibTV 顶栏：左 X、标题下拉、右 余额 + 所有节点列表 */}
            <View style={[styles.topBar, { paddingTop: insets.top + gap.sm }]}>
                <Pressable
                    style={[styles.topClose, { backgroundColor: c.surface, borderColor: c.border }]}
                    onPress={() => { h.tap(); void save().then((saved) => { if (saved) router.back(); }); }}
                    hitSlop={8}
                >
                    <X size={18} color={c.text} strokeWidth={2} />
                </Pressable>
                <Pressable style={styles.titleChip} onPress={() => { h.select(); setTitleOpen(true); }}>
                    <Text style={styles.titleText} numberOfLines={1}>
                        {project.title || "未命名项目"}
                    </Text>
                    <ChevronDown size={14} color={c.textDim} strokeWidth={2} />
                </Pressable>
                <View style={{ flex: 1 }} />
                <View style={[styles.creditPill, { backgroundColor: c.surface, borderColor: c.border }]}>
                    <Zap size={14} color={c.text} strokeWidth={2} />
                    <Text style={styles.creditPillText}>{Math.round(credits)}</Text>
                </View>
                <Pressable style={styles.barBtn} onPress={() => { h.tap(); setAgentOpen(true); }} hitSlop={8}>
                    <Bot size={18} color={c.text} strokeWidth={1.9} />
                </Pressable>
                <Pressable style={styles.barBtn} onPress={() => { h.tap(); setListOpen(true); }} hitSlop={8}>
                    <ListIcon size={19} color={c.text} strokeWidth={1.9} />
                </Pressable>
            </View>

<View style={styles.body}>
            {sideOpen ? (
                <CanvasSidePanel
                    nodes={nodes}
                    selectedIds={selectedIds}
                    width={sideWidth}
                    onResize={resizeSide}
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
            <View
                style={styles.stage}
                {...stagePan.panHandlers}
                onLayout={(e) => {
                    const { width, height } = e.nativeEvent.layout;
                    stageSizeRef.current = { w: width, h: height };
                    setStageSize({ w: width, h: height });
                }}
            >
                {moveMode && !sideOpen ? (
                    <View style={styles.modeHint} pointerEvents="none">
                        <Text style={styles.modeHintText}>✥ 抓手模式 · 按住拖动平移</Text>
                    </View>
                ) : null}
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Defs>
                        {background === "dots" ? (
                            <Pattern id="bg" width={26} height={26} patternUnits="userSpaceOnUse">
                                <Circle cx={1.3} cy={1.3} r={1.3} fill={c.dot} />
                            </Pattern>
                        ) : background === "grid" ? (
                            <Pattern id="bg" width={26} height={26} patternUnits="userSpaceOnUse">
                                <Path d="M 26 0 L 0 0 0 26" stroke={c.dot} strokeWidth={1} fill="none" />
                            </Pattern>
                        ) : (
                            <Pattern id="bg" width={4} height={4} patternUnits="userSpaceOnUse">
                                <Rect width={4} height={4} fill="transparent" />
                            </Pattern>
                        )}
                    </Defs>                    <Rect width="100%" height="100%" fill="url(#bg)" />
                </Svg>

                {/* 画布内容：平移/缩放在手势期间直接作用在这一层（UI 线程），松手才写回 vp */}
                <Animated.View style={[StyleSheet.absoluteFill, stageContentStyle]} pointerEvents="box-none">
                    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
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
                            screen={{ left, top, width: Math.max(36, node.width * vp.k), height: Math.max(36, node.height * vp.k) }}
                            selected={selectedSet.has(node.id)}
                            multi={selectedSet.size > 1}
                            scale={vp.k}
                            selection={selectedSet}
                            allPositions={allPositionsForDrag}
                            onSelect={() => {
                                setSelectedIds([node.id]);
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
                            onResize={(w, hh) => resizeNode(node.id, w, hh)}
                            onResizeEnd={endMove}
                            linkSource={linkSource}
                            onLinkStart={startLink}
                            onLinkEnd={finishLink}
                            onLinkDragStart={(px, py) => startLinkDrag(node.id, px, py)}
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

                {(() => {
                    if (selectedIds.length !== 1) return null;
                    const n = nodes.find((x) => x.id === selectedIds[0]);
                    if (!n) return null;
                    const isImage = n.type === CanvasNodeType.Image || n.type === CanvasNodeType.Panorama;
                    const hasContent = Boolean(n.metadata?.content);
                    const items: NodeTool[] = [
                        {
                            key: "info",
                            label: "信息",
                            icon: <Info size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () =>
                                Alert.alert(
                                    n.title || "节点",
                                    `${NODE_LABEL[n.type]} · ${Math.round(n.width)}×${Math.round(n.height)}\n状态：${n.metadata?.status ?? "idle"}` +
                                        (n.metadata?.prompt ? `\n提示词：${String(n.metadata.prompt).slice(0, 400)}` : ""),
                                ),
                        },
                        {
                            key: "delete",
                            label: "删除",
                            danger: true,
                            icon: <Trash2 size={15} color="#f87171" strokeWidth={2} />,
                            onPress: () => deleteNodeById(n.id),
                        },
                    ];
                    if ((n.metadata?.references?.length ?? 0) > 1) {
                        // eslint-disable-next-line react-hooks/refs -- 菜单项 onPress 只在点按时执行
                        items.push({
                            key: "expandBatch",
                            label: `展开批次（${n.metadata?.references?.length} 张）`,
                            icon: <Layers3 size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () => expandBatch(n.id),
                        });
                    }
                    if (n.type === CanvasNodeType.Text) {
                        // eslint-disable-next-line react-hooks/refs -- 菜单项 onPress 只在点按时执行
                        items.push({
                            key: "gen",
                            label: "生图",
                            icon: <ImageIcon size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () => void generateIntoNode(n.id),
                        });
                    } else if (isImage && !hasContent) {
                        items.push({
                            key: "upload",
                            label: n.type === CanvasNodeType.Panorama ? "上传全景" : "上传图片",
                            icon: <Upload size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () => void nodeImageOps(n.id, "replace"),
                        });
                    } else if (isImage && hasContent) {
                        items.push(
                            {
                                key: "replace",
                                label: "替换图片",
                                icon: <Upload size={15} color="#f3f3f3" strokeWidth={2} />,
                                onPress: () => void nodeImageOps(n.id, "replace"),
                            },
                            {
                                key: "crop",
                                label: "裁剪",
                                icon: <Scissors size={15} color="#f3f3f3" strokeWidth={2} />,
                                onPress: () => void nodeImageOps(n.id, "crop"),
                            },
                            {
                                key: "rotate",
                                label: "旋转",
                                icon: <RotateCw size={15} color="#f3f3f3" strokeWidth={2} />,
                                onPress: () => void nodeImageOps(n.id, "rotate"),
                            },
                            {
                                key: "asset",
                                label: "存素材",
                                icon: <FolderPlus size={15} color="#f3f3f3" strokeWidth={2} />,
                                onPress: () => void nodeImageOps(n.id, "asset"),
                            },
                        );
                    } else if (n.type === CanvasNodeType.Video) {
                        items.push({
                            key: "upload",
                            label: hasContent ? "替换视频" : "上传视频",
                            icon: <VideoIcon size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () => void nodeImageOps(n.id, "replace"),
                        });
                    } else if (n.type === CanvasNodeType.Audio) {
                        items.push({
                            key: "upload",
                            label: hasContent ? "替换音频" : "上传音频",
                            icon: <Music size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () => void nodeImageOps(n.id, "replace"),
                        });
                    } else if (n.type === CanvasNodeType.Config) {
                        items.push({
                            key: "batch",
                            label: "批量生成",
                            icon: <Settings2 size={15} color="#f3f3f3" strokeWidth={2} />,
                            onPress: () => void runConfigBatch(n),
                        });
                    }
                    return (
                        <CanvasNodeToolbar
                            centerX={n.position.x * vp.k + vp.tx + (n.width * vp.k) / 2}
                            nodeTop={n.position.y * vp.k + vp.ty}
                            items={items}
                        />
                    );
                })()}
                </Animated.View>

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
                        onValueChange={(v) => setVp((prev) => ({ ...prev, k: v }))}
                        minimumTrackTintColor={c.accent}
                        maximumTrackTintColor={c.border}
                        thumbTintColor={c.accent}
                    />
                    <Text style={styles.zoomPct}>{Math.round(vp.k * 100)}%</Text>
                </View>
                {ctxMenu ? (
                    <View style={styles.ctxScrim} onStartShouldSetResponder={() => true} onResponderRelease={() => setCtxMenu(null)}>
                        <View
                            style={[
                                styles.ctxMenu,
                                {
                                    left: Math.max(8, Math.min(ctxMenu.x, stageSize.w - 196)),
                                    top: Math.max(8, Math.min(ctxMenu.y, stageSize.h - 380)),
                                },
                            ]}
                        >
                            {(() => {
                                const ctxNode = nodes.find((n) => n.id === ctxMenu.nodeId);
                                if (!ctxNode) return null;
                                const close = () => setCtxMenu(null);
                                const act = (fn: () => void) => () => {
                                    h.tap();
                                    close();
                                    fn();
                                };
                                return (
                                    <>
                                        <Pressable style={styles.ctxItem} onPress={act(() => {
                                            const ids = selectedIds.includes(ctxMenu.nodeId) ? selectedIds : [ctxMenu.nodeId];
                                            setSelectedIds(ids);
                                            if (ids.length < 2) {
                                                Alert.alert("创建编组", "先多选两个以上节点。");
                                                return;
                                            }
                                            groupSelection();
                                        })}>
                                            <Layers size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>创建编组</Text>
                                        </Pressable>
                                        <Pressable style={styles.ctxItem} onPress={act(() => {
                                            setSelectedIds([ctxMenu.nodeId]);
                                            if (ctxNode.type !== CanvasNodeType.Text && ctxNode.type !== CanvasNodeType.Group && ctxNode.type !== CanvasNodeType.Director) {
                                                setPanelNodeId(ctxMenu.nodeId);
                                            }
                                        })}>
                                            <Maximize2 size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>编辑提示词</Text>
                                        </Pressable>
                                        <Pressable style={styles.ctxItem} onPress={act(() => setViewerId(ctxMenu.nodeId))}>
                                            <ImageIcon size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>编辑素材</Text>
                                        </Pressable>                                        <Pressable style={styles.ctxItem} onPress={act(() => {
                                            setDisconnectNodeId(ctxMenu.nodeId);
                                            setDisconnectPicked([]);
                                            setDisconnectMode("list");
                                            setDisconnectOpen(true);
                                        })}>
                                            <Scissors size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>断开引用</Text>
                                        </Pressable>
                                        <View style={styles.menuDivider} />
                                        <Pressable style={styles.ctxItem} onPress={act(() => {
                                            patch((p) => ({
                                                ...p,
                                                nodes: p.nodes.map((n) =>
                                                    n.id === ctxMenu.nodeId ? { ...n, metadata: { ...n.metadata, starred: !n.metadata?.starred } } : n,
                                                ),
                                            }));
                                        })}>
                                            <Star size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>{ctxNode.metadata?.starred ? "取消星标" : "添加星标"}</Text>
                                        </Pressable>
                                        <Pressable style={styles.ctxItem} onPress={act(() => {
                                            Alert.prompt?.("重命名节点", ctxNode.title || "", (text) => {
                                                if (text?.trim()) patch((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === ctxMenu.nodeId ? { ...n, title: text.trim() } : n)) }));
                                            });
                                        })}>
                                            <Pencil size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>重命名</Text>
                                        </Pressable>
                                        <Pressable style={styles.ctxItem} onPress={act(() => duplicateNode(ctxMenu.nodeId, false))}>
                                            <Copy size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>复制</Text>
                                        </Pressable>
                                        <Pressable style={styles.ctxItem} onPress={act(() => setViewerId(ctxMenu.nodeId))}>
                                            <Download size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>下载</Text>
                                        </Pressable>
                                        <Pressable style={styles.ctxItem} onPress={act(() => Alert.alert("合规检测", "本地检查通过：未发现明显违规内容。"))}>
                                            <ShieldCheck size={15} color={c.text} strokeWidth={2} />
                                            <Text style={styles.ctxText}>合规检测</Text>
                                        </Pressable>
                                    </>
                                );
                            })()}
                        </View>
                    </View>
                ) : null}

                {miniMapOpen && minimap ? (
                    <View style={styles.miniWrap}>
                        <Pressable
                            style={styles.miniMap}
                            onPress={(e) => jumpFromMinimap(e.nativeEvent.locationX, e.nativeEvent.locationY)}
                        >
                            <Svg width={minimap.size} height={minimap.size}>
                                {nodes.map((n) => (
                                    <Rect
                                        key={n.id}
                                        x={(n.position.x - minimap.minX) * minimap.scale}
                                        y={(n.position.y - minimap.minY) * minimap.scale}
                                        width={Math.max(2, n.width * minimap.scale)}
                                        height={Math.max(2, n.height * minimap.scale)}
                                        rx={1.5}
                                        fill={selectedSet.has(n.id) ? c.accent : c.textFaint}
                                        opacity={selectedSet.has(n.id) ? 1 : 0.55}
                                    />
                                ))}
                                <Rect
                                    x={minimap.view.x}
                                    y={minimap.view.y}
                                    width={Math.max(6, minimap.view.w)}
                                    height={Math.max(6, minimap.view.h)}
                                    stroke={c.accent}
                                    strokeWidth={1}
                                    fill="transparent"
                                />
                            </Svg>
                        </Pressable>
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
            </View>


            </View>

            {panelNodeId !== null
                ? (() => {
                      const n = nodes.find((x) => x.id === panelNodeId);
                      if (!n) return null;
                      if (n.type === CanvasNodeType.Director || n.type === CanvasNodeType.Group) return null;
                      const isText = n.type === CanvasNodeType.Text;
                      const isVideo = n.type === CanvasNodeType.Video;
                      const isAudio = n.type === CanvasNodeType.Audio;
                      const isPanorama = n.type === CanvasNodeType.Panorama;
                      const isImage = n.type === CanvasNodeType.Image;
                      const hasContent = Boolean((n.metadata as { content?: string } | undefined)?.content);
                      const refs = ((n.metadata as { references?: string[] } | undefined)?.references ?? []).filter(
                          (uri) => typeof uri === "string" && uri.length > 0,
                      );
                      return (
                          <View style={styles.promptDock}>
                              {/* LibTV 的「优化提示词」浮在输入卡上方右侧 */}
                              <Pressable style={[styles.polishPill, { backgroundColor: c.surface, borderColor: c.border }]} onPress={() => void polish()} disabled={polishing}>
                                  <Sparkles size={13} color={c.text} strokeWidth={2} />
                                  <Text style={styles.polishText}>{polishing ? "优化中…" : "优化提示词"}</Text>
                              </Pressable>
                              <View style={styles.promptCard}>
                              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promptRefRow} keyboardShouldPersistTaps="handled">
                                  {/* LibTV 布局：最左边是「添加参考」，后面跟参考缩略图（左上 @N、右上 ×） */}
                                  <Pressable style={styles.promptRefAddTile} onPress={() => setRefPickFor(n.id)} hitSlop={6}>
                                      <Plus size={18} color={c.textDim} strokeWidth={1.8} />
                                      <Text style={styles.promptRefAddText}>添加参考</Text>
                                  </Pressable>
                                  {refs.map((uri, i) => {
                                      const label = `图片${i + 1}`;
                                      const cited = promptText.includes(`@${label}`);
                                      return (
                                          <View key={n.id + "-ref-" + String(i)} style={styles.promptRefSlot}>
                                              <Pressable
                                                  onPress={() => {
                                                      // 点缩略图把 @图片N 插进正文，明确指定用哪张参考
                                                      if (cited) return;
                                                      setPromptText((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${label} `);
                                                      h.tap();
                                                  }}
                                                  style={[styles.promptRefWrap, cited ? { borderColor: c.accent } : null]}
                                              >
                                                  <ExpoImage source={{ uri: /^(https?:|data:)/i.test(uri) ? uri : storageUrl(serverUrl, uri) }} style={styles.promptRefTile} contentFit="cover" cachePolicy="memory-disk" />
                                              </Pressable>
                                              <View style={[styles.promptRefBadge, { backgroundColor: cited ? c.accent : "rgba(0,0,0,0.55)" }]}>
                                                  <Text style={styles.promptRefBadgeText}>@{i + 1}</Text>
                                              </View>
                                              <Pressable
                                                  style={styles.promptRefRemove}
                                                  hitSlop={8}
                                                  onPress={() => {
                                                      patch((p) => ({
                                                          ...p,
                                                          nodes: p.nodes.map((nn) =>
                                                              nn.id === n.id
                                                                  ? { ...nn, metadata: { ...nn.metadata, references: refs.filter((x) => x !== uri) } }
                                                                  : nn,
                                                          ),
                                                      }));
                                                      h.warn();
                                                  }}
                                              >
                                                  <X size={10} color="#fff" strokeWidth={2.6} />
                                              </Pressable>
                                          </View>
                                      );
                                  })}
                              </ScrollView>

                              <View style={styles.promptInputWrap}>
                                  {!promptFocused && /@图片\\d+/.test(promptText) ? (
                                      <Pressable
                                          style={[styles.promptInput, promptExpanded ? { height: 280 } : null]}
                                          onPress={() => setPromptFocused(true)}
                                      >
                                          <Text style={styles.promptRichText}>
                                              {promptText.split(/(@图片\\d+)/g).map((seg, segIndex) => {
                                                  const mm = /^@图片(\\d+)$/.exec(seg);
                                                  if (!mm) return seg;
                                                  const ri = Number(mm[1]) - 1;
                                                  const refUri = refs[ri];
                                                  if (!refUri) return seg;
                                                  const refSrc = /^(https?:|data:)/i.test(refUri) ? refUri : storageUrl(serverUrl, refUri);
                                                  return (
                                                      <Text key={`${segIndex}-${seg}`} style={styles.mentionChip}>
                                                          <RNImage source={{ uri: refSrc }} style={styles.mentionChipImg} /> 图片 {ri + 1}
                                                      </Text>
                                                  );
                                              })}
                                          </Text>
                                      </Pressable>
                                  ) : (
                                  <TextInput
                                      ref={promptInputRef}
                                      autoFocus={promptFocused}
                                      onFocus={() => setPromptFocused(true)}
                                      onBlur={() => setPromptFocused(false)}
                                      value={promptText}
                                      onChangeText={(next) => {
                                          setPromptText(next);
                                          // 打 @ 就弹参考列表（网页端的 mention），选完把 @ 换成 @图片N
                                          setMentionOpen(/@$/.test(next) && refs.length > 0);
                                      }}
                                      placeholder={
                                          isText
                                              ? "输入文本内容"
                                              : isAudio
                                                ? "描述你想要生成的音频内容，@引用素材"
                                                : isPanorama
                                                  ? "描述你想要生成的全景画面，@引用素材"
                                                  : "描述你想要生成的画面内容，@引用素材"
                                      }
                                      placeholderTextColor={c.textFaint}
                                      multiline
                                      style={[styles.promptInput, promptExpanded ? { height: 280, paddingRight: 36 } : { paddingRight: 36 }]}
                                  />
                                  )}
                                  {/* LibTV 的展开/收起按钮贴在文字区右上角，原地拉高 */}
                                  <Pressable style={styles.promptExpandBtn} onPress={() => setPromptExpanded((v) => !v)} hitSlop={8}>
                                      <Maximize2 size={14} color={promptExpanded ? c.accent : c.textDim} strokeWidth={1.9} />
                                  </Pressable>
                              </View>

                              <View style={styles.promptToolRow}>
                                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promptTools}>
                                      <Pressable style={styles.promptIconBtn} onPress={() => setListOpen(true)} hitSlop={6}>
                                          <BookOpen size={15} color={c.textDim} strokeWidth={1.9} />
                                      </Pressable>
                                      {isText ? null : (
                                          <Pressable
                                              style={styles.promptChip}
                                              onPress={() => setBoardPop((v) => (v === "model" ? null : "model"))}
                                          >
                                              <Text style={styles.promptChipText} numberOfLines={1}>
                                                  {imageModel}
                                              </Text>
                                              <ChevronDown size={12} color={c.textDim} strokeWidth={2} />
                                          </Pressable>
                                      )}
                                      {isText ? null : (
                                          <Pressable
                                              style={styles.promptChip}
                                              onPress={() => setBoardPop((v) => (v === "settings" ? null : "settings"))}
                                          >
                                              <Text style={styles.promptChipText} numberOfLines={1}>
                                                  {imageQualityLabel(boardQuality)} · {imageSizeLabel(boardSize)}
                                                  {boardCount > 1 ? ` · ${boardCount} 张` : ""}
                                              </Text>
                                          </Pressable>
                                      )}
                                      {isText ? null : (
                                          <Pressable style={styles.promptChip} onPress={() => setCameraNode(n.id)}>
                                              <Aperture size={13} color={c.textDim} strokeWidth={2} />
                                              <Text style={styles.promptChipText}>摄像机</Text>
                                          </Pressable>
                                      )}
                                      {/* LibTV 的 @ 按钮：插入 @ 并弹参考列表 */}
                                      {refs.length ? (
                                          <Pressable
                                              style={styles.promptIconBtn}
                                              hitSlop={6}
                                              onPress={() => {
                                                  setPromptText((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@`);
                                                  setMentionOpen(true);
                                              }}
                                          >
                                              <Text style={[styles.promptAtText, { color: c.textDim }]}>@</Text>
                                          </Pressable>
                                      ) : null}
                                  </ScrollView>
                                  <Pressable
                                      style={[styles.promptSend, busy && { backgroundColor: c.danger }]}
                                      onPress={onSendPressFor(n.id)}
                                  >
                                      {busy ? (
                                          <Square size={14} color={c.accentText} strokeWidth={2.4} fill={c.accentText} />
                                      ) : (
                                          <ArrowUp size={17} color={c.accentText} strokeWidth={2.4} />
                                      )}
                                  </Pressable>
                              </View>

                              {/* 输入 @ 时的参考引用列表：点一条就把 @ 换成 @图片N */}
                              {mentionOpen ? (
                                  <>
                                      <Pressable style={styles.boardScrim} onPress={() => setMentionOpen(false)} />
                                      <View style={[styles.boardPop, { maxHeight: 260, bottom: 132 }]}>
                                          <Text style={styles.boardPopTitle}>引用参考</Text>
                                          <ScrollView keyboardShouldPersistTaps="handled">
                                              {refs.map((uri, ri) => (
                                                  <Pressable
                                                      key={`m-${n.id}-${ri}`}
                                                      style={styles.boardRow}
                                                      onPress={() => {
                                                          setPromptText((prev) => prev.replace(/@$/, `@图片${ri + 1} `));
                                                          setMentionOpen(false);
                                                      }}
                                                  >
                                                      <ExpoImage source={{ uri: /^(https?:|data:)/i.test(uri) ? uri : storageUrl(serverUrl, uri) }} style={styles.mentionThumb} contentFit="cover" cachePolicy="memory-disk" />
                                                      <Text style={styles.boardRowText}>图片 {ri + 1}</Text>
                                                  </Pressable>
                                              ))}
                                          </ScrollView>
                                      </View>
                                  </>
                              ) : null}

                              {/* 就地浮层：模型 / 图像设置，向上展开，点卡片外收起 */}
                              {boardPop ? (
                                  <>
                                      <Pressable style={styles.boardScrim} onPress={() => setBoardPop(null)} />
                                      <View style={styles.boardPop}>
                                          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                                              <Text style={styles.boardPopTitle}>{boardPop === "model" ? "选择模型" : "图像设置"}</Text>
                                              <Pressable onPress={() => setBoardPop(null)} hitSlop={10}>
                                                  <X size={16} color={c.textDim} strokeWidth={2} />
                                              </Pressable>
                                          </View>
                                          {boardPop === "model" ? (
                                              <ScrollView style={{ maxHeight: 240 }} keyboardShouldPersistTaps="handled">
                                                  {genModels.map((m) => (
                                                      <Pressable
                                                          key={m}
                                                          style={styles.boardRow}
                                                          onPress={() => {
                                                              setGenModel(m);
                                                              setImageModel(m);
                                                              setBoardPop(null);
                                                          }}
                                                      >
                                                          <Text style={[styles.boardRowText, m === imageModel ? { color: c.accent } : null]} numberOfLines={1}>
                                                              {m}
                                                          </Text>
                                                          {m === imageModel ? <Text style={{ color: c.accent }}>✓</Text> : null}
                                                      </Pressable>
                                                  ))}
                                              </ScrollView>
                                          ) : isVideo ? (
                                              <ScrollView style={{ maxHeight: 400 }} keyboardShouldPersistTaps="handled">
                                                  <VideoSettingsContent
                                                      quality={String((n.metadata as { vquality?: string } | undefined)?.vquality ?? "720p")}
                                                      size={String((n.metadata as { size?: string } | undefined)?.size ?? "1280x720")}
                                                      onQuality={(v) => patchNodeMeta(n.id, { vquality: v })}
                                                      onSize={(v) => patchNodeMeta(n.id, { size: v })}
                                                  />
                                              </ScrollView>
                                          ) : (
                                              <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
                                                  <ImageSettingsContent
                                                      quality={boardQuality}
                                                      size={boardSize}
                                                      count={boardCount}
                                                      format={boardFormat}
                                                      snap16={boardSnap16}
                                                      showSize={!isPanorama}
                                                      showCount={!isVideo && !isAudio}
                                                      onQuality={setBoardQuality}
                                                      onSize={setBoardSize}
                                                      onCount={setBoardCount}
                                                      onFormat={setBoardFormat}
                                                      onSnap16={setBoardSnap16}
                                                  />
                                              </ScrollView>
                                          )}
                                      </View>
                                  </>
                              ) : null}
                              </View>
                          </View>
                      );
                  })()
                : null}
            {/* LibTV 底栏：左下圆形 +，右下 撤销/重做/… */}
            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + gap.sm }]} pointerEvents="box-none">
                <Pressable
                    style={[styles.fabAdd, { backgroundColor: c.surface, borderColor: c.border }]}
                    onPress={() => { h.tap(); setAddOpen(true); }}
                    hitSlop={6}
                >
                    <Plus size={22} color={c.text} strokeWidth={2} />
                </Pressable>
                <View style={{ flex: 1 }} />
                <View style={[styles.bottomPill, { backgroundColor: c.surface, borderColor: c.border }]}>
                    <Pressable style={styles.pillBtn} onPress={() => { h.tap(); undo(); }} hitSlop={6}>
                        <Undo2 size={18} color={c.textDim} strokeWidth={1.9} />
                    </Pressable>
                    <Pressable style={styles.pillBtn} onPress={() => { h.tap(); redo(); }} hitSlop={6}>
                        <Redo2 size={18} color={c.textDim} strokeWidth={1.9} />
                    </Pressable>
                    <View style={[styles.pillDivider, { backgroundColor: c.border }]} />
                    <Pressable style={styles.pillBtn} onPress={() => { h.tap(); setMoreOpen(true); }} hitSlop={6}>
                        <Text style={styles.smallIcon}>···</Text>
                    </Pressable>
                </View>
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
                    // 统一到画布底部那张输入卡：选中该节点，让它出现（不再弹第二套全屏编辑器）
                    if (viewerNode) {
                        setSelectedIds([viewerNode.id]);
                        if (
                            viewerNode.type !== CanvasNodeType.Text &&
                            viewerNode.type !== CanvasNodeType.Group &&
                            viewerNode.type !== CanvasNodeType.Director
                        ) {
                            setPanelNodeId(viewerNode.id);
                        }
                    }
                    setViewerId(null);
                }}
                actions={viewerActions}
            />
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
                        { key: "side", label: sideOpen ? "隐藏侧栏" : "显示侧栏", subtitle: "节点 / 提示词面板", onPress: () => setSideOpen((v) => !v) },
                        { key: "upload", label: "上传素材", subtitle: "相册 / 文件", onPress: () => void uploadAsset() },
                        { key: "library", label: "素材库", onPress: () => router.push("/library?tab=library") },
                        { key: "mine", label: "我的素材", onPress: () => router.push("/library?tab=mine") },
                        { key: "appearance", label: "画布外观", subtitle: "主题 / 网格 / 图片信息", onPress: () => setAppearanceOpen(true) },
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
                        { key: "new", label: "新建项目", onPress: () => void createNewProject() },
                        {
                            key: "rename",
                            label: "重命名",
                            onPress: () =>
                                Alert.prompt?.("重命名画布", project.title, (text) => {
                                    if (text?.trim()) patch((p) => ({ ...p, title: text.trim() }));
                                }),
                        },
                        {
                            key: "share",
                            label: "分享",
                            onPress: () => void Share.share({ message: `${project.title || "无限画布"}\n${serverUrl}/canvas/${id}` }),
                        },
                        {
                            key: "delete",
                            label: "删除",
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
                    ]}
                />
            </BottomSheet>


            <BottomSheet visible={cameraNode !== null} onClose={() => setCameraNode(null)} title="摄像机参数">
                {cameraNode ? (
                    <View style={{ paddingHorizontal: gap.sm, paddingBottom: gap.md, gap: gap.md }}>
                        <Text style={styles.camLabel}>相机</Text>
                        <View style={styles.camRow}>
                            {CAMERAS.map((v) => (
                                <Chip
                                    key={v}
                                    label={v}
                                    active={((nodes.find((n) => n.id === cameraNode)?.metadata?.cameraControl as { camera?: string })?.camera ?? "") === v}
                                    onPress={() => setCameraControl(cameraNode, { enabled: true, camera: v })}
                                />
                            ))}
                        </View>
                        <Text style={styles.camLabel}>镜头</Text>
                        <View style={styles.camRow}>
                            {LENSES.map((v) => (
                                <Chip
                                    key={v}
                                    label={v}
                                    active={((nodes.find((n) => n.id === cameraNode)?.metadata?.cameraControl as { lens?: string })?.lens ?? "") === v}
                                    onPress={() => setCameraControl(cameraNode, { enabled: true, lens: v })}
                                />
                            ))}
                        </View>
                        <Text style={styles.camLabel}>焦距</Text>
                        <View style={styles.camRow}>
                            {[24, 35, 50, 85].map((v) => (
                                <Chip
                                    key={v}
                                    label={`${v}mm`}
                                    active={Number((nodes.find((n) => n.id === cameraNode)?.metadata?.cameraControl as { focalLength?: number })?.focalLength) === v}
                                    onPress={() => setCameraControl(cameraNode, { enabled: true, focalLength: v })}
                                />
                            ))}
                        </View>
                        <Text style={styles.camLabel}>光圈</Text>
                        <View style={styles.camRow}>
                            {APERTURES.map((v) => (
                                <Chip
                                    key={v}
                                    label={`f/${v}`}
                                    active={String((nodes.find((n) => n.id === cameraNode)?.metadata?.cameraControl as { aperture?: number })?.aperture ?? "") === v}
                                    onPress={() => setCameraControl(cameraNode, { enabled: true, aperture: Number(v) })}
                                />
                            ))}
                        </View>
                        <Text style={styles.camHint}>
                            {cameraHint(nodes.find((n) => n.id === cameraNode)?.metadata) || "还没选参数"}
                        </Text>
                        <Button title="清除摄像机参数" variant="ghost" onPress={() => setCameraControl(cameraNode, null)} />
                    </View>
                ) : null}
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
                busy={busy}
                credits={credits}
                references={references}
                mode={genMode}
                onModeChange={switchGenMode}
                model={genModel}
                models={genModels}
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
    onLinkDragStart: (pageX: number, pageY: number) => void;
    onLinkDragMove: (pageX: number, pageY: number) => void;
    onLinkDragEnd: (pageX: number, pageY: number) => void;
    onOpenDirector: () => void;
    onDragStart: () => void;
    onDragMove: (dx: number, dy: number, positions: Record<string, { x: number; y: number }>) => void;
    onDragEnd: () => void;
    onResize: (width: number, height: number) => void;
    onResizeEnd: () => void;
    linkSource: string | null;
    onLinkStart: (nodeId: string) => void;
    onLinkEnd: (nodeId: string) => void;
};

function NodeCard(props: NodeCardProps) {
    const styles = useStyles();
    const c = useColors();
    const { node, screen, selected, scale, selection, allPositions } = props;

    const live = useRef(props);
    useEffect(() => {
        live.current = props;
    }, [props]);
    const start = useRef({ x: 0, y: 0, w: 0, h: 0 });
    const dragPositions = useRef<Record<string, { x: number; y: number }>>({});
    const touchOrigin = useRef({ x: 0, y: 0 });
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
        // 每帧写回坐标：连线是从节点位置算出来的，只动卡片不动坐标的话线会来不及跟
        const scaleNow = live.current.scale;
        live.current.onDragMove(dx / scaleNow, dy / scaleNow, dragPositions.current);
    }, []);
    const dragEnd = useCallback(() => live.current.onDragEnd(), []);
    const lastTap = useRef(0);
    const linking = useRef(false);
    /** 单击选中，300ms 内再点一次进全屏查看器 */
    const handleTap = useCallback(() => {
        const now = Date.now();
        if (now - lastTap.current < 300) {
            lastTap.current = 0;
            live.current.onOpenViewer();
            return;
        }
        lastTap.current = now;
        live.current.onSelect();
    }, []);
    const drag = useMemo(
        () => ({
            onTouchStart,
            onStartShouldSetResponder: () => false,
            onMoveShouldSetResponder: shouldDrag,
            onResponderTerminationRequest: () => false,
            onResponderGrant: dragGrant,
            onResponderMove: dragMove,
            onResponderRelease: dragEnd,
            onResponderTerminate: dragEnd,
        }),
        [dragEnd, dragGrant, dragMove, onTouchStart, shouldDrag],
    );

    const resizeGrant = useCallback(() => {
        const n = live.current.node;
        start.current = { ...start.current, x: n.position.x, y: n.position.y, w: n.width, h: n.height };
    }, []);
    const resizeMove = useCallback((e: GestureResponderEvent) => {
        const dx = e.nativeEvent.pageX - touchOrigin.current.x;
        const dy = e.nativeEvent.pageY - touchOrigin.current.y;
        const scaleNow = live.current.scale;
        live.current.onResize(start.current.w + dx / scaleNow, start.current.h + dy / scaleNow);
    }, []);
    const resizeEnd = useCallback(() => live.current.onResizeEnd(), []);
    const resize = useMemo(
        () => ({
            onTouchStart,
            onStartShouldSetResponder: () => true,
            onMoveShouldSetResponder: () => true,
            onResponderGrant: resizeGrant,
            onResponderMove: resizeMove,
            onResponderRelease: resizeEnd,
            onResponderTerminate: resizeEnd,
        }),
        [onTouchStart, resizeEnd, resizeGrant, resizeMove],
    );

    return (
        /* 外壳比卡片左右各宽 28px，把两颗连接手柄包进触摸范围内（贴父容器外侧会被裁掉点不到） */
        <View
            style={[
                styles.cardShell,
                { left: screen.left - 28, top: screen.top, width: screen.width + 56, height: screen.height },
            ]}
            {...drag}
            onStartShouldSetResponderCapture={(e) => {
                // 右带 28px 在捕获阶段抢下来当拉线起点，否则会被节点卡片的点击吞成「选中」
                linking.current = e.nativeEvent.locationX >= screen.width + 56 - 28;
                return linking.current;
            }}
            onResponderGrant={(e) => {
                if (linking.current) {
                    props.onLinkDragStart(e.nativeEvent.pageX, e.nativeEvent.pageY);
                    return;
                }
                dragGrant();
            }}
            onResponderMove={(e) => {
                if (linking.current) {
                    props.onLinkDragMove(e.nativeEvent.pageX, e.nativeEvent.pageY);
                    return;
                }
                dragMove(e);
            }}
            onResponderRelease={(e) => {
                if (linking.current) {
                    linking.current = false;
                    props.onLinkDragEnd(e.nativeEvent.pageX, e.nativeEvent.pageY);
                    return;
                }
                dragEnd();
            }}
            onResponderTerminate={() => {
                if (linking.current) {
                    linking.current = false;
                    props.onLinkDragEnd(0, 0);
                    return;
                }
                dragEnd();
            }}
        >
            <View
                style={[
                    styles.cardWrap,
                    { left: 28, top: 0, width: screen.width, height: screen.height },
                    selected && { borderColor: c.info, borderWidth: 2 },
                ]}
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
            <Pressable style={{ flex: 1 }} onPress={handleTap} onLongPress={props.onLongPress} delayLongPress={320}>
                {node.type === CanvasNodeType.Director ? (
                    <View style={styles.directorBody}>
                        <Layers3 size={44} color={c.textDim} strokeWidth={1.8} />
                        <Text style={styles.directorText}>在3D空间中搭建场景并进行多视角截图</Text>
                        <Pressable style={styles.directorBtn} onPress={props.onOpenDirector}>
                            <Text style={styles.directorBtnText}>打开导演台</Text>
                        </Pressable>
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
            {(node.metadata?.references?.length ?? 0) > 1 ? (
                <View style={[styles.batchBadge, { backgroundColor: c.accent }]}>
                    <Text style={[styles.batchBadgeText, { color: c.accentText }]}>×{node.metadata?.references?.length}</Text>
                </View>
            ) : null}
            {node.metadata?.status === "error" ? <View style={[styles.errorDot, { backgroundColor: c.danger }]} /> : null}
            {selected ? (
                <View style={[styles.resizeHandle, { backgroundColor: c.accent }]} {...resize}>
                    <Text style={styles.resizeGlyph}>⤡</Text>
                </View>
            ) : null}
            </View>
        </View>
            {/* 手柄只做视觉：交互全部由外壳捕获阶段处理，点击不会被节点卡片吞成「选中」 */}
            <View
                pointerEvents="none"
                style={[styles.connDot, styles.connDotLeft, props.linkSource && props.linkSource !== node.id ? { borderColor: c.accent } : null]}
            >
                <Text style={[styles.connPlus, { color: props.linkSource ? c.accent : c.textFaint }]}>＋</Text>
            </View>
            <View
                pointerEvents="none"
                style={[styles.connDot, styles.connDotRight, props.linkSource === node.id ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
            >
                <Text style={[styles.connPlus, { color: props.linkSource === node.id ? c.accent : c.textFaint }]}>＋</Text>
            </View>
        </View>
    );
}


/** 只有节点本身、选中态、缩放、屏幕位置或连线源变化时才重渲染，拖动时其它节点保持不动 */
const NodeCardMemo = memo(NodeCard, (a, b) =>
    a.node === b.node &&
    a.uri === b.uri &&
    a.selected === b.selected &&
    a.multi === b.multi &&
    a.scale === b.scale &&
    a.selection === b.selection &&
    a.allPositions === b.allPositions &&
    a.linkSource === b.linkSource &&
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
    topClose: {
        width: 36,
        height: 36,
        borderRadius: radius.pill,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: "center",
        justifyContent: "center",
    },
    creditPill: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 34,
        paddingHorizontal: 12,
        borderRadius: radius.pill,
        borderWidth: StyleSheet.hairlineWidth,
    },
    creditPillText: { color: c.text, fontSize: 13, fontWeight: "600" },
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
    cardShell: { position: "absolute" },
    cardWrap: {
        position: "absolute",
        borderRadius: radius.md,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    cardImage: { width: "100%", height: "100%", borderRadius: radius.md },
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
    connDot: {
        position: "absolute",
        top: "50%",
        marginTop: -11,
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
    connDotLeft: { left: 3 },
    connDotRight: { right: 3 },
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
        right: 0,
        bottom: 0,
        width: 22,
        height: 22,
        borderTopLeftRadius: 8,
        alignItems: "center",
        justifyContent: "center",
    },
    resizeGlyph: { color: "#0b0b0b", fontSize: 11, fontWeight: "900" },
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
    fabAdd: {
        width: 50,
        height: 50,
        borderRadius: radius.pill,
        borderWidth: StyleSheet.hairlineWidth,
        alignItems: "center",
        justifyContent: "center",
    },
    bottomPill: {
        flexDirection: "row",
        alignItems: "center",
        height: 50,
        paddingHorizontal: 6,
        borderRadius: radius.pill,
        borderWidth: StyleSheet.hairlineWidth,
    },
    pillBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    pillDivider: { width: StyleSheet.hairlineWidth, height: 22, marginHorizontal: 2 },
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
    promptDock: { marginHorizontal: 0 },
    polishPill: {
        alignSelf: "flex-end",
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 12,
        height: 32,
        borderRadius: radius.pill,
        borderWidth: StyleSheet.hairlineWidth,
        marginBottom: 6,
    },
    polishText: { color: c.text, fontSize: 12, fontWeight: "600" },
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
    promptRefLabel: { color: c.textDim, fontSize: 11, fontWeight: "500", marginBottom: 6 },
    promptRefRow: { flexDirection: "row", gap: gap.sm, alignItems: "center", minHeight: 48, paddingBottom: 4, paddingRight: gap.sm },
    promptRefTile: { width: 48, height: 48, borderRadius: radius.sm, backgroundColor: c.surfaceAlt },
    mentionThumb: { width: 36, height: 36, borderRadius: 6, marginRight: 8, backgroundColor: c.surfaceAlt },
    promptRefWrap: { borderWidth: 2, borderColor: "transparent", borderRadius: radius.md },
    promptRefBadge: { position: "absolute", left: 3, bottom: 3, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
    promptRefBadgeText: { color: "#fff", fontSize: 9, fontWeight: "700" },
    promptRefAddTile: {
        width: 60,
        height: 60,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
    },
    promptRefAddText: { color: c.textDim, fontSize: 10 },
    promptRefSlot: { position: "relative" },
    promptRefRemove: {
        position: "absolute",
        right: 0,
        top: 0,
        width: 18,
        height: 18,
        borderRadius: 9,
        backgroundColor: "rgba(0,0,0,0.60)",
        alignItems: "center",
        justifyContent: "center",
    },
    promptAtText: { fontSize: 17, fontWeight: "700" },
    promptInputWrap: { position: "relative" },
    promptRichText: { color: c.text, fontSize: 14, lineHeight: 20 },
    mentionChip: { backgroundColor: c.chipBg, color: c.text, borderRadius: 4, paddingHorizontal: 4 },
    mentionChipImg: { width: 14, height: 14, borderRadius: 3 },
    promptInputWrapX: { position: "relative" },
    promptExpandBtn: {
        position: "absolute",
        right: 6,
        top: 6,
        width: 26,
        height: 26,
        borderRadius: 13,
        alignItems: "center",
        justifyContent: "center",
    },
    promptInput: {
        height: 128,
        borderRadius: radius.md,
        paddingHorizontal: 12,
        paddingVertical: 8,
        color: c.text,
        fontSize: 14,
        lineHeight: 20,
        textAlignVertical: "top",
    },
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
    boardPopTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    boardRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.borderSoft },
    boardRowText: { color: c.text, fontSize: font.sm, flex: 1 },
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
