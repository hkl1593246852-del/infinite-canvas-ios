import { useCallback, useRef, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewNavigation } from "react-native-webview";

import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { useHaptics } from "../lib/haptics";

/** Web 端把登录态与主题存在这两个键里（zustand persist 的 JSON 结构）。 */
const AUTH_KEY = "infinite-canvas-auth-token-v1";
const THEME_KEY = "infinite-canvas:theme_store";

export default function WebFullScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { path } = useLocalSearchParams<{ path?: string }>();

    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const theme = useAppStore((s) => s.theme);

    const target = `${serverUrl.replace(/\/+$/, "")}${path && path.startsWith("/") ? path : "/canvas"}`;
    const webRef = useRef<WebView>(null);
    const [progress, setProgress] = useState(0);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState<string | null>(null);

    const injected = `
        try {
            localStorage.setItem(${JSON.stringify(AUTH_KEY)}, JSON.stringify({ state: { token: ${JSON.stringify(token ?? "")} }, version: 0 }));
            localStorage.setItem(${JSON.stringify(THEME_KEY)}, JSON.stringify({ state: { theme: ${JSON.stringify(theme)} }, version: 0 }));
        } catch (e) {}
        true;
    `;

    const reload = useCallback(() => {
        h.tap();
        setFailed(null);
        setLoading(true);
        webRef.current?.reload();
    }, [h]);

    return (
        <View style={[styles.root, { paddingTop: insets.top + gap.sm }]}>
            <View style={styles.bar}>
                <Pressable style={styles.roundBtn} onPress={() => { h.tap(); router.back(); }} hitSlop={8}>
                    <Text style={styles.roundBtnText}>×</Text>
                </Pressable>
                <Text style={styles.barTitle} numberOfLines={1}>
                    {target.replace(/^https?:\/\//, "")}
                </Text>
                <Pressable style={styles.roundBtn} onPress={reload} hitSlop={8}>
                    <Text style={styles.smallIcon}>↻</Text>
                </Pressable>
            </View>

            {progress > 0 && progress < 1 ? (
                <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
                </View>
            ) : null}

            <WebView
                ref={webRef}
                source={{ uri: target }}
                style={styles.web}
                containerStyle={styles.web}
                originWhitelist={["*"]}
                javaScriptEnabled
                domStorageEnabled
                sharedCookiesEnabled
                thirdPartyCookiesEnabled
                allowsBackForwardNavigationGestures
                injectedJavaScriptBeforeContentLoaded={injected}
                onLoadStart={() => {
                    setLoading(true);
                    setFailed(null);
                }}
                onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
                onLoadEnd={() => setLoading(false)}
                onError={({ nativeEvent }) => {
                    setLoading(false);
                    setFailed(nativeEvent.description || "页面加载失败");
                }}
                onHttpError={({ nativeEvent }) => {
                    if (nativeEvent.statusCode >= 400) {
                        setLoading(false);
                        setFailed(`服务器返回 ${nativeEvent.statusCode}`);
                    }
                }}
                onShouldStartLoadWithRequest={(req: WebViewNavigation) => {
                    const sameOrigin = req.url.startsWith(serverUrl);
                    if (!sameOrigin && /^https?:/i.test(req.url)) {
                        void Linking.openURL(req.url).catch(() => undefined);
                        return false;
                    }
                    return true;
                }}
            />

            {loading ? (
                <View style={styles.overlay} pointerEvents="none">
                    <ActivityIndicator color={c.accent} />
                    <Text style={styles.overlayText}>正在加载网页引擎…</Text>
                </View>
            ) : null}

            {failed ? (
                <View style={styles.overlay}>
                    <Text style={styles.failTitle}>打不开这个地址</Text>
                    <Text style={styles.failText}>{failed}</Text>
                    <Text style={styles.failHint}>确认服务器 {serverUrl} 在跑，并且手机与它在同一个网络。</Text>
                    <Pressable style={styles.retryBtn} onPress={reload}>
                        <Text style={styles.retryText}>重试</Text>
                    </Pressable>
                </View>
            ) : null}
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    bar: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingHorizontal: gap.md, paddingBottom: gap.sm },
    roundBtn: {
        width: 34,
        height: 34,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
    },
    roundBtnText: { color: c.text, fontSize: 17, marginTop: -1 },
    smallIcon: { color: c.text, fontSize: 15 },
    barTitle: { flex: 1, color: c.textDim, fontSize: font.sm, textAlign: "center" },
    progressTrack: { height: 2, backgroundColor: c.borderSoft },
    progressFill: { height: 2, backgroundColor: c.accent },
    web: { flex: 1, backgroundColor: c.bg },
    overlay: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: "center",
        justifyContent: "center",
        gap: gap.sm,
        backgroundColor: c.bg,
        padding: gap.xl,
    },
    overlayText: { color: c.textDim, fontSize: font.sm },
    failTitle: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    failText: { color: c.danger, fontSize: font.sm, textAlign: "center" },
    failHint: { color: c.textFaint, fontSize: font.xs, textAlign: "center", lineHeight: 17 },
    retryBtn: { marginTop: gap.sm, backgroundColor: c.accent, borderRadius: radius.md, paddingHorizontal: 22, paddingVertical: 11 },
    retryText: { color: c.accentText, fontSize: font.md, fontWeight: "700" },
}));
