import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";

import { dolaListJobs, dolaStartDoubaoDouyinCode } from "../../lib/dola-admin";
import { DOUYIN_PENDING_KEY, type DouyinOAuthPending } from "../../lib/douyin-oauth";
import { font, gap, useColors } from "../../lib/theme";
import { Button, Section } from "../../lib/ui";

function one(value: string | string[] | undefined) {
    return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default function DouyinOAuthScreen() {
    const c = useColors();
    const params = useLocalSearchParams<{
        code?: string | string[];
        state?: string | string[];
        error?: string | string[];
        error_code?: string | string[];
        error_description?: string | string[];
        error_msg?: string | string[];
    }>();
    const code = one(params.code);
    const state = one(params.state);
    const error = one(params.error) || one(params.error_code);
    const errorDesc = one(params.error_description) || one(params.error_msg);
    const [status, setStatus] = useState("正在处理抖音授权…");
    const [errorText, setErrorText] = useState("");
    const [done, setDone] = useState(false);
    const startedRef = useRef(false);

    useEffect(() => {
        if (startedRef.current) return;
        startedRef.current = true;
        let alive = true;
        void (async () => {
            try {
                const raw = await AsyncStorage.getItem(DOUYIN_PENDING_KEY);
                if (!raw) throw new Error("缺少登录会话，请回到豆包登录页重新发起抖音登录。");
                const pending = JSON.parse(raw) as DouyinOAuthPending;
                if (error) throw new Error(errorDesc || `抖音拒绝了本次授权（${error}）`);
                if (!code) throw new Error("未收到抖音授权码，请返回重试。");
                if (!state || state !== pending.state) {
                    throw new Error("授权状态校验失败，请回到豆包登录页重新发起。");
                }
                setStatus("正在用抖音授权码登录豆包…");
                await dolaStartDoubaoDouyinCode(pending.base, pending.token, pending.name, code);
                let lastStage = "";
                for (let i = 0; i < 60; i += 1) {
                    const jobs = await dolaListJobs(pending.base, pending.token);
                    const job = jobs[pending.name];
                    if (job) {
                        const nextStage = job.stage || "";
                        if (nextStage && nextStage !== lastStage) {
                            lastStage = nextStage;
                            if (alive) setStatus(nextStage);
                        }
                        if (job.status === "success") {
                            await AsyncStorage.removeItem(DOUYIN_PENDING_KEY);
                            if (alive) {
                                setStatus("登录成功，账号已加入号池。");
                                setDone(true);
                            }
                            return;
                        }
                        if (job.status === "failed" || job.status === "cancelled") {
                            throw new Error(job.error || "豆包登录失败，请重试。");
                        }
                    }
                    await new Promise((resolve) => setTimeout(resolve, 1200));
                }
                throw new Error("等待登录结果超时，请回到豆包登录页查看账号列表。");
            } catch (e) {
                if (!alive) return;
                setErrorText(e instanceof Error ? e.message : "抖音登录失败");
                setStatus("授权未完成");
            }
        })();
        return () => {
            alive = false;
        };
    }, [code, error, errorDesc, state]);

    return (
        <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: gap.md, gap: gap.md }}>
            <Stack.Screen options={{ title: "抖音授权登录" }} />
            <Section title="抖音一键登录">
                <View style={{ gap: gap.sm, alignItems: "center", paddingVertical: gap.lg }}>
                    {!done && !errorText ? <ActivityIndicator color={c.accent} /> : null}
                    <Text style={{ color: done ? c.accent : c.text, fontSize: font.md, fontWeight: "600" }}>{status}</Text>
                    {errorText ? (
                        <Text style={{ color: c.danger, fontSize: font.sm, textAlign: "center" }}>{errorText}</Text>
                    ) : null}
                </View>
                <Button
                    title={done ? "返回豆包登录页" : "返回重试"}
                    variant={done ? "primary" : "ghost"}
                    onPress={() => router.replace("/doubao-login")}
                />
            </Section>
        </ScrollView>
    );
}
