import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, Stack } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { WebView, type WebViewNavigation } from "react-native-webview";

import {
    createDouyinWebOAuthUrl,
    DOUYIN_PENDING_KEY,
    type DouyinOAuthPending,
} from "../lib/douyin-oauth";
import { useColors } from "../lib/theme";
import { Button, Section } from "../lib/ui";

function queryParam(url: string, name: string) {
    const match = url.match(new RegExp(`[?&]${name}=([^&#]*)`));
    if (!match) return "";
    try {
        return decodeURIComponent(match[1].replace(/\+/g, " "));
    } catch {
        return match[1];
    }
}

export default function DouyinAuthScreen() {
    const c = useColors();
    const [pending, setPending] = useState<DouyinOAuthPending | null>(null);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        let alive = true;
        void (async () => {
            try {
                const raw = await AsyncStorage.getItem(DOUYIN_PENDING_KEY);
                if (!raw) throw new Error("缺少登录会话，请返回豆包登录页重新发起抖音登录。");
                const parsed = JSON.parse(raw) as DouyinOAuthPending;
                if (alive) setPending(parsed);
            } catch (e) {
                if (alive) setError(e instanceof Error ? e.message : "读取登录会话失败");
            } finally {
                if (alive) setReady(true);
            }
        })();
        return () => {
            alive = false;
        };
    }, []);

    const source = useMemo(
        () => (pending ? { uri: createDouyinWebOAuthUrl(pending.state) } : undefined),
        [pending],
    );

    const handleRequest = (request: WebViewNavigation) => {
        const target = request.url || "";
        if (!pending) return false;
        if (target.startsWith("https://www.doubao.com/auth/callback")) {
            const code = queryParam(target, "code");
            const state = queryParam(target, "state") || pending.state;
            const errorCode = queryParam(target, "error") || queryParam(target, "error_code");
            const errorDesc = queryParam(target, "error_description") || queryParam(target, "error_msg");
            router.replace({
                pathname: "/oauth/douyin",
                params: { code, state, error: errorCode, error_description: errorDesc },
            });
            return false;
        }
        return /^(https?:|about:|data:)/i.test(target);
    };

    return (
        <View style={{ flex: 1, backgroundColor: c.bg }}>
            <Stack.Screen options={{ title: "抖音官方授权" }} />
            {!ready ? (
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                    <ActivityIndicator color={c.accent} />
                </View>
            ) : error ? (
                <View style={{ padding: 12 }}>
                    <Section title="抖音授权">
                        <Text style={{ color: c.danger, marginBottom: 12 }}>{error}</Text>
                        <Button title="返回豆包登录页" onPress={() => router.replace("/doubao-login")} />
                    </Section>
                </View>
            ) : source ? (
                <WebView
                    source={source}
                    originWhitelist={["*"]}
                    onShouldStartLoadWithRequest={handleRequest}
                    onError={(event) => setError(event.nativeEvent.description || "抖音授权页加载失败")}
                    setSupportMultipleWindows={false}
                    sharedCookiesEnabled
                    thirdPartyCookiesEnabled
                    startInLoadingState
                    renderLoading={() => (
                        <View
                            style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                right: 0,
                                bottom: 0,
                                alignItems: "center",
                                justifyContent: "center",
                                backgroundColor: c.bg,
                            }}
                        >
                            <ActivityIndicator color={c.accent} />
                        </View>
                    )}
                />
            ) : null}
        </View>
    );
}
