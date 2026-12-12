import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from "react-native";

import { fetchCurrentUser, listCanvasProjects } from "../lib/api";
import { fetchMyAssets } from "../lib/api-extra";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { APP_VERSION } from "../lib/version";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Section } from "../lib/ui";

export default function ProfileScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const router = useRouter();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);
    const logout = useAppStore((s) => s.logout);

    const [loading, setLoading] = useState(false);
    const [canvases, setCanvases] = useState(0);
    const [assets, setAssets] = useState(0);

    const reload = useCallback(async () => {
        if (!token) return;
        setLoading(true);
        try {
            const [me, list, mine] = await Promise.all([
                fetchCurrentUser(serverUrl, token).catch(() => null),
                listCanvasProjects(serverUrl, token).catch(() => null),
                fetchMyAssets(serverUrl, token).catch(() => null),
            ]);
            if (me) setUser(me);
            if (list) setCanvases(Array.isArray(list) ? list.length : 0);
            if (mine) setAssets(mine.assets?.length ?? 0);
        } finally {
            setLoading(false);
        }
    }, [serverUrl, token, setUser]);

    useEffect(() => {
        const timer = setTimeout(() => void reload(), 0);
        return () => clearTimeout(timer);
    }, [reload]);

    return (
        <ScrollView style={styles.root} contentContainerStyle={{ padding: gap.lg, paddingBottom: 48, gap: gap.md }}>
            <Section title="账号">
                <Text style={styles.name}>{user?.displayName || user?.username || "未登录"}</Text>
                <Text style={styles.meta}>
                    角色 {user?.role ?? "-"} · 积分 {Math.round(user?.credits ?? 0)} · 注册 {user?.createdAt?.slice(0, 10) ?? "-"}
                </Text>
                <Text style={styles.meta}>服务器 {serverUrl.replace(/^https?:\/\//, "")}</Text>
            </Section>

            <Section title="数据">
                <View style={styles.statRow}>
                    <Pressable style={styles.stat} onPress={() => { h.tap(); router.push("/"); }}>
                        <Text style={styles.statNum}>{canvases}</Text>
                        <Text style={styles.statLabel}>画布</Text>
                    </Pressable>
                    <Pressable style={styles.stat} onPress={() => { h.tap(); router.push("/library?tab=mine"); }}>
                        <Text style={styles.statNum}>{assets}</Text>
                        <Text style={styles.statLabel}>我的素材</Text>
                    </Pressable>
                    <Pressable style={styles.stat} onPress={() => { h.tap(); router.push("/studio"); }}>
                        <Text style={styles.statNum}>→</Text>
                        <Text style={styles.statLabel}>生图历史</Text>
                    </Pressable>
                </View>
                <View style={{ flexDirection: "row", gap: gap.sm }}>
                    <Button title={loading ? "刷新中…" : "刷新数据"} variant="ghost" onPress={() => void reload()} />
                </View>
            </Section>

            <Section title="外观与手感">
                <View style={{ flexDirection: "row", gap: gap.sm, flexWrap: "wrap" }}>
                    <Button title="切换深浅色" variant="ghost" onPress={() => useAppStore.getState().toggleTheme()} />
                    <Button
                        title={useAppStore.getState().hapticsEnabled ? "关闭震动" : "开启震动"}
                        variant="ghost"
                        onPress={() => useAppStore.getState().setHaptics(!useAppStore.getState().hapticsEnabled)}
                    />
                </View>
                <Text style={styles.meta}>也可以在「设置」里改，改动会记住。</Text>
            </Section>

            <Section title="关于">
                <Text style={styles.meta}>无限画布 iOS 原生客户端 · {APP_VERSION}</Text>
                <Text style={styles.meta}>基于 tigerowo/infinite-canvas（AGPL-3.0）的接口与数据结构</Text>
                <Text style={styles.meta}>服务端：Go + Gin + GORM · 客户端：React Native + Expo SDK 57</Text>
                <Text style={styles.meta}>
                    手机端不跑 Codex / MCP：那两块依赖电脑上的本地服务与插件，留在网页端使用。
                </Text>
            </Section>

            <View style={{ flexDirection: "row", gap: gap.sm }}>
                <View style={{ flex: 1 }}>
                    <Button title="去设置" variant="ghost" onPress={() => router.push("/settings")} />
                </View>
                <View style={{ flex: 1 }}>
                    <Button
                        title="退出登录"
                        variant="danger"
                        onPress={() =>
                            Alert.alert("退出登录", "本机登录态会被清除，画布仍保存在服务器。", [
                                { text: "取消", style: "cancel" },
                                {
                                    text: "退出",
                                    style: "destructive",
                                    onPress: () => {
                                        logout();
                                        h.warn();
                                        router.replace("/settings");
                                    },
                                },
                            ])
                        }
                    />
                </View>
            </View>
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    name: { color: c.text, fontSize: font.xl, fontWeight: "700" },
    meta: { color: c.textDim, fontSize: font.sm, lineHeight: 19 },
    statRow: { flexDirection: "row", gap: gap.md },
    stat: {
        flex: 1,
        backgroundColor: c.surfaceAlt,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        paddingVertical: gap.md,
        alignItems: "center",
        gap: 2,
    },
    statNum: { color: c.accent, fontSize: font.xl, fontWeight: "800" },
    statLabel: { color: c.textDim, fontSize: font.xs },
}));