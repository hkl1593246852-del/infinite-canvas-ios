import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";

import { dolaDoubaoOpenExchange } from "../../lib/dola-admin";
import { DOUBAO_OPEN_PENDING_KEY, type DoubaoOpenPending } from "../../lib/doubao-open-oauth";
import { gap, useColors } from "../../lib/theme";
import { Button, Section } from "../../lib/ui";

function one(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function displayName(user: Record<string, unknown> | undefined) {
    if (!user) return "豆包用户";
    return String(user.name || user.en_name || user.open_id || user.user_id || "豆包用户");
}

export default function DoubaoOpenOAuthScreen() {
    const c = useColors();
    const params = useLocalSearchParams<{
        code?: string | string[];
        state?: string | string[];
        error?: string | string[];
        error_description?: string | string[];
    }>();
    const code = one(params.code);
    const state = one(params.state);
    const error = one(params.error);
    const errorDesc = one(params.error_description);
    const [status, setStatus] = useState("正在完成豆包 App 原生授权…");
    const [user, setUser] = useState<Record<string, unknown> | undefined>();
    const [errorText, setErrorText] = useState("");
    const [done, setDone] = useState(false);
    const started = useRef(false);

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        let alive = true;
        void (async () => {
            try {
                const raw = await AsyncStorage.getItem(DOUBAO_OPEN_PENDING_KEY);
                if (!raw) throw new Error("缺少授权会话，请回到豆包账号登录页重新发起。");
                const pending = JSON.parse(raw) as DoubaoOpenPending;
                if (error) throw new Error(errorDesc || `豆包拒绝了本次授权（${error}）`);
                if (!code) throw new Error("未收到豆包授权码，请返回重试。");
                if (!state || state !== pending.state) throw new Error("授权状态校验失败，请返回重新发起。");
                if (alive) setStatus("正在用授权码换取豆包开放平台令牌…");
                const result = await dolaDoubaoOpenExchange(pending.base, pending.token, code, state);
                await AsyncStorage.removeItem(DOUBAO_OPEN_PENDING_KEY);
                if (!alive) return;
                setUser(result.user);
                setDone(true);
                setStatus(result.user_error ? `授权完成；用户信息读取遇到提示：${result.user_error}` : "豆包 App 原生授权完成。");
            } catch (e) {
                if (!alive) return;
                setStatus("授权未完成");
                setErrorText(e instanceof Error ? e.message : "豆包 App 授权失败");
            }
        })();
        return () => {
            alive = false;
        };
    }, [code, error, errorDesc, state]);

    return (
        <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 12, gap: gap.md }}>
            <Stack.Screen options={{ title: "豆包 App 授权" }} />
            <Section title="豆包 App 原生授权">
                <View style={{ alignItems: "center", gap: gap.sm, paddingVertical: 12 }}>
                    {!done && !errorText ? <ActivityIndicator color={c.accent} /> : null}
                    <Text style={{ color: done ? c.success : c.text, fontSize: 15, fontWeight: "700", textAlign: "center" }}>
                        {status}
                    </Text>
                    {done && user ? (
                        <Text style={{ color: c.textDim, textAlign: "center" }}>
                            {displayName(user)}
                            {user.open_id ? ` · ${String(user.open_id)}` : ""}
                        </Text>
                    ) : null}
                    {errorText ? <Text style={{ color: c.danger, textAlign: "center" }}>{errorText}</Text> : null}
                    <Button title="返回豆包账号登录" onPress={() => router.replace("/doubao-login")} />
                </View>
            </Section>
        </ScrollView>
    );
}
