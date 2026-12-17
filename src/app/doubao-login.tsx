import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import {
    deriveDolaBase,
    dolaAdminLogin,
    dolaCancelLogin,
    dolaListAccounts,
    dolaListJobs,
    dolaPreferAccount,
    dolaRefreshQr,
    dolaSetAccountScheduling,
    dolaStartDoubaoQr,
    DolaAdminError,
    nextDolaAccountName,
    type DolaAccount,
    type DolaJob,
} from "../lib/dola-admin";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Section } from "../lib/ui";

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
                    if (next.status === "failed") setError(next.error || "扫码登录超时，点下方按钮重新生成二维码");
                    else setMessage("已取消本次扫码登录");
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

    return (
        <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Section
                title="豆包账号 · 扫码登录"
                right={
                    <Pressable onPress={() => setShowSettings((v) => !v)} hitSlop={8}>
                        <Text style={styles.link}>{showSettings ? "收起" : "连接设置"}</Text>
                    </Pressable>
                }
            >
                <Text style={styles.hint}>
                    手机直接扫码，无需打开电脑上的 dola-pool 面板。扫码确认后账号自动进入号池，画布和短剧 Agent 的视频生成即可使用。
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
                {error ? <Text style={styles.error}>{error}</Text> : null}
                {message ? <Text style={styles.ok}>{message}</Text> : null}
            </Section>

            {jobName ? (
                <Section title={`扫码登录 · ${jobName}`}>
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
                    <Text style={styles.stage}>{job?.stage || "用豆包 App 扫描上方二维码并确认"}</Text>
                    <View style={styles.row}>
                        <View style={{ flex: 1 }}>
                            <Button
                                title="刷新二维码"
                                variant="ghost"
                                busy={busy === "refresh"}
                                disabled={!job?.qr_image}
                                onPress={() => void refreshQr()}
                            />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Button title="取消" variant="ghost" busy={busy === "cancel"} onPress={() => void cancelQr()} />
                        </View>
                    </View>
                </Section>
            ) : null}

            <Section title={`号池账号 · ${accounts.length}`}>
                {accounts.length === 0 ? (
                    <Text style={styles.hint}>号池目前是空的。点下方按钮生成二维码，用豆包 App 扫码登录。</Text>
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
                {connected && !jobName ? (
                    <Button
                        title={accounts.length ? "扫码登录新账号" : "生成豆包登录二维码"}
                        busy={busy === "start"}
                        onPress={() => void startQr()}
                    />
                ) : null}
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
