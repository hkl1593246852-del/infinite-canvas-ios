import { useCallback, useEffect, useState } from "react";
import { useRouter, useNavigation } from "expo-router";
import {
    ActivityIndicator,
    FlatList,
    Pressable,
    RefreshControl,
    StyleSheet,
    Text,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayoutEffect } from "react";

import { fetchCurrentUser, listCanvasProjects } from "../lib/api";
import { useAppStore } from "../lib/store";
import { colors, radius } from "../lib/theme";
import type { CanvasProject } from "../lib/types";

function formatTime(iso: string) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ProjectListScreen() {
    const router = useRouter();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);

    const [projects, setProjects] = useState<CanvasProject[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useLayoutEffect(() => {
        navigation.setOptions({
            headerRight: () => (
                <View style={styles.headerActions}>
                    <Pressable hitSlop={8} onPress={() => router.push("/image")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>生图</Text>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => router.push("/settings")} style={styles.headerBtn}>
                        <Text style={styles.headerBtnText}>设置</Text>
                    </Pressable>
                </View>
            ),
        });
    }, [navigation, router]);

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

    useEffect(() => {
        void load();
    }, [load]);

    if (!token) {
        return (
            <View style={[styles.center, { paddingBottom: insets.bottom }]}>
                <Text style={styles.emptyTitle}>还没有登录</Text>
                <Text style={styles.emptyText}>
                    在设置里填上你自己的画布服务器地址，用账号登录后这里会出现画布列表。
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
                contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => void load(true)}
                        tintColor={colors.textDim}
                    />
                }
                ListEmptyComponent={
                    loading ? (
                        <View style={styles.center}>
                            <ActivityIndicator color={colors.accent} />
                            <Text style={styles.emptyText}>正在加载画布…</Text>
                        </View>
                    ) : (
                        <View style={styles.center}>
                            <Text style={styles.emptyTitle}>还没有画布</Text>
                            <Text style={styles.emptyText}>
                                画布在网页端创建后会同步到账号，这里就能看到。下拉可以刷新。
                            </Text>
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
            />

            <Pressable style={styles.fab} onPress={() => void load(true)}>
                <Text style={styles.fabText}>刷新</Text>
            </Pressable>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    center: { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: 10 },
    statusBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.borderSoft,
    },
    statusText: { color: colors.text, fontSize: 13, fontWeight: "600", flexShrink: 1 },
    statusDim: { color: colors.textFaint, fontSize: 12, flexShrink: 1, marginLeft: 12 },
    headerActions: { flexDirection: "row", gap: 14, paddingRight: 4 },
    headerBtn: { paddingHorizontal: 4, paddingVertical: 2 },
    headerBtnText: { color: colors.accent, fontSize: 15, fontWeight: "600" },
    card: {
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        padding: 16,
        gap: 8,
    },
    cardPressed: { backgroundColor: colors.surfaceAlt, borderColor: colors.accent },
    cardTitle: { color: colors.text, fontSize: 16, fontWeight: "600" },
    cardMetaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    cardMeta: { color: colors.textFaint, fontSize: 12 },
    dot: { width: 3, height: 3, borderRadius: 2, backgroundColor: colors.border },
    emptyTitle: { color: colors.text, fontSize: 17, fontWeight: "600" },
    emptyText: { color: colors.textDim, fontSize: 13, lineHeight: 20, textAlign: "center", maxWidth: 300 },
    primaryBtn: {
        marginTop: 6,
        backgroundColor: colors.accent,
        borderRadius: radius.md,
        paddingHorizontal: 22,
        paddingVertical: 11,
    },
    primaryBtnText: { color: colors.accentText, fontSize: 15, fontWeight: "700" },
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
    errorText: { color: colors.danger, fontSize: 12, lineHeight: 18 },
    errorRetry: { color: colors.textDim, fontSize: 11 },
    fab: {
        position: "absolute",
        right: 18,
        bottom: 24,
        backgroundColor: colors.accent,
        borderRadius: 999,
        paddingHorizontal: 18,
        paddingVertical: 12,
    },
    fabText: { color: colors.accentText, fontWeight: "700", fontSize: 14 },
});
