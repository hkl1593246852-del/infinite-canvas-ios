import AsyncStorage from "@react-native-async-storage/async-storage";
import { openURL } from "expo-linking";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import {
    deriveDolaBase,
    dolaAdminLogin,
    dolaAnswerLogin,
    dolaCancelLogin,
    dolaDoubaoOpenStart,
    dolaDoubaoOpenStatus,
    dolaListAccounts,
    dolaListJobs,
    dolaPreferAccount,
    dolaRefreshQr,
    dolaSetAccountScheduling,
    dolaStartDoubaoCookie,
    dolaStartDoubaoApple,
    dolaStartDoubaoDouyin,
    dolaStartDoubaoFeishu,
    dolaStartDoubaoQr,
    DolaAdminError,
    nextDolaAccountName,
    type DolaAccount,
    type DolaJob,
    type DoubaoOpenStatus,
} from "../lib/dola-admin";
import { useHaptics } from "../lib/haptics";
import { DOUBAO_DEVICE_PENDING_KEY, type DoubaoDevicePending } from "../lib/doubao-device";
import { sendNativePhoneCode, verifyNativePhoneCode } from "../lib/doubao-native-phone";
import { DOUBAO_OPEN_PENDING_KEY, type DoubaoOpenPending } from "../lib/doubao-open-oauth";
import {
    createDouyinOAuthState,
    DOUYIN_PENDING_KEY,
    type DouyinOAuthPending,
} from "../lib/douyin-oauth";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Section } from "../lib/ui";

const LOGIN_METHODS = [
    { key: "qr", label: "扫码登录" },
    { key: "douyin", label: "抖音登录" },
    { key: "feishu", label: "飞书登录" },
    { key: "apple", label: "Apple 登录" },
    { key: "phone", label: "手机号登录" },
    { key: "cookie", label: "Cookie 导入" },
] as const;
type LoginMethod = (typeof LOGIN_METHODS)[number]["key"];

const STATUS_LABEL: Record<string, string> = {
    healthy: "正常",
    unsigned: "待验证",
    cooldown: "冷却中",
    expired: "登录态过期",
    standby: "已停用",
};

export default function DoubaoLoginScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const channels = useAppStore((s) => s.videoChannels);
    const savedBase = useAppStore((s) => s.dolaPanelBase);
    const savedUser = useAppStore((s) => s.dolaPanelUser);
    const savedPass = useAppStore((s) => s.dolaPanelPass);
    const setDolaPanel = useAppStore((s) => s.setDolaPanel);

    const derived = useMemo(() => deriveDolaBase(serverUrl, channels ?? []), [channels, serverUrl]);

    const [base, setBase] = useState(savedBase || derived);
    const [baseEdited, setBaseEdited] = useState(Boolean(savedBase.trim()));
    const [user, setUser] = useState(savedUser || "admin");
    const [pass, setPass] = useState(savedPass || "");
    const [showSettings, setShowSettings] = useState(false);

    const [token, setToken] = useState("");
    const [connected, setConnected] = useState(false);
    const [accounts, setAccounts] = useState<DolaAccount[]>([]);
    const [job, setJob] = useState<DolaJob | null>(null);
    const [jobName, setJobName] = useState("");
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [method, setMethod] = useState<LoginMethod>("qr");
    const [appleEmail, setAppleEmail] = useState("");
    const [applePassword, setApplePassword] = useState("");
    const [phone, setPhone] = useState("");
    const [phoneCode, setPhoneCode] = useState("");
    const [phoneName, setPhoneName] = useState("");
    const [phoneCsrf, setPhoneCsrf] = useState("");
    const [phoneSent, setPhoneSent] = useState(false);
    const [phoneBusy, setPhoneBusy] = useState<string | null>(null);
    const [phoneMessage, setPhoneMessage] = useState("");
    const [phoneError, setPhoneError] = useState("");
    const [openAuth, setOpenAuth] = useState<DoubaoOpenStatus | null>(null);
    const [openBusy, setOpenBusy] = useState<string | null>(null);
    const [openMessage, setOpenMessage] = useState("");
    const [openError, setOpenError] = useState("");
    const [codeInput, setCodeInput] = useState("");
    const [cookieText, setCookieText] = useState("");

    /** 画布服务器地址异步就绪 / 切换网络后，自动跟随派生地址（手动改过就不再覆盖） */
    useEffect(() => {
        if (baseEdited || !derived) return;
        const timer = setTimeout(() => {
            setBase(derived);
        }, 0);
        return () => clearTimeout(timer);
    }, [baseEdited, derived]);

    const targetBase = useCallback(() => (base.trim() || derived).trim().replace(/\/+$/, ""), [base, derived]);

    const resumeOrStart = useCallback(async (target: string, adminToken: string, list: DolaAccount[]) => {
        const jobs = await dolaListJobs(target, adminToken);
        const running = Object.entries(jobs).find(
            ([, row]) => row.kind === "add" && row.site === "doubao" && row.status === "running",
        );
        if (running) {
            setJobName(running[0]);
            setJob(running[1]);
            return;
        }
        if (!list.some((row) => (row.site ?? "doubao") === "doubao")) {
            const name = nextDolaAccountName(list);
            await dolaStartDoubaoQr(target, adminToken, name);
            setJobName(name);
            setJob({ kind: "add", site: "doubao", method: "qr", status: "running", phase: "pending", stage: "正在获取二维码" });
        }
    }, []);

    const connect = useCallback(
        async (baseValue: string, userValue: string, passValue: string) => {
            const target = baseValue.trim().replace(/\/+$/, "");
            if (!target) {
                setError("没有可用的面板地址：先填画布服务器地址，或展开「连接设置」手动填");
                return;
            }
            setBusy("connect");
            setError("");
            setMessage("");
            setJob(null);
            setJobName("");
            try {
                let adminToken = "";
                let list: DolaAccount[] = [];
                try {
                    list = await dolaListAccounts(target, "");
                } catch (e) {
                    if (e instanceof DolaAdminError && e.status === 401) {
                        if (!passValue.trim()) {
                            setShowSettings(true);
                            setError("这个面板地址需要管理员密码，填好密码再点「连接面板」");
                            return;
                        }
                        const login = await dolaAdminLogin(target, userValue.trim() || "admin", passValue);
                        adminToken = login.token;
                        list = await dolaListAccounts(target, adminToken);
                    } else {
                        throw e;
                    }
                }
                setToken(adminToken);
                setConnected(true);
                setAccounts(list);
                setDolaPanel({ base: baseEdited ? baseValue.trim() : "", user: userValue, pass: passValue });
                await resumeOrStart(target, adminToken, list);
            } catch (e) {
                setConnected(false);
                setError(e instanceof Error ? e.message : "连接面板失败");
            } finally {
                setBusy(null);
            }
        },
        [baseEdited, resumeOrStart, setDolaPanel],
    );

    const connectRef = useRef(connect);
    useEffect(() => {
        connectRef.current = connect;
    });
    const autoRef = useRef(false);
    useEffect(() => {
        if (autoRef.current || !base.trim()) return;
        autoRef.current = true;
        const timer = setTimeout(() => {
            void connectRef.current(base, user, pass);
        }, 60);
        return () => clearTimeout(timer);
    }, [base, pass, user]);

    /** 二维码任务轮询：成功后刷新号池账号并停表 */
    useEffect(() => {
        if (!connected || !jobName) return;
        const target = targetBase();
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const tick = async () => {
            if (!alive) return;
            try {
                const jobs = await dolaListJobs(target, token);
                const next = jobs[jobName];
                if (!alive) return;
                if (!next) {
                    setJobName("");
                    setJob(null);
                    return;
                }
                setJob(next);
                if (next.status === "success") {
                    setJobName("");
                    setJob(null);
                    setMessage(`账号 ${jobName} 登录成功，已加入号池`);
                    h.success();
                    const list = await dolaListAccounts(target, token);
                    if (alive) setAccounts(list);
                    return;
                }
                if (next.status === "failed" || next.status === "cancelled") {
                    setJobName("");
                    if (next.status === "failed") {
                        setMessage("");
                        setError(next.error || "登录超时，重新试一次");
                    } else setMessage("已取消本次登录");
                    return;
                }
            } catch (e) {
                if (alive) setError(e instanceof Error ? e.message : "查询登录进度失败");
            }
            if (alive) timer = setTimeout(() => void tick(), 2500);
        };
        void tick();
        return () => {
            alive = false;
            if (timer) clearTimeout(timer);
        };
    }, [connected, h, jobName, targetBase, token]);

    /** 切换优先账号：号池派单时优先用这一只 */
    const togglePrefer = useCallback(
        async (row: DolaAccount) => {
            setBusy(`prefer:${row.name}`);
            setError("");
            try {
                await dolaPreferAccount(targetBase(), token, row.name, !row.preferred);
                const list = await dolaListAccounts(targetBase(), token);
                setAccounts(list);
                setMessage(row.preferred ? `${row.name} 已取消优先` : `${row.name} 已设为优先账号`);
            } catch (e) {
                setError(e instanceof Error ? e.message : "切换优先账号失败");
            } finally {
                setBusy(null);
            }
        },
        [targetBase, token],
    );

    /** 启用/停用账号：停用后号池不派单 */
    const toggleScheduling = useCallback(
        async (row: DolaAccount) => {
            const next = row.scheduling === false;
            setBusy(`schedule:${row.name}`);
            setError("");
            try {
                await dolaSetAccountScheduling(targetBase(), token, row.name, next);
                const list = await dolaListAccounts(targetBase(), token);
                setAccounts(list);
                setMessage(next ? `${row.name} 已启用` : `${row.name} 已停用`);
            } catch (e) {
                setError(e instanceof Error ? e.message : "切换账号启用状态失败");
            } finally {
                setBusy(null);
            }
        },
        [targetBase, token],
    );

    const startDouyin = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        setBusy("douyin");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            await dolaStartDoubaoDouyin(target, token, name);
            setJobName(name);
            setJob({ kind: "add", site: "doubao", method: "douyin", status: "running", phase: "pending", stage: "正在打开抖音一键登录" });
        } catch (e) {
            setError(e instanceof Error ? e.message : "发起抖音登录失败");
        } finally {
            setBusy(null);
        }
    }, [connected, targetBase, token]);

    const startDouyinWebAuth = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        setBusy("douyin-web");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            const state = createDouyinOAuthState();
            const pending: DouyinOAuthPending = {
                name,
                state,
                base: target,
                token,
                createdAt: Date.now(),
            };
            await AsyncStorage.setItem(DOUYIN_PENDING_KEY, JSON.stringify(pending));
            router.push("/douyin-auth");
        } catch (e) {
            setError(e instanceof Error ? e.message : "发起抖音登录失败");
        } finally {
            setBusy(null);
        }
    }, [connected, targetBase, token]);

    const startDoubaoDeviceLogin = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        setBusy("doubao-device");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            const pending: DoubaoDevicePending = {
                name,
                base: target,
                token,
                createdAt: Date.now(),
            };
            await AsyncStorage.setItem(DOUBAO_DEVICE_PENDING_KEY, JSON.stringify(pending));
            router.push("/doubao-device-login");
        } catch (e) {
            setError(e instanceof Error ? e.message : "发起豆包手机号登录失败");
        } finally {
            setBusy(null);
        }
    }, [connected, targetBase, token]);

    const startFeishu = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        setBusy("feishu");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            await dolaStartDoubaoFeishu(target, token, name);
            setJobName(name);
            setJob({ kind: "add", site: "doubao", method: "feishu", status: "running", phase: "pending", stage: "正在打开飞书一键登录" });
        } catch (e) {
            setError(e instanceof Error ? e.message : "发起飞书登录失败");
        } finally {
            setBusy(null);
        }
    }, [connected, targetBase, token]);

    const startApple = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        const email = appleEmail.trim();
        if (!email || !applePassword) {
            setError("先填 Apple 账号和密码");
            return;
        }
        setBusy("apple");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            await dolaStartDoubaoApple(target, token, name, email, applePassword);
            setApplePassword("");
            setJobName(name);
            setJob({ kind: "add", site: "doubao", method: "apple", status: "running", phase: "pending", stage: "正在打开 Apple 一键登录" });
        } catch (e) {
            setError(e instanceof Error ? e.message : "发起 Apple 登录失败");
        } finally {
            setBusy(null);
        }
    }, [appleEmail, applePassword, connected, targetBase, token]);

    const sendNativePhone = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        const value = phone.trim();
        if (!/^1\d{10}$/.test(value)) {
            setPhoneError("请填写 11 位手机号");
            return;
        }
        setPhoneBusy("send");
        setPhoneError("");
        setPhoneMessage("");
        setPhoneSent(false);
        setPhoneCode("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            const result = await sendNativePhoneCode(value);
            if (!result.ok) throw new Error(result.error || "豆包原生短信验证码发送失败");
            setPhoneName(name);
            setPhoneCsrf(result.csrf || "");
            setPhoneSent(true);
            setPhoneMessage("验证码已发送，请在上方填写 6 位短信验证码");
        } catch (e) {
            setPhoneError(e instanceof Error ? e.message : "豆包原生短信发送失败");
        } finally {
            setPhoneBusy(null);
        }
    }, [connected, phone, targetBase, token]);

    const verifyNativePhone = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target || !phoneName) return;
        if (!/^\d{6}$/.test(phoneCode.trim())) {
            setPhoneError("短信验证码应为 6 位数字");
            return;
        }
        setPhoneBusy("verify");
        setPhoneError("");
        setPhoneMessage("正在校验短信验证码");
        try {
            const result = await verifyNativePhoneCode(phone.trim(), phoneCode.trim(), phoneCsrf);
            if (!result.ok || !result.cookies?.length) {
                throw new Error(result.error || "豆包原生登录未返回会话 Cookie");
            }
            setPhoneBusy("import");
            setPhoneMessage("验证码通过，正在将豆包登录态写入号池");
            await dolaStartDoubaoCookie(target, token, phoneName, JSON.stringify(result.cookies));
            for (let i = 0; i < 45; i += 1) {
                await new Promise((resolve) => setTimeout(resolve, 1600));
                const jobs = await dolaListJobs(target, token);
                const current = jobs[phoneName];
                if (current?.status === "success") {
                    const list = await dolaListAccounts(target, token);
                    setAccounts(list);
                    setPhoneSent(false);
                    setPhoneCode("");
                    setPhoneMessage(`登录成功，已加入号池：${phoneName}`);
                    return;
                }
                if (current?.status === "failed" || current?.status === "cancelled") {
                    throw new Error(current.error || "豆包登录态写入号池失败");
                }
            }
            throw new Error("登录态写入号池超时，请稍后查看号池列表");
        } catch (e) {
            setPhoneError(e instanceof Error ? e.message : "豆包原生登录失败");
        } finally {
            setPhoneBusy(null);
        }
    }, [connected, phone, phoneCode, phoneCsrf, phoneName, targetBase, token]);

    const startCookie = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        const value = cookieText.trim();
        if (!value) {
            setError("先粘贴豆包 Cookie JSON");
            return;
        }
        setBusy("cookie");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            await dolaStartDoubaoCookie(target, token, name, value);
            setJobName(name);
            setJob({ kind: "add", site: "doubao", method: "cookie", status: "running", phase: "pending", stage: "正在导入 Cookie" });
            setCookieText("");
        } catch (e) {
            setError(e instanceof Error ? e.message : "导入 Cookie 失败");
        } finally {
            setBusy(null);
        }
    }, [connected, cookieText, targetBase, token]);

    const submitCode = useCallback(async () => {
        if (!jobName || job?.challenge?.kind !== "code") return;
        const value = codeInput.trim();
        if (!/^\d{6}$/.test(value)) {
            setError("请输入 6 位短信验证码");
            return;
        }
        setBusy("answer");
        setError("");
        try {
            await dolaAnswerLogin(targetBase(), token, jobName, job.challenge.id, value);
            setCodeInput("");
            setMessage("验证码已提交，等待登录结果");
        } catch (e) {
            setError(e instanceof Error ? e.message : "提交验证码失败");
        } finally {
            setBusy(null);
        }
    }, [codeInput, job, jobName, targetBase, token]);

    const startQr = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        setBusy("start");
        setError("");
        setMessage("");
        try {
            const list = await dolaListAccounts(target, token);
            setAccounts(list);
            const name = nextDolaAccountName(list);
            await dolaStartDoubaoQr(target, token, name);
            setJobName(name);
            setJob({ kind: "add", site: "doubao", method: "qr", status: "running", phase: "pending", stage: "正在获取二维码" });
        } catch (e) {
            setError(e instanceof Error ? e.message : "发起扫码登录失败");
        } finally {
            setBusy(null);
        }
    }, [connected, targetBase, token]);

    const refreshQr = useCallback(async () => {
        if (!jobName) return;
        setBusy("refresh");
        setError("");
        try {
            await dolaRefreshQr(targetBase(), token, jobName);
        } catch (e) {
            setError(e instanceof Error ? e.message : "刷新二维码失败");
        } finally {
            setBusy(null);
        }
    }, [jobName, targetBase, token]);

    const cancelQr = useCallback(async () => {
        if (!jobName) return;
        setBusy("cancel");
        try {
            await dolaCancelLogin(targetBase(), token, jobName);
        } catch (e) {
            setError(e instanceof Error ? e.message : "取消登录失败");
        } finally {
            setBusy(null);
            setJob(null);
            setJobName("");
        }
    }, [jobName, targetBase, token]);

    const refreshOpenAuth = useCallback(async () => {
        if (!connected) {
            setOpenAuth(null);
            return;
        }
        try {
            const status = await dolaDoubaoOpenStatus(targetBase(), token);
            setOpenAuth(status);
        } catch (e) {
            setOpenError(e instanceof Error ? e.message : "读取豆包 App 授权状态失败");
        }
    }, [connected, targetBase, token]);

    useFocusEffect(
        useCallback(() => {
            void refreshOpenAuth();
        }, [refreshOpenAuth]),
    );

    const startOpenAppAuth = useCallback(async () => {
        const target = targetBase();
        if (!connected || !target) return;
        setOpenBusy("start");
        setOpenError("");
        setOpenMessage("");
        try {
            const result = await dolaDoubaoOpenStart(target, token);
            if (!result.ok || !result.applink || !result.state) {
                setOpenAuth({ ok: false, missing: result.missing });
                throw new Error(result.message || "豆包 App 原生授权启动失败");
            }
            const pending: DoubaoOpenPending = {
                base: target,
                token,
                state: result.state,
                redirectUri: result.redirect_uri,
                createdAt: Date.now(),
            };
            await AsyncStorage.setItem(DOUBAO_OPEN_PENDING_KEY, JSON.stringify(pending));
            await openURL(result.applink);
            setOpenMessage("已拉起豆包客户端：在豆包原生登录界面完成抖音/手机号/Apple 登录，并在授权页确认后自动返回。");
        } catch (e) {
            setOpenError(e instanceof Error ? e.message : "拉起豆包 App 失败，请确认已安装豆包客户端");
        } finally {
            setOpenBusy(null);
        }
    }, [connected, targetBase, token]);

    return (
        <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Section
                title="豆包账号 · 登录"
                right={
                    <Pressable onPress={() => setShowSettings((v) => !v)} hitSlop={8}>
                        <Text style={styles.link}>{showSettings ? "收起" : "连接设置"}</Text>
                    </Pressable>
                }
            >
                <Text style={styles.hint}>
                    支持豆包/飞书扫码、抖音一键登录、飞书一键登录、Apple 登录、手机号验证码、Cookie 导入，登录成功即进入号池。
                </Text>
                {showSettings ? (
                    <View style={{ gap: gap.sm }}>
                        <Text style={styles.label}>面板地址</Text>
                        <TextInput
                            style={styles.input}
                            value={base}
                            onChangeText={(value) => {
                                setBaseEdited(true);
                                setBase(value);
                            }}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="url"
                            placeholder={derived || "https://画布服务器/api/dola"}
                            placeholderTextColor={c.textFaint}
                        />
                        <Text style={styles.label}>管理员账号</Text>
                        <TextInput
                            style={styles.input}
                            value={user}
                            onChangeText={setUser}
                            autoCapitalize="none"
                            autoCorrect={false}
                            placeholder="admin"
                            placeholderTextColor={c.textFaint}
                        />
                        <Text style={styles.label}>管理员密码（走画布服务器时留空即可）</Text>
                        <TextInput
                            style={styles.input}
                            value={pass}
                            onChangeText={setPass}
                            autoCapitalize="none"
                            autoCorrect={false}
                            secureTextEntry
                            placeholder="管理员密码"
                            placeholderTextColor={c.textFaint}
                        />
                        <Button
                            title="连接面板"
                            variant="ghost"
                            busy={busy === "connect"}
                            onPress={() => {
                                autoRef.current = true;
                                void connect(base, user, pass);
                            }}
                        />
                    </View>
                ) : null}
                <View style={styles.methodRow}>
                    {LOGIN_METHODS.map((item) => (
                        <Pressable
                            key={item.key}
                            onPress={() => {
                                h.tap();
                                setMethod(item.key);
                            }}
                            style={[
                                styles.methodChip,
                                method === item.key && { borderColor: c.accent, backgroundColor: c.accentSoft },
                            ]}
                        >
                            <Text style={[styles.methodText, method === item.key && { color: c.accent }]}>{item.label}</Text>
                        </Pressable>
                    ))}
                </View>
                {method === "qr" ? (
                    <Button
                        title={accounts.length ? "扫码登录新账号" : "生成豆包登录二维码"}
                        busy={busy === "start"}
                        disabled={!connected || Boolean(jobName)}
                        onPress={() => void startQr()}
                    />
                ) : null}
                {method === "douyin" ? (
                    <View style={{ gap: gap.sm }}>
                        <Text style={styles.hint}>
                            「抖音一键登录」在 App 内打开抖音官方 OAuth 授权页，授权完成自动回到 App 并加入号池；扫码授权作为备用。
                        </Text>
                        <Button
                            title="抖音一键登录"
                            busy={busy === "douyin-web"}
                            disabled={!connected || Boolean(jobName)}
                            onPress={() => void startDouyinWebAuth()}
                        />
                        <Button
                            title="扫码授权（备用）"
                            variant="ghost"
                            busy={busy === "douyin"}
                            disabled={!connected || Boolean(jobName)}
                            onPress={() => void startDouyin()}
                        />
                    </View>
                ) : null}
                {method === "feishu" ? (
                    <View style={{ gap: gap.sm }}>
                        <Text style={styles.hint}>走豆包官网的「飞书一键登录」：打开 accounts.feishu.cn 授权页，用豆包/飞书 App 扫码。</Text>
                        <Button
                            title="飞书扫码登录"
                            busy={busy === "feishu"}
                            disabled={!connected || Boolean(jobName)}
                            onPress={() => void startFeishu()}
                        />
                    </View>
                ) : null}
                {method === "apple" ? (
                    <View style={{ gap: gap.sm }}>
                        <Text style={styles.hint}>
                            走豆包官网的「通过 Apple 登录」：服务端加载 Apple 官方登录组件，双重验证码推送到受信任设备后在下方填写。
                        </Text>
                        <TextInput
                            style={styles.input}
                            value={appleEmail}
                            onChangeText={setAppleEmail}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="email-address"
                            placeholder="Apple 账号（Apple ID 邮箱）"
                            placeholderTextColor={c.textFaint}
                        />
                        <TextInput
                            style={styles.input}
                            value={applePassword}
                            onChangeText={setApplePassword}
                            autoCapitalize="none"
                            autoCorrect={false}
                            secureTextEntry
                            placeholder="Apple 密码"
                            placeholderTextColor={c.textFaint}
                        />
                        <Button
                            title="Apple 登录"
                            busy={busy === "apple"}
                            disabled={!connected || Boolean(jobName) || !appleEmail.trim() || !applePassword}
                            onPress={() => void startApple()}
                        />
                    </View>
                ) : null}
                {method === "phone" ? (
                    <View style={{ gap: gap.sm }}>
                        <Text style={styles.hint}>
                            通过豆包 App 原生短信接口（aid 482431）在本机直连发送验证码，验证码在下方输入；登录成功后把设备端会话写入号池。
                        </Text>
                        <TextInput
                            style={styles.input}
                            value={phone}
                            onChangeText={setPhone}
                            keyboardType="phone-pad"
                            maxLength={11}
                            editable={phoneBusy === null && !phoneSent}
                            placeholder="请输入 11 位手机号"
                            placeholderTextColor={c.textFaint}
                        />
                        {!phoneSent ? (
                            <Button
                                title="发送豆包原生短信验证码"
                                busy={phoneBusy === "send"}
                                disabled={!connected || phoneBusy !== null || phone.length !== 11}
                                onPress={() => void sendNativePhone()}
                            />
                        ) : (
                            <>
                                <TextInput
                                    style={styles.input}
                                    value={phoneCode}
                                    onChangeText={setPhoneCode}
                                    keyboardType="number-pad"
                                    maxLength={6}
                                    editable={phoneBusy === null}
                                    placeholder="请输入 6 位短信验证码"
                                    placeholderTextColor={c.textFaint}
                                />
                                <Button
                                    title="验证并加入号池"
                                    busy={phoneBusy === "verify" || phoneBusy === "import"}
                                    disabled={!connected || phoneBusy !== null || phoneCode.length !== 6}
                                    onPress={() => void verifyNativePhone()}
                                />
                                <Button
                                    title="重新发送验证码"
                                    variant="ghost"
                                    busy={phoneBusy === "send"}
                                    disabled={!connected || phoneBusy !== null}
                                    onPress={() => void sendNativePhone()}
                                />
                            </>
                        )}
                        {phoneMessage ? <Text style={styles.ok}>{phoneMessage}</Text> : null}
                        {phoneError ? <Text style={styles.error}>{phoneError}</Text> : null}
                    </View>
                ) : null}
                {method === "cookie" ? (
                    <View style={{ gap: gap.sm }}>
                        <Text style={styles.hint}>
                            粘贴已登录豆包网页版的 Cookie JSON（浏览器导出）。dola-pool 会导入并在线验证登录态。
                        </Text>
                        <TextInput
                            style={[styles.input, styles.cookieInput]}
                            value={cookieText}
                            onChangeText={setCookieText}
                            multiline
                            autoCapitalize="none"
                            autoCorrect={false}
                            placeholder='[{"name":"sessionid","value":"...","domain":".doubao.com"}]'
                            placeholderTextColor={c.textFaint}
                        />
                        <Button
                            title="导入 Cookie 并登录"
                            busy={busy === "cookie"}
                            disabled={!connected || Boolean(jobName) || !cookieText.trim()}
                            onPress={() => void startCookie()}
                        />
                    </View>
                ) : null}
                {error ? <Text style={styles.error}>{error}</Text> : null}
                {message ? <Text style={styles.ok}>{message}</Text> : null}
            </Section>

            <Section title="豆包 App 原生授权">
                <Text style={styles.hint}>
                    通过豆包官方 Applink 拉起手机上的豆包客户端：抖音一键登录、手机号登录、Apple 登录由豆包客户端原生界面处理，在客户端内确认授权后自动返回本页。该授权走开放平台 OAuth，与下面号池账号的网页 session 分开管理。
                </Text>
                {openAuth?.logged_in ? (
                    <Text style={styles.ok}>
                        已授权：{String(openAuth.user?.name || openAuth.user?.en_name || openAuth.user?.open_id || "豆包用户")}
                    </Text>
                ) : null}
                {openAuth?.missing?.length ? (
                    <Text style={styles.error}>服务端缺少开放平台配置：{openAuth.missing.join("、")}</Text>
                ) : null}
                <Button
                    title={openAuth?.logged_in ? "重新拉起豆包 App 授权" : "豆包 App 原生登录"}
                    busy={openBusy === "start"}
                    disabled={!connected || openBusy !== null || Boolean(openAuth?.missing?.length)}
                    onPress={() => void startOpenAppAuth()}
                />
                {openMessage ? <Text style={styles.ok}>{openMessage}</Text> : null}
                {openError ? <Text style={styles.error}>{openError}</Text> : null}
            </Section>

            {jobName ? (
                <Section
                    title={
                        job?.method === "phone"
                            ? `手机号登录 · ${jobName}`
                            : job?.method === "cookie"
                              ? `Cookie 导入 · ${jobName}`
                              : job?.method === "douyin"
                                ? `抖音扫码授权 · ${jobName}`
                                : job?.method === "douyin_code"
                                  ? `抖音授权登录 · ${jobName}`
                                  : job?.method === "feishu"
                                  ? `飞书扫码授权 · ${jobName}`
                                  : job?.method === "apple"
                                    ? `Apple 登录 · ${jobName}`
                                    : `扫码登录 · ${jobName}`
                    }
                >
                    {job?.method === "qr" || job?.method === "douyin" || job?.method === "feishu" || !job?.method ? (
                        <View style={styles.qrBox}>
                            {job?.qr_image ? (
                                <Image source={{ uri: job.qr_image }} style={styles.qr} resizeMode="contain" />
                            ) : (
                                <View style={styles.qrPlaceholder}>
                                    <ActivityIndicator color={c.accent} />
                                    <Text style={styles.hint}>正在获取二维码</Text>
                                </View>
                            )}
                        </View>
                    ) : null}
                    <Text style={styles.stage}>{job?.stage || "正在处理登录"}</Text>
                    {job?.challenge?.kind === "code" ? (
                        <View style={{ gap: gap.sm }}>
                            <Text style={styles.hint}>短信验证码已发送，填 6 位验证码完成登录。</Text>
                            <TextInput
                                style={styles.input}
                                value={codeInput}
                                onChangeText={setCodeInput}
                                keyboardType="number-pad"
                                maxLength={6}
                                placeholder="请输入 6 位短信验证码"
                                placeholderTextColor={c.textFaint}
                            />
                            <Button title="提交验证码" busy={busy === "answer"} onPress={() => void submitCode()} />
                        </View>
                    ) : null}
                    <View style={styles.row}>
                        {job?.method === "qr" || job?.method === "douyin" || job?.method === "feishu" ? (
                            <View style={{ flex: 1 }}>
                                <Button
                                    title="刷新二维码"
                                    variant="ghost"
                                    busy={busy === "refresh"}
                                    disabled={!job?.qr_image}
                                    onPress={() => void refreshQr()}
                                />
                            </View>
                        ) : null}
                        <View style={{ flex: 1 }}>
                            <Button title="取消" variant="ghost" busy={busy === "cancel"} onPress={() => void cancelQr()} />
                        </View>
                    </View>
                </Section>
            ) : null}

            <Section title={`号池账号 · ${accounts.length}`}>
                {accounts.length === 0 ? (
                    <Text style={styles.hint}>号池目前是空的。在上面选择登录方式并完成登录。</Text>
                ) : (
                    accounts.map((row) => (
                        <View key={row.name} style={styles.accountCard}>
                            <View style={styles.accountRow}>
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text style={styles.accountName}>
                                        {row.name} · {row.site === "dola" ? "Dola" : "豆包"}
                                    </Text>
                                    <Text style={styles.accountMeta} numberOfLines={1}>
                                        {row.email || "已保存登录态"}
                                        {typeof row.remaining === "number" && typeof row.limit === "number"
                                            ? ` · 今日 ${row.used_today ?? 0}/${row.limit}`
                                            : ""}
                                    </Text>
                                </View>
                                <Text style={[styles.badge, row.login_ok === false ? { color: c.danger } : null]}>
                                    {row.login_ok === false ? "登录态过期" : STATUS_LABEL[row.status ?? ""] || row.status || "正常"}
                                </Text>
                            </View>
                            <View style={styles.accountActions}>
                                {row.preferred ? <Text style={styles.preferTag}>当前优先</Text> : null}
                                <Pressable
                                    style={styles.miniBtn}
                                    disabled={busy !== null}
                                    onPress={() => void togglePrefer(row)}
                                >
                                    <Text style={styles.miniBtnText}>
                                        {busy === `prefer:${row.name}` ? "处理中…" : row.preferred ? "取消优先" : "设为优先"}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    style={styles.miniBtn}
                                    disabled={busy !== null}
                                    onPress={() => void toggleScheduling(row)}
                                >
                                    <Text style={styles.miniBtnText}>
                                        {busy === `schedule:${row.name}` ? "处理中…" : row.scheduling === false ? "启用" : "停用"}
                                    </Text>
                                </Pressable>
                            </View>
                        </View>
                    ))
                )}
                {!connected ? (
                    <Button
                        title="连接面板"
                        busy={busy === "connect"}
                        onPress={() => {
                            autoRef.current = true;
                            void connect(base, user, pass);
                        }}
                    />
                ) : null}
            </Section>
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    content: { padding: gap.lg, paddingBottom: 48, gap: gap.md },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 18 },
    label: { color: c.textDim, fontSize: font.xs, fontWeight: "600" },
    input: {
        backgroundColor: c.bg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        color: c.text,
        fontSize: font.md,
        paddingHorizontal: gap.md,
        paddingVertical: 10,
    },
    link: { color: c.accent, fontSize: font.sm, fontWeight: "600" },
    methodRow: { flexDirection: "row", flexWrap: "wrap", gap: gap.sm },
    methodChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    methodText: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    cookieInput: { minHeight: 90, textAlignVertical: "top" },
    error: { color: c.danger, fontSize: font.sm, lineHeight: 19 },
    ok: { color: c.accent, fontSize: font.sm, lineHeight: 19 },
    qrBox: { alignItems: "center", justifyContent: "center", backgroundColor: "#ffffff", borderRadius: radius.lg, padding: gap.md, alignSelf: "center" },
    qr: { width: 240, height: 240, backgroundColor: "#ffffff" },
    qrPlaceholder: { width: 240, height: 240, alignItems: "center", justifyContent: "center", gap: gap.sm },
    stage: { color: c.text, fontSize: font.sm, lineHeight: 20, textAlign: "center" },
    row: { flexDirection: "row", gap: gap.sm },
    accountCard: {
        gap: 6,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    accountRow: { flexDirection: "row", alignItems: "center", gap: gap.sm },
    accountName: { color: c.text, fontSize: font.md, fontWeight: "600" },
    accountMeta: { color: c.textFaint, fontSize: font.xs },
    badge: { color: c.accent, fontSize: font.xs, fontWeight: "700" },
    accountActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: gap.sm },
    preferTag: { color: c.accent, fontSize: font.xs, fontWeight: "700" },
    miniBtn: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
    },
    miniBtnText: { color: c.textDim, fontSize: font.xs, fontWeight: "600" },
}));
