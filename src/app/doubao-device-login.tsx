import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, Stack } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { WebView } from "react-native-webview";

import {
    hasDoubaoSession,
    readDoubaoDeviceCookies,
    type DoubaoDeviceCookie,
} from "../lib/doubao-cookies";
import { DOUBAO_DEVICE_PENDING_KEY, type DoubaoDevicePending } from "../lib/doubao-device";
import { dolaListJobs, dolaStartDoubaoCookie } from "../lib/dola-admin";
import { useColors } from "../lib/theme";
import { Button, Section } from "../lib/ui";

const LOGIN_JS = `(function () {
  try {
    var dialogs = Array.prototype.slice.call(document.querySelectorAll('[role="dialog"]'));
    dialogs.forEach(function (dialog) {
      var text = dialog.innerText || '';
      if (/立即下载|下载电脑版|下载应用|下载 App|下载App/.test(text)) {
        var buttons = Array.prototype.slice.call(dialog.querySelectorAll('button'));
        var close = buttons.find(function (b) {
          return /关闭|close|以后再说|暂不/i.test((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || ''));
        });
        if (close) close.click();
      }
    });
    function clickPhone() {
      var login = document.querySelector('[data-testid="to_login_button"]');
      if (login) login.click();
      var phone = document.querySelector('[data-testid="login_phone_verify_button"]');
      if (phone) phone.click();
    }
    setTimeout(clickPhone, 700);
    setTimeout(clickPhone, 1600);
    setTimeout(clickPhone, 2600);
  } catch (e) {}
})(); true;`;

type Phase = "browsing" | "capturing" | "done" | "failed";

export default function DoubaoDeviceLoginScreen() {
    const c = useColors();
    const webRef = useRef<WebView>(null);
    const captureLock = useRef(false);
    const alive = useRef(true);
    const [pending, setPending] = useState<DoubaoDevicePending | null>(null);
    const [ready, setReady] = useState(false);
    const [phase, setPhase] = useState<Phase>("browsing");
    const [status, setStatus] = useState("请在页面里用手机号登录豆包，登录成功后会自动写入号池。");
    const [error, setError] = useState("");

    useEffect(() => {
        alive.current = true;
        void (async () => {
            try {
                const raw = await AsyncStorage.getItem(DOUBAO_DEVICE_PENDING_KEY);
                if (!raw) throw new Error("缺少登录会话，请返回豆包登录页重新发起。");
                const parsed = JSON.parse(raw) as DoubaoDevicePending;
                if (alive.current) setPending(parsed);
            } catch (e) {
                if (alive.current) {
                    setError(e instanceof Error ? e.message : "读取登录会话失败");
                    setPhase("failed");
                }
            } finally {
                if (alive.current) setReady(true);
            }
        })();
        return () => {
            alive.current = false;
        };
    }, []);

    const importCookies = useCallback(
        async (cookies: DoubaoDeviceCookie[]) => {
            if (!pending) return;
            setPhase("capturing");
            setError("");
            setStatus("已检测到豆包登录态，正在写入号池…");
            try {
                await dolaStartDoubaoCookie(pending.base, pending.token, pending.name, JSON.stringify(cookies));
                for (let i = 0; i < 90; i += 1) {
                    await new Promise((resolve) => setTimeout(resolve, 2000));
                    if (!alive.current) return;
                    const jobs = await dolaListJobs(pending.base, pending.token);
                    const job = jobs[pending.name];
                    if (!job) continue;
                    if (job.status === "success") {
                        setPhase("done");
                        setStatus("登录成功，账号已加入号池。");
                        return;
                    }
                    if (job.status === "failed" || job.status === "cancelled") {
                        throw new Error(job.error || "写入号池失败");
                    }
                }
                throw new Error("写入号池超时，请返回登录页查看号池");
            } catch (e) {
                if (!alive.current) return;
                setPhase("failed");
                setError(e instanceof Error ? e.message : "写入号池失败");
            }
        },
        [pending],
    );

    useEffect(() => {
        if (!pending || phase !== "browsing") return;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const tick = async () => {
            if (!alive.current) return;
            try {
                const cookies = await readDoubaoDeviceCookies();
                if (!alive.current) return;
                if (hasDoubaoSession(cookies)) {
                    if (captureLock.current) return;
                    captureLock.current = true;
                    await importCookies(cookies);
                    return;
                }
            } catch (e) {
                if (!alive.current) return;
                setPhase("failed");
                setError(e instanceof Error ? e.message : "读取设备端登录态失败");
                return;
            }
            if (alive.current) timer = setTimeout(() => void tick(), 2500);
        };
        void tick();
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [importCookies, pending, phase]);

    const retry = () => {
        captureLock.current = false;
        setError("");
        setPhase("browsing");
        setStatus("请继续在页面里完成手机号登录，登录成功后会自动写入号池。");
    };

    return (
        <View style={{ flex: 1, backgroundColor: c.bg }}>
            <Stack.Screen options={{ title: "豆包手机号登录" }} />
            {!ready ? (
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                    <ActivityIndicator color={c.accent} />
                </View>
            ) : error && phase !== "done" ? (
                <View style={{ padding: 12 }}>
                    <Section title="豆包设备端登录">
                        <Text style={{ color: c.danger, marginBottom: 12 }}>{error}</Text>
                        <Button title="重新检测登录态" onPress={retry} />
                        <Button
                            title="返回豆包登录页"
                            variant="ghost"
                            onPress={() => router.replace("/doubao-login")}
                        />
                    </Section>
                </View>
            ) : pending ? (
                <>
                    <View
                        style={{
                            paddingHorizontal: 16,
                            paddingVertical: 10,
                            backgroundColor: c.surface,
                            borderBottomWidth: 1,
                            borderBottomColor: c.border,
                        }}
                    >
                        <Text style={{ color: phase === "done" ? c.success : c.text, fontSize: 13 }}>
                            {status}
                        </Text>
                    </View>
                    <WebView
                        ref={webRef}
                        source={{ uri: "https://www.doubao.com/chat/" }}
                        style={{ flex: 1, opacity: phase === "done" ? 0.2 : 1 }}
                        originWhitelist={["*"]}
                        onLoadEnd={() => webRef.current?.injectJavaScript(LOGIN_JS)}
                        onShouldStartLoadWithRequest={(request) =>
                            /^(https?:|about:|data:|blob:)/i.test(request.url)
                        }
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
                    {phase === "done" ? (
                        <View
                            style={{
                                position: "absolute",
                                left: 16,
                                right: 16,
                                bottom: 24,
                                padding: 16,
                                borderRadius: 16,
                                backgroundColor: c.surface,
                                borderWidth: 1,
                                borderColor: c.border,
                            }}
                        >
                            <Text style={{ color: c.text, fontWeight: "700", marginBottom: 6 }}>
                                豆包账号已登录
                            </Text>
                            <Text style={{ color: c.textDim, marginBottom: 12 }}>
                                号池已收到 {pending.name}，可以关闭本页继续使用。
                            </Text>
                            <Button title="返回豆包登录页" onPress={() => router.replace("/doubao-login")} />
                        </View>
                    ) : null}
                </>
            ) : (
                <View style={{ padding: 12 }}>
                    <Text style={{ color: c.textDim }}>正在准备登录页…</Text>
                </View>
            )}
        </View>
    );
}
