import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useNavigation } from "expo-router";
import { useLayoutEffect } from "react";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Pressable,
    RefreshControl,
    Text,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { deleteCanvasProjects, fetchCurrentUser, listCanvasProjects, saveCanvasProject } from "../lib/api";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { BottomSheet, SheetList } from "../components/canvas/sheets";

function formatTime(iso: string) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Project = { id: string; title: string; nodes?: unknown[]; connections?: unknown[]; updatedAt: string };

export default function ProjectListScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const router = useRouter();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);

    const [projects, setProjects] = useState<Project[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [selected, setSelected] = useState<string[]>([]);
    const [importing, setImporting] = useState(false);

    const manage = selected.length > 0;

    const load = useCallback(
        async (isRefresh = false) => {
            if (!token) return;
            isRefresh ? setRefreshing(true) : setLoading(true);
            setError(null);
            try {
                const list = await listCanvasProjects(serverUrl, token);
                setProjects((Array.isArray(list) ? list : []) as Project[]);
                if (!user) setUser(await fetchCurrentUser(serverUrl, token));
            } catch (e) {
                setError(e instanceof Error ? e.message : "加载失败");
            } finally {
                isRefresh ? setRefreshing(false) : setLoading(false);
            }
        },
        [serverUrl, token, user, setUser],
    );

    useEffect(() => {
        void load();
    }, [load]);

    useLayoutEffect(() => {
        navigation.setOptions({
            headerRight: () => (
                <View style={styles.headerActions}>
                    <Pressable hitSlop={8} onPress={() => void importProject()} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>导入</Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => router.push("/library")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>素材</Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => router.push("/profile")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>我的</Text>
                    </Pressable>
                </View>
            ),
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navigation, router, token]);

    const tools = useMemo(
        () => [
            { key: "web", label: "完整版（网页引擎）", onPress: () => router.push({ pathname: "/web", params: { path: "/canvas" } }) },
            { key: "studio", label: "批量生图", onPress: () => router.push("/studio") },
            { key: "video", label: "视频创作台", onPress: () => router.push("/video") },
            { key: "agent", label: "Agent", onPress: () => router.push("/agent") },
            { key: "library", label: "提示词/素材", onPress: () => router.push("/library") },
            { key: "scene", label: "全景/机位", onPress: () => router.push("/scene") },
            { key: "director", label: "导演台（3D）", onPress: () => router.push("/director") },
            { key: "profile", label: "账号与数据", onPress: () => router.push("/profile") },
        ],
        [router],
    );

    const create = useCallback(async () => {
        if (!token) {
            router.push("/settings");
            return;
        }
        try {
            const now = new Date().toISOString();
            const project = {
                id: `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
                title: `画布 ${projects.length + 1}`,
                createdAt: now,
                updatedAt: now,
                nodes: [],
                connections: [],
                chatSessions: [],
                activeChatId: null,
                agentConfig: null,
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
            router.push(`/canvas/${saved?.id ?? project.id}`);
        } catch (e) {
            Alert.alert("新建失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, load, projects.length, router, serverUrl, token]);

    const exportProject = useCallback(
        async (project: Project) => {
            try {
                const path = `${FileSystem.cacheDirectory}${(project.title || "canvas").replace(/[^\w\u4e00-\u9fa5-]/g, "_")}.json`;
                await FileSystem.writeAsStringAsync(path, JSON.stringify(project, null, 2), {
                    encoding: FileSystem.EncodingType.UTF8,
                });
                if (await Sharing.isAvailableAsync()) {
                    await Sharing.shareAsync(path, { mimeType: "application/json", dialogTitle: "导出画布" });
                } else {
                    Alert.alert("已导出", path);
                }
                h.success();
            } catch (e) {
                Alert.alert("导出失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h],
    );

    const importProject = useCallback(async () => {
        if (!token) {
            Alert.alert("先登录", "导入画布需要登录账号。");
            return;
        }
        setImporting(true);
        try {
            const res = await DocumentPicker.getDocumentAsync({ type: "application/json", copyToCacheDirectory: true });
            if (res.canceled || !res.assets?.[0]?.uri) return;
            const raw = await FileSystem.readAsStringAsync(res.assets[0].uri);
            const parsed = JSON.parse(raw) as unknown;
            const candidates: unknown[] = Array.isArray(parsed)
                ? parsed
                : parsed && typeof parsed === "object" && Array.isArray((parsed as { projects?: unknown[] }).projects)
                  ? ((parsed as { projects: unknown[] }).projects)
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
            {
                key: "select",
                label: "批量选择",
                onPress: () => setSelected([p.id]),
            },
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

    if (!token) {
        return (
            <View style={[styles.center, { paddingBottom: insets.bottom }]}>
                <Text style={styles.emptyTitle}>还没有登录</Text>
                <Text style={styles.emptyText}>在设置里填上画布服务器地址并用账号登录，就能在手机上建画布、看画布。</Text>
                <Pressable style={styles.primaryBtn} onPress={() => router.push("/settings")}>
                    <Text style={styles.primaryBtnText}>去设置</Text>
                </Pressable>
            </View>
        );
    }

    return (
        <View style={[styles.root, { paddingBottom: insets.bottom }]}>
            <View style={styles.statusBar}>
                <Text style={styles.statusText} numberOfLines={1}>
                    {user ? user.displayName || user.username : "已登录"}
                </Text>
                <Text style={styles.statusDim} numberOfLines={1}>
                    {serverUrl.replace(/^https?:\/\//, "")}
                </Text>
            </View>

            {error ? (
                <Pressable style={styles.errorBar} onPress={() => void load(true)}>
                    <Text style={styles.errorText}>{error}　点按重试</Text>
                </Pressable>
            ) : null}

            <FlatList
                data={projects}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: gap.lg, paddingBottom: 110, gap: gap.md }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={c.textDim} />}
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
                                    setSelected((list) =>
                                        list.includes(item.id) ? list.filter((x) => x !== item.id) : [...list, item.id],
                                    );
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
                ListFooterComponent={
                    <View style={styles.tools}>
                        <Text style={styles.toolsTitle}>创作工具</Text>
                        <View style={styles.toolsGrid}>
                            {tools.map((t) => (
                                <Pressable key={t.key} style={styles.toolCard} onPress={t.onPress}>
                                    <Text style={styles.toolLabel}>{t.label}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                }
            />

            {manage ? (
                <View style={styles.selectionBar}>
                    <Text style={styles.selectionText}>已选 {selected.length}</Text>
                    <Pressable onPress={() => setSelected(projects.map((p) => p.id))} hitSlop={6}>
                        <Text style={styles.selectionAction}>全选</Text>
                    </Pressable>
                    <Pressable onPress={() => setSelected([])} hitSlop={6}>
                        <Text style={styles.selectionAction}>取消</Text>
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

            <Pressable style={styles.fab} onPress={() => void create()} disabled={importing}>
                {importing ? <ActivityIndicator color={c.accentText} size="small" /> : <Text style={styles.fabText}>＋ 新建</Text>}
            </Pressable>

            <BottomSheet visible={menuFor !== null} onClose={() => setMenuFor(null)} title="画布">
                <SheetList items={menuItems} onClose={() => setMenuFor(null)} />
            </BottomSheet>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    center: { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: gap.sm },
    statusBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.lg,
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    statusText: { color: c.text, fontSize: font.sm, fontWeight: "600", flexShrink: 1 },
    statusDim: { color: c.textFaint, fontSize: font.xs, flexShrink: 1, marginLeft: gap.md },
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
    primaryBtn: { marginTop: gap.sm, backgroundColor: c.accent, borderRadius: radius.md, paddingHorizontal: 22, paddingVertical: 11 },
    primaryBtnText: { color: c.accentText, fontSize: font.md, fontWeight: "700" },
    errorBar: {
        marginHorizontal: gap.lg,
        marginTop: gap.md,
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
        paddingVertical: 12,
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
    },
    selectionText: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    selectionAction: { color: c.accent, fontSize: font.sm, fontWeight: "600" },
    fab: {
        position: "absolute",
        right: 18,
        bottom: 28,
        backgroundColor: c.accent,
        borderRadius: radius.pill,
        paddingHorizontal: 20,
        paddingVertical: 13,
        minWidth: 112,
        alignItems: "center",
    },
    fabText: { color: c.accentText, fontWeight: "700", fontSize: font.md },
    tools: { marginTop: gap.xl, gap: gap.sm },
    toolsTitle: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    toolsGrid: { flexDirection: "row", flexWrap: "wrap", gap: gap.sm },
    toolCard: {
        flexBasis: "47%",
        flexGrow: 1,
        backgroundColor: c.surface,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        paddingVertical: gap.lg,
        alignItems: "center",
    },
    toolLabel: { color: c.text, fontSize: font.md, fontWeight: "600" },
}));
