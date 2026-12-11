import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useNavigation } from "expo-router";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Pressable,
    RefreshControl,
    StyleSheet,
    Text,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayoutEffect } from "react";

import { fetchCurrentUser, listCanvasProjects, saveCanvasProject } from "../lib/api";
import { createEmptyProject, nextCanvasTitle } from "../lib/factory";
import { useAppStore } from "../lib/store";
import { radius, makeStyles, useColors, gap, font } from "../lib/theme";
import type { CanvasProject } from "../lib/types";

function formatTime(iso: string) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ProjectListScreen() {
    const styles = useStyles();
    const c = useColors();
    const router = useRouter();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);
    const theme = useAppStore((s) => s.theme);
    const toggleTheme = useAppStore((s) => s.toggleTheme);

    const [projects, setProjects] = useState<CanvasProject[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(
        async (isRefresh = false) => {
            if (!token) return;
            isRefresh ? setRefreshing(true) : setLoading(true);
            setError(null);
            try {
                const list = await listCanvasProjects(serverUrl, token);
                setProjects(Array.isArray(list) ? list : []);
                if (!user) {
                    const me = await fetchCurrentUser(serverUrl, token);
                    setUser(me);
                }
            } catch (e) {
                setError(e instanceof Error ? e.message : "加载失败");
            } finally {
                isRefresh ? setRefreshing(false) : setLoading(false);
            }
        },
        [serverUrl, token, user, setUser],
    );

    const create = useCallback(async () => {
        if (!token) {
            router.push("/settings");
            return;
        }
        setCreating(true);
        try {
            const project = createEmptyProject(nextCanvasTitle(projects.length));
            const saved = await saveCanvasProject(serverUrl, token, project);
            const id = (saved as CanvasProject)?.id || project.id;
            await load(true);
            router.push(`/canvas/${id}`);
        } catch (e) {
            Alert.alert("新建失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setCreating(false);
        }
    }, [load, projects.length, router, serverUrl, token]);

    useLayoutEffect(() => {
        navigation.setOptions({
            headerRight: () => (
                <View style={styles.headerActions}>
                    <Pressable hitSlop={8} onPress={() => void create()} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>{creating ? "创建中…" : "新建"}</Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => router.push("/library")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>素材</Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => router.push("/settings")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>设置</Text>
                    </Pressable>
                </View>
            ),
        });
    }, [creating, create, navigation, router]);

    const tools = useMemo(
        () => [
            { key: "web", label: "完整版（网页引擎）", onPress: () => router.push({ pathname: "/web", params: { path: "/canvas" } }) },
            { key: "studio", label: "批量生图", onPress: () => router.push("/studio") },
            { key: "video", label: "视频创作台", onPress: () => router.push("/video") },
            { key: "agent", label: "Agent", onPress: () => router.push("/agent") },
            { key: "library", label: "提示词/素材", onPress: () => router.push("/library") },
            { key: "scene", label: "全景/机位", onPress: () => router.push("/scene") },
            { key: "director", label: "导演台（3D）", onPress: () => router.push("/director") },
            { key: "image", label: "生图工作台", onPress: () => router.push("/image") },
            { key: "theme", label: theme === "dark" ? "切换浅色" : "切换深色", onPress: () => toggleTheme() },
            { key: "profile", label: "账号与数据", onPress: () => router.push("/profile") },
            { key: "settings", label: "设置", onPress: () => router.push("/settings") },
        ],
        [router, theme, toggleTheme],
    );

    useEffect(() => {
        void load();
    }, [load]);

    if (!token) {
        return (
            <View style={[styles.center, { paddingBottom: insets.bottom }]}>
                <Text style={styles.emptyTitle}>还没有登录</Text>
                <Text style={styles.emptyText}>
                    在设置里填上你自己的画布服务器地址，用账号登录后就能在手机上建画布、看画布。
                </Text>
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
                    {user ? `${user.displayName || user.username}` : "已登录"}
                </Text>
                <Text style={styles.statusDim} numberOfLines={1}>
                    {serverUrl.replace(/^https?:\/\//, "")}
                </Text>
            </View>

            {error ? (
                <Pressable style={styles.errorBar} onPress={() => void load(true)}>
                    <Text style={styles.errorText}>{error}</Text>
                    <Text style={styles.errorRetry}>点按重试</Text>
                </Pressable>
            ) : null}

            <FlatList
                data={projects}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ padding: 16, paddingBottom: 96, gap: 12 }}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => void load(true)}
                        tintColor={c.textDim}
                    />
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
                            <Text style={styles.emptyText}>
                                点下面的「新建画布」，直接在手机上建一张，建完就能进画布。
                            </Text>
                            <Pressable style={styles.primaryBtn} onPress={() => void create()}>
                                <Text style={styles.primaryBtnText}>新建画布</Text>
                            </Pressable>
                        </View>
                    )
                }
                renderItem={({ item }) => {
                    const nodeCount = item.nodes?.length ?? 0;
                    const imageCount = (item.nodes ?? []).filter((n) => n.type === "image").length;
                    return (
                        <Pressable
                            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                            onPress={() => router.push(`/canvas/${item.id}`)}
                        >
                            <Text style={styles.cardTitle} numberOfLines={1}>
                                {item.title || "未命名画布"}
                            </Text>
                            <View style={styles.cardMetaRow}>
                                <Text style={styles.cardMeta}>{nodeCount} 个节点</Text>
                                <View style={styles.dot} />
                                <Text style={styles.cardMeta}>{imageCount} 张图</Text>
                                <View style={styles.dot} />
                                <Text style={styles.cardMeta}>{formatTime(item.updatedAt)}</Text>
                            </View>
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

            <Pressable style={styles.fab} onPress={() => void create()} disabled={creating}>
                {creating ? (
                    <ActivityIndicator color={c.accentText} size="small" />
                ) : (
                    <Text style={styles.fabText}>＋ 新建画布</Text>
                )}
            </Pressable>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    center: { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: 10 },
    statusBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: c.borderSoft,
    },
    statusText: { color: c.text, fontSize: 13, fontWeight: "600", flexShrink: 1 },
    statusDim: { color: c.textFaint, fontSize: 12, flexShrink: 1, marginLeft: 12 },
    headerActions: { flexDirection: "row", gap: 12, paddingRight: 4 },
    headerBtn: { paddingHorizontal: 3, paddingVertical: 2 },
    headerBtnText: { color: c.accent, fontSize: 15, fontWeight: "600" },
    card: {
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        padding: 16,
        gap: 8,
    },
    cardPressed: { backgroundColor: c.surfaceAlt, borderColor: c.accent },
    cardTitle: { color: c.text, fontSize: 16, fontWeight: "600" },
    cardMetaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    cardMeta: { color: c.textFaint, fontSize: 12 },
    dot: { width: 3, height: 3, borderRadius: 2, backgroundColor: c.border },
    emptyTitle: { color: c.text, fontSize: 17, fontWeight: "600" },
    emptyText: { color: c.textDim, fontSize: 13, lineHeight: 20, textAlign: "center", maxWidth: 300 },
    primaryBtn: {
        marginTop: 6,
        backgroundColor: c.accent,
        borderRadius: radius.md,
        paddingHorizontal: 22,
        paddingVertical: 11,
    },
    primaryBtnText: { color: c.accentText, fontSize: 15, fontWeight: "700" },
    errorBar: {
        marginHorizontal: 16,
        marginTop: 12,
        padding: 12,
        borderRadius: radius.md,
        backgroundColor: "rgba(220,68,70,0.12)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(220,68,70,0.5)",
        gap: 4,
    },
    errorText: { color: c.danger, fontSize: 12, lineHeight: 18 },
    errorRetry: { color: c.textDim, fontSize: 11 },
    fab: {
        position: "absolute",
        right: 18,
        bottom: 28,
        backgroundColor: c.accent,
        borderRadius: 999,
        paddingHorizontal: 20,
        paddingVertical: 13,
        minWidth: 132,
        alignItems: "center",
    },
    fabText: { color: c.accentText, fontWeight: "700", fontSize: 15 },
    tools: { marginTop: 18, gap: 10 },
    toolsTitle: { color: c.textDim, fontSize: 12, fontWeight: "600" },
    toolsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    toolCard: {
        flexBasis: "47%",
        flexGrow: 1,
        backgroundColor: c.surface,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        paddingVertical: 16,
        alignItems: "center",
    },
    toolLabel: { color: c.text, fontSize: 14, fontWeight: "600" },
}));
