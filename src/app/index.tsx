import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useRouter, useNavigation } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Image,
    Pressable,
    RefreshControl,
    ScrollView,
    Text,
    TextInput,
    View,
} from "react-native";
import {
    ArrowUp,
    ChevronRight,
    Clapperboard,
    FileText,
    ImagePlus,
    Images,
    LayoutGrid,
    Maximize2,
    Menu,
    Minus,
    Moon,
    Settings2,
    Sun,
    Video as VideoIcon,
    Wand2,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { deleteCanvasProjects, fetchCurrentUser, listCanvasProjects, saveCanvasProject } from "../lib/api";
import { fetchPrompts, type PromptItem } from "../lib/api-extra";
import { exportCanvasZip, importCanvasZip } from "../lib/canvas-zip";
import type { CanvasProject as CanvasProjectLike } from "../lib/types";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors, useIsDark } from "../lib/theme";
import { BottomSheet, SheetList } from "../components/canvas/sheets";

function formatTime(iso: string) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Project = { id: string; title: string; nodes?: unknown[]; connections?: unknown[]; updatedAt: string };

const CDN = "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas";
const BANNERS = [
    { key: "panorama", title: "全景图生成&查看", sub: "一站式生成查看全景图，直接导入导演台", img: `${CDN}/panorama.webp`, go: "/scene" },
    { key: "director", title: "3D导演台&不再抽卡", sub: "角色站位，镜头角度，角色姿势", img: `${CDN}/3ddirector.webp`, go: "/director" },
    { key: "agent", title: "88API Token聚合站", sub: "Image2 / BananaPro / Grok / Wan / Oomini", img: `${CDN}/agent.webp`, go: "" },
];

const NAV = [
    { key: "home", label: "无限画布", icon: Maximize2 },
    { key: "projects", label: "我的画布", icon: LayoutGrid },
    { key: "image", label: "生图工作台", icon: ImagePlus },
    { key: "video", label: "视频创作台", icon: VideoIcon },
    { key: "drama", label: "短剧", icon: Clapperboard },
    { key: "prompts", label: "提示词库", icon: FileText },
    { key: "assets", label: "我的素材", icon: Images },
];

export default function HomeScreen() {
    const styles = useStyles();
    const c = useColors();
    const isDark = useIsDark();
    const h = useHaptics();
    const router = useRouter();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);
    const toggleTheme = useAppStore((s) => s.toggleTheme);

    const [tab, setTab] = useState<"home" | "projects">("home");
    const [projects, setProjects] = useState<Project[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [selected, setSelected] = useState<string[]>([]);
    const [importing, setImporting] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [showcase, setShowcase] = useState<PromptItem[]>([]);
    const [banner, setBanner] = useState(0);
    const [bannerW, setBannerW] = useState(0);
    const [sizeMenu, setSizeMenu] = useState(false);

    const manage = selected.length > 0;

    const load = useCallback(
        async (isRefresh = false) => {
            if (!token) return;
            if (!serverUrl.trim()) {
                setError("还没填画布服务器地址，去右上「我的 → 设置」填一个手机能访问的地址");
                setLoading(false);
                setRefreshing(false);
                return;
            }
            isRefresh ? setRefreshing(true) : setLoading(true);
            setError(null);
            try {
                const list = await listCanvasProjects(serverUrl, token);
                setProjects((Array.isArray(list) ? list : []) as Project[]);
                if (!user) setUser(await fetchCurrentUser(serverUrl, token));
            } catch (e) {
                const msg = e instanceof Error ? e.message : "加载失败";
                // 内网地址在蜂窝网络下必然超时，这里直接点名原因，省得反复重试
                const isLan = /^https?:\/\/(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(serverUrl);
                setError(isLan && /超时|打断|连接失败/.test(msg) ? `${msg}　（内网地址：连同一 Wi-Fi，或开 Cloudflare One/WARP）` : msg);
            } finally {
                isRefresh ? setRefreshing(false) : setLoading(false);
            }
        },
        [serverUrl, token, user, setUser],
    );

    useEffect(() => {
        const timer = setTimeout(() => void load(), 0);
        return () => clearTimeout(timer);
    }, [load]);

    useEffect(() => {
        fetchPrompts(serverUrl, { pageSize: 12 })
            .then((res) => setShowcase((res as { items?: PromptItem[] }).items ?? []))
            .catch(() => setShowcase([]));
    }, [serverUrl]);

    useLayoutEffect(() => {
        navigation.setOptions({
            headerRight: () => (
                <View style={styles.headerActions}>
                    <Pressable hitSlop={8} onPress={() => void importProject()} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>导入</Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => router.push("/profile")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>我的</Text>
                    </Pressable>
                </View>
            ),
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navigation, router, token]);

    const create = useCallback(
        async (initialPrompt?: string) => {
            if (!token) {
                router.push("/settings");
                return null;
            }
            try {
                const now = new Date().toISOString();
                const id = `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
                const text = (initialPrompt ?? "").trim();
                const project = {
                    id,
                    title: `无限画布 ${projects.length + 1}`,
                    createdAt: now,
                    updatedAt: now,
                    nodes: text
                        ? [
                              {
                                  id: `text-${Date.now().toString(36)}`,
                                  type: "text",
                                  title: text.slice(0, 12) || "文本",
                                  position: { x: 80, y: 120 },
                                  width: 220,
                                  height: 120,
                                  metadata: { content: text, prompt: text, status: "idle" },
                              },
                          ]
                        : [],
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
                };
                const saved = (await saveCanvasProject(serverUrl, token, project)) as Project;
                h.success();
                await load(true);
                return saved?.id ?? id;
            } catch (e) {
                Alert.alert("新建失败", e instanceof Error ? e.message : "未知错误");
                return null;
            }
        },
        [h, load, projects.length, router, serverUrl, token],
    );

    const submitPrompt = useCallback(async () => {
        const text = prompt.trim();
        if (!text || submitting) return;
        setSubmitting(true);
        try {
            const id = await create(text);
            if (id) {
                setPrompt("");
                router.push(`/canvas/${id}`);
            }
        } finally {
            setSubmitting(false);
        }
    }, [create, prompt, router, submitting]);

    // 与官方一致：导出为 zip（projects.json + projects/<id>/files/*）
    const exportProject = useCallback(
        async (project: Project) => {
            try {
                const path = await exportCanvasZip([project as unknown as CanvasProjectLike], project.title || "无限画布");
                if (!(await Sharing.isAvailableAsync())) Alert.alert("已导出", path);
                h.success();
            } catch (e) {
                Alert.alert("导出失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h],
    );

    const exportSelected = useCallback(async () => {
        const picked = projects.filter((p) => selected.includes(p.id));
        if (!picked.length) return;
        try {
            const path = await exportCanvasZip(picked as unknown as CanvasProjectLike[], `无限画布-${picked.length}个项目`);
            if (!(await Sharing.isAvailableAsync())) Alert.alert("已导出", path);
            h.success();
        } catch (e) {
            Alert.alert("导出失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, projects, selected]);

    const importProject = useCallback(async () => {
        if (!token) {
            Alert.alert("先登录", "导入画布需要登录账号。");
            return;
        }
        setImporting(true);
        try {
            const res = await DocumentPicker.getDocumentAsync({ type: ["application/zip", "application/json"], copyToCacheDirectory: true });
            if (res.canceled || !res.assets?.[0]?.uri) return;
            const uri = res.assets[0].uri;
            if (uri.toLowerCase().endsWith(".zip") || String(res.assets[0].mimeType ?? "").includes("zip")) {
                const imported = await importCanvasZip(uri);
                let written = 0;
                for (const project of imported.slice(0, 20)) {
                    await saveCanvasProject(serverUrl, token, project as never);
                    written += 1;
                }
                await load(true);
                h.success();
                Alert.alert("导入完成", written ? `写入 ${written} 张画布` : "压缩包里没有画布");
                return;
            }
            const raw = await FileSystem.readAsStringAsync(uri);
            const parsed = JSON.parse(raw) as unknown;
            const candidates: unknown[] = Array.isArray(parsed)
                ? parsed
                : parsed && typeof parsed === "object" && Array.isArray((parsed as { projects?: unknown[] }).projects)
                  ? (parsed as { projects: unknown[] }).projects
                  : [parsed];
            let ok = 0;
            for (const item of candidates.slice(0, 20)) {
                if (!item || typeof item !== "object") continue;
                const p = item as Record<string, unknown>;
                if (typeof p.id !== "string" || !p.id) continue;
                const now = new Date().toISOString();
                await saveCanvasProject(serverUrl, token, {
                    ...p,
                    createdAt: typeof p.createdAt === "string" && p.createdAt ? p.createdAt : now,
                    updatedAt: now,
                } as never);
                ok += 1;
            }
            await load(true);
            h.success();
            Alert.alert("导入完成", ok ? `写入 ${ok} 张画布` : "文件里没有可用的画布数据");
        } catch (e) {
            Alert.alert("导入失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setImporting(false);
        }
    }, [h, load, serverUrl, token]);

    const rename = useCallback(
        (project: Project) => {
            Alert.prompt?.("重命名画布", project.title, (text) => {
                if (!text?.trim() || !token) return;
                void saveCanvasProject(serverUrl, token, { ...project, title: text.trim(), updatedAt: new Date().toISOString() } as never)
                    .then(() => load(true))
                    .catch((e) => Alert.alert("重命名失败", e instanceof Error ? e.message : "未知错误"));
            });
        },
        [load, serverUrl, token],
    );

    const remove = useCallback(
        async (ids: string[]) => {
            if (!token) return;
            try {
                await deleteCanvasProjects(serverUrl, token, ids);
                setSelected([]);
                h.warn();
                await load(true);
            } catch (e) {
                Alert.alert("删除失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h, load, serverUrl, token],
    );

    const menuItems = useMemo(() => {
        const p = projects.find((x) => x.id === menuFor);
        if (!p) return [];
        return [
            { key: "open", label: "打开画布", onPress: () => router.push(`/canvas/${p.id}`) },
            { key: "rename", label: "重命名", onPress: () => rename(p) },
            { key: "export", label: "导出 JSON", subtitle: "存到文件 / 分享", onPress: () => void exportProject(p) },
            { key: "select", label: "批量选择", onPress: () => setSelected([p.id]) },
            {
                key: "delete",
                label: "删除",
                danger: true,
                onPress: () =>
                    Alert.alert("删除画布", `「${p.title}」会被移除，服务器数据一起删。`, [
                        { text: "取消", style: "cancel" },
                        { text: "删除", style: "destructive", onPress: () => void remove([p.id]) },
                    ]),
            },
        ];
    }, [exportProject, menuFor, projects, remove, rename, router]);

    /* ---------------- 顶栏 ---------------- */
    const onNav = (key: string) => {
        h.tap();
        if (key === "home") return setTab("home");
        if (key === "projects") return setTab("projects");
        if (key === "image") return router.push("/studio");
        if (key === "video") return router.push("/video");
        if (key === "drama") return router.push("/drama");
        if (key === "prompts" || key === "assets") return router.push("/library");
    };

    return (
        <View style={[styles.root, { paddingTop: insets.top }]}>
            <View style={styles.navBar}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.navScroll}>
                    {NAV.map((n) => {
                        const Icon = n.icon;
                        const on = (n.key === "home" && tab === "home") || (n.key === "projects" && tab === "projects");
                        return (
                            <Pressable key={n.key} onPress={() => onNav(n.key)} style={styles.navItem}>
                                <Icon size={15} color={on ? c.text : c.textDim} strokeWidth={1.9} />
                                <Text style={[styles.navText, on ? styles.navTextOn : null]}>{n.label}</Text>
                                {on ? <View style={styles.navUnderline} /> : null}
                            </Pressable>
                        );
                    })}
                </ScrollView>
                {tab === "projects" ? (
                    <Pressable onPress={() => void importProject()} hitSlop={6} style={styles.navIcon}>
                        <Text style={styles.navLogin}>导入</Text>
                    </Pressable>
                ) : null}
                <Pressable onPress={() => { h.tap(); toggleTheme(); }} hitSlop={6} style={styles.navIcon}>
                    {isDark ? <Sun size={16} color={c.textDim} strokeWidth={1.9} /> : <Moon size={16} color={c.textDim} strokeWidth={1.9} />}
                </Pressable>
                <Pressable onPress={() => router.push(token ? "/profile" : "/settings")} hitSlop={6} style={styles.navIcon}>
                    <Text style={styles.navLogin}>{token ? (user?.displayName || user?.username || "我的") : "登录"}</Text>
                </Pressable>
            </View>

            {tab === "home" ? (
                <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
                    {/* 轮播 */}
                    <View style={styles.bannerBox} onLayout={(e) => setBannerW(e.nativeEvent.layout.width)}>
                        <ScrollView
                            horizontal
                            pagingEnabled
                            showsHorizontalScrollIndicator={false}
                            onMomentumScrollEnd={(e) => setBanner(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, bannerW)))}
                        >
                            {BANNERS.map((b) => (
                                <Pressable
                                    key={b.key}
                                    style={{ width: bannerW }}
                                    onPress={() => {
                                        h.tap();
                                        if (b.go) router.push(b.go);
                                    }}
                                >
                                    <View style={styles.bannerCard}>
                                        <Image source={{ uri: b.img }} style={styles.bannerImg} resizeMode="cover" />
                                        <View style={styles.bannerOverlay}>
                                            <Text style={styles.bannerTitle}>{b.title}</Text>
                                            <Text style={styles.bannerSub} numberOfLines={1}>
                                                {b.sub}
                                            </Text>
                                        </View>
                                    </View>
                                </Pressable>
                            ))}
                        </ScrollView>
                        <View style={styles.dots}>
                            {BANNERS.map((b, i) => (
                                <View key={b.key} style={[styles.dotItem, i === banner ? styles.dotItemOn : null]} />
                            ))}
                        </View>
                    </View>

                    {/* 输入器 */}
                    <View style={styles.composerWrap}>
                        <View style={styles.composerCard}>
                            <TextInput
                                value={prompt}
                                onChangeText={setPrompt}
                                placeholder="描述创作目标，或让我继续操作画布"
                                placeholderTextColor={c.textFaint}
                                multiline
                                style={styles.composerInput}
                            />
                            <View style={styles.composerRow}>
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.composerLeft}>
                                    <Pressable
                                        style={styles.iconBtn}
                                        hitSlop={6}
                                        onPress={() =>
                                            Alert.alert("添加素材", undefined, [
                                                { text: "打开我的素材", onPress: () => router.push("/library") },
                                                { text: "取消", style: "cancel" },
                                            ])
                                        }
                                    >
                                        <Menu size={16} color={c.text} strokeWidth={2} />
                                    </Pressable>
                                    <Pressable
                                        style={styles.iconBtn}
                                        hitSlop={6}
                                        onPress={() =>
                                            Alert.alert("快捷提示", undefined, [
                                                { text: "故事分镜", onPress: () => setPrompt("把这句故事拆成 6 个分镜，每个分镜配一句英文图片提示词：") },
                                                { text: "产品宣传片", onPress: () => setPrompt("为这个产品写一支 15 秒宣传片的分镜脚本，并给出每个镜头的英文提示词：") },
                                                { text: "风格迁移", onPress: () => setPrompt("把选中的图片换成赛博朋克夜景风格，保留构图和人物姿态。") },
                                                { text: "取消", style: "cancel" },
                                            ])
                                        }
                                    >
                                        <Wand2 size={16} color={c.text} strokeWidth={2} />
                                    </Pressable>
                                    <Pressable style={styles.paramChip} onPress={() => setSizeMenu(true)}>
                                        <ImagePlus size={13} color={c.textDim} strokeWidth={2} />
                                        <Text style={styles.paramText}>自动 · 1:1</Text>
                                    </Pressable>
                                    <Pressable style={styles.paramChip} onPress={() => setSizeMenu(true)}>
                                        <VideoIcon size={13} color={c.textDim} strokeWidth={2} />
                                        <Text style={styles.paramText}>720p · 横屏</Text>
                                    </Pressable>
                                </ScrollView>
                                <View style={styles.composerRight}>
                                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => router.push("/settings")}>
                                        <Settings2 size={16} color={c.textDim} strokeWidth={2} />
                                    </Pressable>
                                    <Pressable style={styles.iconBtn} hitSlop={6} onPress={() => setPrompt("")}>
                                        <Minus size={16} color={c.textDim} strokeWidth={2} />
                                    </Pressable>
                                    <Pressable
                                        style={[styles.sendBtn, (!prompt.trim() || submitting) && { opacity: 0.45 }]}
                                        onPress={() => void submitPrompt()}
                                        disabled={!prompt.trim() || submitting}
                                    >
                                        {submitting ? (
                                            <ActivityIndicator size="small" color={c.accentText} />
                                        ) : (
                                            <ArrowUp size={16} color={c.accentText} strokeWidth={2.4} />
                                        )}
                                    </Pressable>
                                </View>
                            </View>
                        </View>
                    </View>

                    {/* 沉淀每一次好结果 */}
                    <View style={styles.showcase}>
                        <View style={styles.showcaseHead}>
                            <Text style={styles.showcaseTitle}>沉淀每一次好结果</Text>
                            <Pressable style={styles.showcaseCta} onPress={() => router.push("/library")}>
                                <Text style={styles.showcaseCtaText}>提示词仓库</Text>
                            </Pressable>
                        </View>
                        <Text style={styles.showcaseSub}>收藏稳定出图的提示词、参考风格和结果图片，让下一次创作从已有经验开始。</Text>
                        <Pressable style={styles.showcaseLink} onPress={() => router.push("/library")}>
                            <Text style={styles.showcaseLinkText}>提示词库</Text>
                            <ChevronRight size={14} color={c.textDim} strokeWidth={2} />
                        </Pressable>

                        <View style={styles.grid}>
                            {showcase.map((item) => (
                                <Pressable key={item.id} style={styles.gridCard} onPress={() => { h.select(); setPrompt(item.prompt); }}>
                                    {item.coverUrl ? <Image source={{ uri: item.coverUrl }} style={styles.gridImg} resizeMode="cover" /> : null}
                                    <View style={styles.gridOverlay}>
                                        <Text style={styles.gridTitle} numberOfLines={1}>
                                            {item.title}
                                        </Text>
                                        <Text style={styles.gridPrompt} numberOfLines={2}>
                                            {item.prompt}
                                        </Text>
                                    </View>
                                </Pressable>
                            ))}
                            {showcase.length === 0 ? <Text style={styles.emptyText}>提示词库是空的，去「提示词库」加几条。</Text> : null}
                        </View>
                    </View>
                </ScrollView>
            ) : (
                <FlatList
                    data={projects}
                    keyExtractor={(item) => item.id}
                    contentContainerStyle={{ padding: gap.lg, paddingBottom: 110, gap: gap.md }}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={c.textDim} />}
                    ListHeaderComponent={
                        error ? (
                            <Pressable style={styles.errorBar} onPress={() => void load(true)}>
                                <Text style={styles.errorText}>{error}　点按重试</Text>
                            </Pressable>
                        ) : null
                    }
                    ListEmptyComponent={
                        loading ? (
                            <View style={styles.center}>
                                <ActivityIndicator color={c.accent} />
                                <Text style={styles.emptyText}>正在加载画布…</Text>
                            </View>
                        ) : (
                            <View style={styles.center}>
                                <Text style={styles.emptyTitle}>还没有画布</Text>
                                <Text style={styles.emptyText}>点右下「＋ 新建」，或从右上「导入」选一个导出的 JSON。</Text>
                            </View>
                        )
                    }
                    renderItem={({ item }) => {
                        const nodeCount = item.nodes?.length ?? 0;
                        const checked = selected.includes(item.id);
                        return (
                            <Pressable
                                style={[styles.card, checked && { borderColor: c.accent }]}
                                onPress={() => {
                                    if (manage) {
                                        h.select();
                                        setSelected((list) => (list.includes(item.id) ? list.filter((x) => x !== item.id) : [...list, item.id]));
                                        return;
                                    }
                                    router.push(`/canvas/${item.id}`);
                                }}
                                onLongPress={() => {
                                    h.longPress();
                                    setMenuFor(item.id);
                                }}
                            >
                                <View style={{ flex: 1, gap: gap.xs }}>
                                    <Text style={styles.cardTitle} numberOfLines={1}>
                                        {item.title || "未命名画布"}
                                    </Text>
                                    <View style={styles.cardMetaRow}>
                                        <Text style={styles.cardMeta}>{nodeCount} 节点</Text>
                                        <View style={styles.dot} />
                                        <Text style={styles.cardMeta}>{formatTime(item.updatedAt)}</Text>
                                    </View>
                                </View>
                                {checked ? <Text style={[styles.check, { color: c.accent }]}>✓</Text> : null}
                            </Pressable>
                        );
                    }}
                />
            )}

            {tab === "projects" && manage ? (
                <View style={[styles.selectionBar, { paddingBottom: insets.bottom + 12 }]}>
                    <Text style={styles.selectionText}>已选 {selected.length}</Text>
                    <Pressable onPress={() => setSelected(projects.map((p) => p.id))} hitSlop={6}>
                        <Text style={styles.selectionAction}>全选</Text>
                    </Pressable>
                    <Pressable onPress={() => setSelected([])} hitSlop={6}>
                        <Text style={styles.selectionAction}>取消</Text>
                    </Pressable>
                    <Pressable onPress={() => void exportSelected()} hitSlop={6}>
                        <Text style={styles.selectionAction}>导出选中</Text>
                    </Pressable>
                    <Pressable
                        onPress={() =>
                            Alert.alert("批量删除", `${selected.length} 张画布会被移除。`, [
                                { text: "取消", style: "cancel" },
                                { text: "删除", style: "destructive", onPress: () => void remove(selected) },
                            ])
                        }
                        hitSlop={6}
                    >
                        <Text style={[styles.selectionAction, { color: c.danger }]}>删除</Text>
                    </Pressable>
                </View>
            ) : null}

            {tab === "projects" ? (
                <Pressable
                    style={[styles.fab, { bottom: insets.bottom + 28 }]}
                    onPress={() => {
                        void (async () => {
                            const id = await create();
                            if (id) router.push(`/canvas/${id}`);
                        })();
                    }}
                    disabled={importing}
                >
                    {importing ? <ActivityIndicator color={c.accentText} size="small" /> : <Text style={styles.fabText}>＋ 新建</Text>}
                </Pressable>
            ) : null}

            <BottomSheet visible={menuFor !== null} onClose={() => setMenuFor(null)} title="画布">
                <SheetList items={menuItems} onClose={() => setMenuFor(null)} />
            </BottomSheet>

            <BottomSheet visible={sizeMenu} onClose={() => setSizeMenu(false)} title="生成参数">
                <SheetList
                    items={[
                        { key: "s1", label: "自动 · 1:1", onPress: () => setSizeMenu(false) },
                        { key: "s2", label: "16:9 · 1792×1024", onPress: () => setSizeMenu(false) },
                        { key: "s3", label: "9:16 · 1024×1792", onPress: () => setSizeMenu(false) },
                        { key: "s4", label: "720p · 横屏", onPress: () => setSizeMenu(false) },
                        { key: "s5", label: "1080p · 横屏", onPress: () => setSizeMenu(false) },
                    ]}
                    onClose={() => setSizeMenu(false)}
                />
            </BottomSheet>

            {!token ? (
                <Pressable style={styles.loginBar} onPress={() => router.push("/settings")}>
                    <Text style={styles.loginBarText}>还没登录 · 点这里填服务器地址和账号</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    navBar: {
        flexDirection: "row",
        alignItems: "center",
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
        paddingRight: gap.sm,
    },
    navScroll: { paddingHorizontal: gap.md, gap: gap.lg, alignItems: "center" },
    navItem: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 13 },
    navText: { color: c.textDim, fontSize: font.sm },
    navTextOn: { color: c.text, fontWeight: "600" },
    navUnderline: { position: "absolute", left: 0, right: 0, bottom: 8, height: 2, borderRadius: 1, backgroundColor: c.accent },
    navIcon: { paddingHorizontal: 6, paddingVertical: 6 },
    navLogin: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    bannerBox: { paddingTop: gap.md },
    bannerCard: { height: 190, marginHorizontal: gap.md, borderRadius: radius.lg, overflow: "hidden", backgroundColor: c.surfaceAlt },
    bannerImg: { width: "100%", height: "100%" },
    bannerOverlay: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: 14,
        paddingVertical: 12,
        backgroundColor: "rgba(0,0,0,0.42)",
        gap: 3,
    },
    bannerTitle: { color: "#fff", fontSize: 17, fontWeight: "700" },
    bannerSub: { color: "rgba(255,255,255,0.78)", fontSize: 11 },
    dots: { flexDirection: "row", justifyContent: "center", gap: 5, paddingVertical: 10 },
    dotItem: { width: 5, height: 5, borderRadius: 3, backgroundColor: c.border },
    dotItemOn: { width: 16, backgroundColor: c.textDim },
    composerWrap: { paddingHorizontal: 8, paddingTop: 4 },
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
    composerInput: { minHeight: 76, maxHeight: 180, color: c.text, fontSize: font.sm, lineHeight: 20, textAlignVertical: "top", paddingHorizontal: 4 },
    composerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 6 },
    composerLeft: { flexDirection: "row", alignItems: "center", gap: 4, paddingRight: 8 },
    composerRight: { flexDirection: "row", alignItems: "center", gap: 4 },
    iconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    paramChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 32,
        paddingHorizontal: 10,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
    },
    paramText: { color: c.textDim, fontSize: font.xs },
    sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" },
    showcase: { marginTop: gap.xl, borderTopWidth: 1, borderTopColor: c.borderSoft, paddingTop: gap.lg, paddingHorizontal: gap.md, gap: 6 },
    showcaseHead: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
    showcaseTitle: { color: c.text, fontSize: font.xl, fontWeight: "700" },
    showcaseCta: { backgroundColor: c.accent, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 5 },
    showcaseCtaText: { color: c.accentText, fontSize: font.xs, fontWeight: "600" },
    showcaseSub: { color: c.textDim, fontSize: font.sm, lineHeight: 20, textAlign: "center", marginTop: 4 },
    showcaseLink: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 2, paddingVertical: 8 },
    showcaseLinkText: { color: c.textDim, fontSize: font.xs },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    gridCard: { width: "48.6%", height: 150, borderRadius: radius.md, overflow: "hidden", backgroundColor: c.surfaceAlt },
    gridImg: { width: "100%", height: "100%" },
    gridOverlay: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        padding: 8,
        gap: 2,
        backgroundColor: "rgba(0,0,0,0.45)",
    },
    gridTitle: { color: "#fff", fontSize: 12, fontWeight: "600" },
    gridPrompt: { color: "rgba(255,255,255,0.72)", fontSize: 10, lineHeight: 14 },
    center: { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: gap.sm },
    headerActions: { flexDirection: "row", gap: gap.md, paddingRight: 4 },
    headerBtn: { paddingHorizontal: 3, paddingVertical: 2 },
    headerBtnText: { color: c.accent, fontSize: font.md, fontWeight: "600" },
    card: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        padding: gap.lg,
        gap: gap.sm,
    },
    cardTitle: { color: c.text, fontSize: font.lg, fontWeight: "600" },
    cardMetaRow: { flexDirection: "row", alignItems: "center", gap: gap.sm },
    cardMeta: { color: c.textFaint, fontSize: font.xs },
    dot: { width: 3, height: 3, borderRadius: 2, backgroundColor: c.border },
    check: { fontSize: font.xl, fontWeight: "800" },
    emptyTitle: { color: c.text, fontSize: font.lg, fontWeight: "600" },
    emptyText: { color: c.textDim, fontSize: font.sm, lineHeight: 19, textAlign: "center", maxWidth: 300 },
    errorBar: {
        padding: gap.md,
        borderRadius: radius.md,
        backgroundColor: "rgba(220,68,70,0.12)",
        borderWidth: 1,
        borderColor: "rgba(220,68,70,0.5)",
    },
    errorText: { color: c.danger, fontSize: font.xs },
    selectionBar: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: gap.md,
        paddingHorizontal: gap.lg,
        paddingTop: 12,
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
    },
    selectionText: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    selectionAction: { color: c.accent, fontSize: font.sm, fontWeight: "600" },
    fab: {
        position: "absolute",
        right: 18,
        backgroundColor: c.accent,
        borderRadius: radius.pill,
        paddingHorizontal: 20,
        paddingVertical: 13,
        minWidth: 112,
        alignItems: "center",
    },
    fabText: { color: c.accentText, fontWeight: "700", fontSize: font.md },
    loginBar: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: c.accentSoft,
        borderTopWidth: 1,
        borderTopColor: c.accent,
        paddingVertical: 10,
        alignItems: "center",
    },
    loginBarText: { color: c.accent, fontSize: font.sm, fontWeight: "600" },
}));
