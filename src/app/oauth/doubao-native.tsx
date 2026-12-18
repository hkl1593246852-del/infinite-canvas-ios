import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";

import {
    dolaListAccounts,
    dolaListJobs,
    dolaStartDoubaoCookie,
    nextDolaAccountName,
} from "../../lib/dola-admin";
import {
    DOUBAO_NATIVE_CONTEXT_KEY,
    DOUBAO_NATIVE_PENDING_KEY,
    type DoubaoNativeContext,
    type DoubaoNativePending,
} from "../../lib/doubao-native-bridge";
import { gap, useColors } from "../../lib/theme";
import { Button, Section } from "../../lib/ui";

function one(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default function DoubaoNativeBridgeScreen() {
    const c = useColors();
    const params = useLocalSearchParams<{
        cookies?: string | string[];
        session?: string | string[];
    }>();
    const cookies = one(params.cookies);
    const [status, setStatus] = useState("正在接收豆包原生登录会话…");
    const [accountName, setAccountName] = useState("");
    const [errorText, setErrorText] = useState("");
    const [done, setDone] = useState(false);
    const started = useRef(false);

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        let alive = true;
        void (async () => {
            try {
                const rawPending = await AsyncStorage.getItem(DOUBAO_NATIVE_PENDING_KEY);
                let base = "";
                let token = "";
                let name = "";
                if (rawPending) {
                    const pending = JSON.parse(rawPending) as DoubaoNativePending;
                    base = pending.base;
                    token = pending.token;
                    name = pending.name;
                } else {
                    const rawContext = await AsyncStorage.getItem(DOUBAO_NATIVE_CONTEXT_KEY);
                    if (!rawContext) throw new Error("先从豆包账号页连接号池，再发起原生登录。");
                    const context = JSON.parse(rawContext) as DoubaoNativeContext;
                    base = context.base;
                    token = context.token;
                    name = nextDolaAccountName(await dolaListAccounts(base, token));
                }
                if (!cookies.trim()) throw new Error("没有收到豆包会话 Cookie。");
                if (alive) setStatus("正在把豆包原生会话写入号池…");
                await dolaStartDoubaoCookie(base, token, name, cookies);
                let lastStage = "";
                for (let i = 0; i < 90; i += 1) {
                    await new Promise((resolve) => setTimeout(resolve, 1200));
                    const jobs = await dolaListJobs(base, token);
                    const job = jobs[name];
                    if (job) {
                        const stage = job.stage || "";
                        if (stage && stage !== lastStage) {
                            lastStage = stage;
                            if (alive) setStatus(stage);
                        }
                        if (job.status === "success") {
                            await AsyncStorage.removeItem(DOUBAO_NATIVE_PENDING_KEY);
                            if (alive) {
                                setAccountName(name);
                                setDone(true);
                                setStatus("豆包原生登录成功，账号已加入号池。");
                            }
                            return;
                        }
                        if (job.status === "failed" || job.status === "cancelled") {
                            throw new Error(job.error || "豆包会话写入号池失败。");
                        }
                    }
                }
                throw new Error("等待号池写入超时，请到号码列表查看。");
            } catch (e) {
                if (!alive) return;
                setErrorText(e instanceof Error ? e.message : "豆包原生登录失败");
                setStatus("登录未完成");
            }
        })();
        return () => {
            alive = false;
        };
    }, [cookies]);

    return (
        <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 12, gap: gap.md }}>
            <Stack.Screen options={{ title: "豆包原生登录" }} />
            <Section title="豆包 App 原生登录">
                <View style={{ alignItems: "center", gap: gap.sm, paddingVertical: 12 }}>
                    {!done && !errorText ? <ActivityIndicator color={c.accent} /> : null}
                    <Text style={{ color: done ? c.success : c.text, fontSize: 15, fontWeight: "700", textAlign: "center" }}>
                        {status}
                    </Text>
                    {done ? (
                        <Text style={{ color: c.textDim, textAlign: "center" }}>
                            账号：{accountName}
                        </Text>
                    ) : null}
                    {errorText ? <Text style={{ color: c.danger, textAlign: "center" }}>{errorText}</Text> : null}
                    <Button title="返回豆包账号页" onPress={() => router.replace("/doubao-login")} />
                </View>
            </Section>
        </ScrollView>
    );
}
