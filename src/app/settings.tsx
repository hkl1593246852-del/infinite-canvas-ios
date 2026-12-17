import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Linking,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    View,
} from "react-native";

import { apiRequest, login } from "../lib/api";
import { fetchCatalog } from "../lib/api-extra";
import { normalizeServerUrl, syncServerUrl } from "../lib/server-select";
import { DEFAULT_FIT_BASE_URL, useAppStore, type VideoChannel } from "../lib/store";
import { APP_VERSION } from "../lib/version";
import { radius, makeStyles, useColors, gap, font } from "../lib/theme";

export default function SettingsScreen() {
    const styles = useStyles();
    const c = useColors();
    const router = useRouter();
    const {
        serverUrl,
        fitBaseUrl,
        fitKey,
        token,
        user,
        theme,
        hapticsEnabled,
        customModels,
        setServerUrl,
        setServerUrls,
        setServerMode,
        setFit,
        setFitKeys,
        videoChannels,
        setVideoChannels,
        setSession,
        setTheme,
        setHaptics,
        setCustomModels,
        jimengBaseUrl,
        jimengToken,
        jimengModel,
        jimengProxy,
        setJimeng,
        logout,
    } = useAppStore();

    const [serverLan, setServerLan] = useState(useAppStore.getState().serverUrlLan);
    const [serverWan, setServerWan] = useState(useAppStore.getState().serverUrlWan);
    const [serverModeDraft, setServerModeDraft] = useState<"auto" | "lan" | "wan">(useAppStore.getState().serverMode);
    const [fitBase, setFitBase] = useState(fitBaseUrl || DEFAULT_FIT_BASE_URL);
    const [fitToken, setFitToken] = useState(fitKey);
    const [fitBaseImg, setFitBaseImg] = useState(useAppStore.getState().fitBaseImage);
    const [fitBaseVid, setFitBaseVid] = useState(useAppStore.getState().fitBaseVideo);
    const [fitBaseTxt, setFitBaseTxt] = useState(useAppStore.getState().fitBaseText);
    const [fitKeyImg, setFitKeyImg] = useState(useAppStore.getState().fitKeyImage);
    const [fitKeyVid, setFitKeyVid] = useState(useAppStore.getState().fitKeyVideo);
    const [fitKeyTxt, setFitKeyTxt] = useState(useAppStore.getState().fitKeyText);
    const [videoChannelDrafts, setVideoChannelDrafts] = useState<VideoChannel[]>(videoChannels ?? []);
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState<null | "probe" | "login" | "save" | "scan">(null);
    const [scanResult, setScanResult] = useState<string | null>(null);
    const [probeResult, setProbeResult] = useState<string | null>(null);
    const [remember, setRemember] = useState(true);
    const [modelsText, setModelsText] = useState(customModels);
    const [jimengBaseDraft, setJimengBaseDraft] = useState(jimengBaseUrl);
    const [jimengTokenDraft, setJimengTokenDraft] = useState(jimengToken);
    const [jimengModelDraft, setJimengModelDraft] = useState(jimengModel || "jimeng-4.5");
    const [jimengProxyDraft, setJimengProxyDraft] = useState(jimengProxy);
    const storeModelImage = useAppStore((st) => st.modelImage);
    const storeModelVideo = useAppStore((st) => st.modelVideo);
    const storeModelText = useAppStore((st) => st.modelText);
    const setModelImage = useAppStore((st) => st.setModelImage);
    const setModelVideo = useAppStore((st) => st.setModelVideo);
    const setModelText = useAppStore((st) => st.setModelText);

    useEffect(() => {
        const timer = setTimeout(() => {
            setServerLan(useAppStore.getState().serverUrlLan);
            setServerWan(useAppStore.getState().serverUrlWan);
            setServerModeDraft(useAppStore.getState().serverMode);
            setFitBase(fitBaseUrl);
            setFitToken(fitKey);
            setFitBaseImg(useAppStore.getState().fitBaseImage);
            setFitBaseVid(useAppStore.getState().fitBaseVideo);
            setFitBaseTxt(useAppStore.getState().fitBaseText);
            setFitKeyImg(useAppStore.getState().fitKeyImage);
            setFitKeyVid(useAppStore.getState().fitKeyVideo);
            setFitKeyTxt(useAppStore.getState().fitKeyText);
            setVideoChannelDrafts(useAppStore.getState().videoChannels ?? []);
            setJimengBaseDraft(useAppStore.getState().jimengBaseUrl);
            setJimengTokenDraft(useAppStore.getState().jimengToken);
            setJimengModelDraft(useAppStore.getState().jimengModel || "jimeng-4.5");
            setJimengProxyDraft(useAppStore.getState().jimengProxy);
        }, 0);
        return () => clearTimeout(timer);
    }, [serverUrl, fitBaseUrl, fitKey, videoChannels, jimengBaseUrl, jimengToken, jimengModel, jimengProxy]);

    /** 按当前输入和模式，测「实际会生效」的地址，两个都测一遍更直观 */
    const probe = useCallback(async () => {
        setBusy("probe");
        setProbeResult(null);
        const lan = normalizeServerUrl(serverLan, "http");
        const wan = normalizeServerUrl(serverWan, "https");
        const rows = [
            { label: "局域网", base: lan },
            { label: "外网", base: wan },
        ].filter((row) => row.base);
        if (!rows.length) {
            setProbeResult("先填一个地址再测。");
            setBusy(null);
            return;
        }
        const lines: string[] = [];
        for (const row of rows) {
            const startedAt = Date.now();
            try {
                const data = await apiRequest<{ modelChannel?: { defaultImageModel?: string } }>(row.base, "/api/settings");
                lines.push(`${row.label} ✓ ${Date.now() - startedAt}ms · 默认生图模型：${data?.modelChannel?.defaultImageModel || "未配置"}`);
            } catch (e) {
                lines.push(`${row.label} ✗ ${e instanceof Error ? e.message : "连接失败"}`);
            }
        }
        const modeHint = serverModeDraft === "wan" ? "（模式：只用外网）" : serverModeDraft === "lan" ? "（模式：只用局域网）" : "（模式：自动）";
        setProbeResult(`${lines.join("\n")}\n${modeHint}`);
        setBusy(null);
    }, [serverLan, serverModeDraft, serverWan]);

    const doLogin = useCallback(async () => {
        if (!username.trim() || !password) {
            Alert.alert("账号密码没填完", "先填用户名和密码。");
            return;
        }
        setBusy("login");
        try {
            const lan = normalizeServerUrl(serverLan, "http");
            const wan = normalizeServerUrl(serverWan, "https");
            // 登录前先按输入框里的地址落地并选中，避免拿旧的 serverUrl 去登录
            setServerUrls(lan, wan, serverModeDraft);
            setServerMode(serverModeDraft);
            const target = await syncServerUrl(true);
            const session = await login(target, username.trim(), password);
            setSession(session.token, session.user);
            setServerUrl(target);
            setServerLan(lan);
            setServerWan(wan);
            Alert.alert("登录成功", `已登录为 ${session.user.displayName || session.user.username}`);
        } catch (e) {
            Alert.alert("登录失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(null);
        }
    }, [password, serverModeDraft, serverLan, serverWan, setServerUrl, setServerMode, setServerUrls, setSession, username]);

    /** 用三套地址+key 各探一次 /v1/models，把结果摊给用户看 */
    const scanModels = useCallback(async () => {
        setBusy("scan");
        setScanResult(null);
        try {
            const rows = [
                { label: "生图", base: (fitBaseImg.trim() || fitBase).replace(/\/+$/, ""), key: fitKeyImg.trim() || fitToken.trim() },
                { label: "视频", base: (fitBaseVid.trim() || fitBase).replace(/\/+$/, ""), key: fitKeyVid.trim() || fitToken.trim() },
                { label: "文本", base: (fitBaseTxt.trim() || fitBase).replace(/\/+$/, ""), key: fitKeyTxt.trim() || fitToken.trim() },
                ...videoChannelDrafts.map((channel, index) => ({
                    label: `视频通道 · ${channel.name.trim() || `通道 ${index + 1}`}`,
                    base: channel.baseUrl.trim().replace(/\/+$/, ""),
                    key: channel.key.trim(),
                })),
            ].filter((r) => r.base && r.key);
            if (!rows.length) {
                setScanResult("先填地址和至少一把 key。");
                return;
            }
            const lines: string[] = [];
            for (const row of rows) {
                try {
                    const cat = await fetchCatalog([{ base: row.base, key: row.key }]);
                    const names = cat.pricing.map((m) => m.model_name);
                    lines.push(`${row.label}：${names.length} 个${names.length ? " — " + names.slice(0, 6).join("、") + (names.length > 6 ? " …" : "") : ""}`);
                } catch (e) {
                    lines.push(`${row.label}：失败（${e instanceof Error ? e.message : "未知"}）`);
                }
            }
            setScanResult(lines.join("\n"));
        } finally {
            setBusy(null);
        }
    }, [fitBase, fitBaseImg, fitBaseTxt, fitBaseVid, fitKeyImg, fitKeyTxt, fitKeyVid, fitToken, videoChannelDrafts]);
    const save = useCallback(() => {
        setBusy("save");
        // 地址统一补协议，再交给 resolve 立即选出当前生效的那个
        const lan = normalizeServerUrl(serverLan, "http");
        const wan = normalizeServerUrl(serverWan, "https");
        setServerUrls(lan, wan, serverModeDraft);
        setServerMode(serverModeDraft);
        setServerLan(lan);
        setServerWan(wan);
        setFit(fitBase, fitToken);
        setFitKeys({
            imageBase: fitBaseImg,
            videoBase: fitBaseVid,
            textBase: fitBaseTxt,
            image: fitKeyImg,
            video: fitKeyVid,
            text: fitKeyTxt,
        });
        setVideoChannels(
            videoChannelDrafts
                .map((channel, index) => ({
                    id: channel.id || `video-channel-${Date.now().toString(36)}-${index}`,
                    name: channel.name.trim() || `视频通道 ${index + 1}`,
                    baseUrl: channel.baseUrl.trim().replace(/\/+$/, ""),
                    key: channel.key.trim(),
                }))
                .filter((channel) => channel.baseUrl),
        );
        setJimeng(jimengBaseDraft, jimengTokenDraft, jimengModelDraft, jimengProxyDraft);
        void syncServerUrl(true).then((picked) => {
            setBusy(null);
            Alert.alert("已保存", `当前生效：${picked || "未设置"}`);
        });
    }, [
        fitBase,
        fitBaseImg,
        fitBaseTxt,
        fitBaseVid,
        fitKeyImg,
        fitKeyTxt,
        fitKeyVid,
        fitToken,
        jimengBaseDraft,
        jimengModelDraft,
        jimengTokenDraft,
        jimengProxyDraft,
        videoChannelDrafts,
        setVideoChannels,
        serverLan,
        serverModeDraft,
        serverWan,
        setFit,
        setFitKeys,
        setJimeng,
        setServerMode,
        setServerUrls,
    ]);

    return (
        <KeyboardAvoidingView
            style={{ flex: 1, backgroundColor: c.bg }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
                <View style={styles.brand}>
                    <View style={styles.brandLogo}>
                        <Text style={styles.brandLogoText}>∞</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.brandTitle}>无限画布</Text>
                        <Text style={styles.brandMeta}>GouGouAPI · iOS 客户端 v{APP_VERSION}</Text>
                    </View>
                    <Pressable onPress={() => void Linking.openURL("https://github.com/tigerowo/infinite-canvas")} hitSlop={8}>
                        <Text style={styles.brandLink}>GitHub</Text>
                    </Pressable>
                </View>

                <Text style={styles.sectionTitle}>画布服务器（局域网 + 外网，自动切换）</Text>
                <View style={styles.section}>
                    <Text style={styles.hint}>局域网地址（在家 / 办公室的 Wi-Fi 下用）</Text>
                    <TextInput
                        style={[styles.input, { marginTop: 6 }]}
                        value={serverLan}
                        onChangeText={setServerLan}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="http://172.16.0.46:3000"
                        placeholderTextColor={c.textFaint}
                    />
                    <Text style={[styles.hint, { marginTop: 10 }]}>外网地址（用蜂窝或别的 Wi-Fi 时用，例如 Cloudflare 隧道）</Text>
                    <TextInput
                        style={[styles.input, { marginTop: 6 }]}
                        value={serverWan}
                        onChangeText={setServerWan}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="https://xxx.trycloudflare.com"
                        placeholderTextColor={c.textFaint}
                    />
                    <View style={styles.modeRow}>
                        {(
                            [
                                { key: "auto", label: "自动" },
                                { key: "lan", label: "只用局域网" },
                                { key: "wan", label: "只用外网" },
                            ] as const
                        ).map((m) => (
                            <Pressable
                                key={m.key}
                                onPress={() => setServerModeDraft(m.key)}
                                style={[styles.modeChip, serverModeDraft === m.key ? { backgroundColor: c.accentSoft, borderColor: c.accent } : null]}
                            >
                                <Text style={[styles.modeText, serverModeDraft === m.key ? { color: c.accent } : null]}>{m.label}</Text>
                            </Pressable>
                        ))}
                    </View>
                    <Text style={styles.hint}>
                        自动：先试局域网（1.8 秒内通就用它），不通再用外网地址。每 20 秒复查一次，换了网络会自动切。
                        当前生效：{serverUrl || "未选择"}
                    </Text>
                    <View style={styles.row}>
                        <Pressable style={styles.ghostBtn} onPress={() => void probe()} disabled={busy !== null}>
                            {busy === "probe" ? (
                                <ActivityIndicator color={c.text} size="small" />
                            ) : (
                                <Text style={styles.ghostBtnText}>测试连接</Text>
                            )}
                        </Pressable>
                        <Pressable
                            style={styles.ghostBtn}
                            onPress={() => setRemember((v) => !v)}
                        >
                            <Text style={styles.ghostBtnText}>{remember ? "记住登录" : "每次登录"}</Text>
                            <Switch
                                value={remember}
                                onValueChange={setRemember}
                                trackColor={{ true: c.accent, false: c.border }}
                                thumbColor={c.text}
                                style={{ transform: [{ scale: 0.75 }] }}
                            />
                        </Pressable>
                    </View>
                    {probeResult ? <Text style={styles.probe}>{probeResult}</Text> : null}
                </View>

                <Text style={styles.sectionTitle}>画布账号</Text>
                <View style={styles.section}>
                    {token ? (
                        <View style={{ gap: 10 }}>
                            <Text style={styles.loggedIn}>
                                已登录：{user?.displayName || user?.username || "未知用户"}
                            </Text>
                            <Pressable
                                style={[styles.ghostBtn, { alignSelf: "flex-start" }]}
                                onPress={() => {
                                    logout();
                                    Alert.alert("已退出登录", "本机登录态已清除。");
                                }}
                            >
                                <Text style={[styles.ghostBtnText, { color: c.danger }]}>退出登录</Text>
                            </Pressable>
                        </View>
                    ) : (
                        <View style={{ gap: 10 }}>
                            <TextInput
                                style={styles.input}
                                value={username}
                                onChangeText={setUsername}
                                autoCapitalize="none"
                                autoCorrect={false}
                                placeholder="用户名"
                                placeholderTextColor={c.textFaint}
                            />
                            <TextInput
                                style={styles.input}
                                value={password}
                                onChangeText={setPassword}
                                secureTextEntry
                                placeholder="密码"
                                placeholderTextColor={c.textFaint}
                            />
                            <Pressable
                                style={[styles.primaryBtn, busy === "login" && styles.btnDisabled]}
                                onPress={() => void doLogin()}
                                disabled={busy !== null}
                            >
                                {busy === "login" ? (
                                    <ActivityIndicator color={c.accentText} />
                                ) : (
                                    <Text style={styles.primaryBtnText}>登录</Text>
                                )}
                            </Pressable>
                            <Text style={styles.hint}>
                                用自建服务器上的账号（默认 admin / infinite-canvas）。画布项目会随账号同步。
                            </Text>
                        </View>
                    )}
                </View>

                <Text style={styles.sectionTitle}>模型接口（图片 / 视频 / 文本，OpenAI 兼容）</Text>
                <View style={styles.section}>
                    <TextInput
                        style={styles.input}
                        value={fitBase}
                        onChangeText={setFitBase}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="https://gougouapi.com"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 10 }]}
                        value={fitToken}
                        onChangeText={setFitToken}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry
                        placeholder="令牌（sk-…）"
                        placeholderTextColor={c.textFaint}
                    />
                    <Text style={styles.hint}>
                        地址填任意 OpenAI 兼容中转都行：GouGouAPI、one-api、new-api、你自己的网关（带不带 /v1 都可以）。
                        令牌只存在这台手机上，生图 / 视频 / Agent 的请求由手机直接发往这个地址，画布服务器不经手。
                    </Text>

                    <Text style={[styles.hint, { marginTop: 12, color: c.text }]}>分能力地址与令牌（三种能力可各自走不同中转）</Text>
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={fitBaseImg}
                        onChangeText={setFitBaseImg}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="生图地址（留空用上面的地址）"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={fitKeyImg}
                        onChangeText={setFitKeyImg}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry
                        placeholder="生图 key（留空用上面的令牌）"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={fitBaseVid}
                        onChangeText={setFitBaseVid}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="视频地址（留空用上面的地址）"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={fitKeyVid}
                        onChangeText={setFitKeyVid}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry
                        placeholder="视频 key（留空用上面的令牌）"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={fitBaseTxt}
                        onChangeText={setFitBaseTxt}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="文本地址（留空用上面的地址）"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={fitKeyTxt}
                        onChangeText={setFitKeyTxt}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry
                        placeholder="文本 key（留空用上面的令牌）"
                        placeholderTextColor={c.textFaint}
                    />
                    <Text style={styles.hint}>
                        很多中转站用不同的 key 分组：生图 key 只看得到图片模型、文本 key 只看得到对话模型。
                        这里分开填，模型列表会自动用三把 key 各探一次再合并；没填的落到上面的默认令牌。
                    </Text>
                    <Text style={styles.hint}>
                        豆包免费视频走 dola-pool 桥接：在下方「额外视频通道」加一条，名称填 豆包，地址填画布服务器地址 + /api/dola（也可直连 http://电脑IP:8002），key 填 dola-pool 的 API Key。主视频地址继续留给 GouGouAPI 等原有模型；豆包账号点下方「豆包账号扫码登录」，在手机上直接扫码。
                    </Text>
                    <Pressable
                        style={[styles.ghostBtn, { marginTop: 10, alignSelf: "flex-start" }]}
                        onPress={() => void scanModels()}
                        disabled={busy !== null}
                    >
                        {busy === "scan" ? (
                            <ActivityIndicator color={c.text} size="small" />
                        ) : (
                            <Text style={styles.ghostBtnText}>扫描可用模型</Text>
                        )}
                    </Pressable>
                    {scanResult ? <Text style={styles.probe}>{scanResult}</Text> : null}
                </View>

                <Text style={styles.sectionTitle}>额外视频通道（可选，多平台模型混用）</Text>
                <View style={styles.section}>
                    <Text style={styles.hint}>
                        每条通道会单独探测 /v1/models，模型名前面带通道名进入模型列表。短剧 Agent、画布和视频创作台选中哪条通道的模型，当次请求就走哪条通道。
                    </Text>
                    {videoChannelDrafts.map((channel, index) => (
                        <View
                            key={channel.id}
                            style={{ marginTop: 14, paddingTop: 14, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: c.border }}
                        >
                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                                <Text style={{ color: c.text, fontSize: font.md, fontWeight: "600" }}>视频通道 {index + 1}</Text>
                                <Pressable
                                    hitSlop={8}
                                    onPress={() => setVideoChannelDrafts((rows) => rows.filter((row) => row.id !== channel.id))}
                                >
                                    <Text style={[styles.ghostBtnText, { color: c.danger }]}>删除</Text>
                                </Pressable>
                            </View>
                            <TextInput
                                style={[styles.input, { marginTop: 8 }]}
                                value={channel.name}
                                onChangeText={(value) =>
                                    setVideoChannelDrafts((rows) =>
                                        rows.map((row) => (row.id === channel.id ? { ...row, name: value } : row)),
                                    )
                                }
                                placeholder="通道名（例如 豆包）"
                                placeholderTextColor={c.textFaint}
                            />
                            <TextInput
                                style={[styles.input, { marginTop: 8 }]}
                                value={channel.baseUrl}
                                onChangeText={(value) =>
                                    setVideoChannelDrafts((rows) =>
                                        rows.map((row) => (row.id === channel.id ? { ...row, baseUrl: value } : row)),
                                    )
                                }
                                autoCapitalize="none"
                                autoCorrect={false}
                                keyboardType="url"
                                placeholder="通道地址（例如 画布服务器地址 + /api/dola）"
                                placeholderTextColor={c.textFaint}
                            />
                            <TextInput
                                style={[styles.input, { marginTop: 8 }]}
                                value={channel.key}
                                onChangeText={(value) =>
                                    setVideoChannelDrafts((rows) =>
                                        rows.map((row) => (row.id === channel.id ? { ...row, key: value } : row)),
                                    )
                                }
                                autoCapitalize="none"
                                autoCorrect={false}
                                secureTextEntry
                                placeholder="通道 key"
                                placeholderTextColor={c.textFaint}
                            />
                        </View>
                    ))}
                    <Pressable
                        style={[styles.ghostBtn, { marginTop: 14, alignSelf: "flex-start" }]}
                        onPress={() =>
                            setVideoChannelDrafts((rows) => [
                                ...rows,
                                {
                                    id: `video-channel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                                    name: `视频通道 ${rows.length + 1}`,
                                    baseUrl: "",
                                    key: "",
                                },
                            ])
                        }
                    >
                        <Text style={styles.ghostBtnText}>＋ 添加视频通道</Text>
                    </Pressable>
                    <Text style={[styles.hint, { marginTop: 10 }]}>
                        点「保存设置」后生效。通道的模型列表来自它自己的 /v1/models；同名模型会分别列出，用通道名区分。
                    </Text>
                    <Pressable
                        style={[styles.ghostBtn, { marginTop: 12, alignSelf: "flex-start" }]}
                        onPress={() => router.push("/doubao-login")}
                    >
                        <Text style={styles.ghostBtnText}>豆包账号扫码登录</Text>
                    </Pressable>
                    <Text style={[styles.hint, { marginTop: 8 }]}>
                        直接打开 App 内的扫码页，二维码在手机上显示；扫描后账号自动进入 dola-pool 号池。
                    </Text>
                </View>

                <Text style={styles.sectionTitle}>即梦通道（可选，OpenAI 兼容桥）</Text>
                <View style={styles.section}>
                    <TextInput
                        style={styles.input}
                        value={jimengBaseDraft}
                        onChangeText={setJimengBaseDraft}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        placeholder="直连地址（走中转可留空），例如 http://127.0.0.1:5100"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={jimengTokenDraft}
                        onChangeText={setJimengTokenDraft}
                        autoCapitalize="none"
                        autoCorrect={false}
                        secureTextEntry
                        placeholder="即梦 sessionid（中转模式可留空）"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 8 }]}
                        value={jimengModelDraft}
                        onChangeText={setJimengModelDraft}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="即梦模型：jimeng-4.5 / jimeng-4.6 / jimeng-5.0"
                        placeholderTextColor={c.textFaint}
                    />
                    <View style={{ marginTop: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                        <Text style={[styles.hint, { flex: 1, marginTop: 0 }]}>
                            通过画布服务器中转（自动跟随局域网/外网地址，手机走隧道也能连到本机 jimeng-api）
                        </Text>
                        <Switch
                            value={jimengProxyDraft}
                            onValueChange={setJimengProxyDraft}
                            trackColor={{ false: c.border, true: c.accent }}
                            thumbColor="#ffffff"
                        />
                    </View>
                    <Text style={styles.hint}>
                        配合开源的 jimeng-api 服务使用。图片节点的「智能工具 / 预设」默认使用上方生图通道（出图张数可选 1-4）；上方生图令牌留空时自动改用即梦通道。即梦官方图生图接口每次固定返回 4 张，选张数时请使用生图通道。
                        {jimengProxyDraft
                            ? " 中转地址自动使用当前画布服务器 + /api/jimeng；sessionid 留空时使用服务器已保存的本机即梦客户端登录态，填写后按填写的 sessionid 请求。"
                            : ""}
                    </Text>
                </View>

                <Pressable style={styles.saveBtn} onPress={save} disabled={busy !== null}>
                    {busy === "save" ? (
                        <ActivityIndicator color={c.accentText} />
                    ) : (
                        <Text style={styles.primaryBtnText}>保存设置</Text>
                    )}
                </Pressable>


                <Text style={styles.sectionTitle}>默认模型（图片 / 视频 / 文本 分开指定）</Text>
                <View style={styles.section}>
                    <TextInput
                        style={styles.input}
                        value={storeModelImage}
                        onChangeText={setModelImage}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="图片模型：例如 gpt-image-1"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 10 }]}
                        value={storeModelVideo}
                        onChangeText={setModelVideo}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="视频模型：例如 kling-v2"
                        placeholderTextColor={c.textFaint}
                    />
                    <TextInput
                        style={[styles.input, { marginTop: 10 }]}
                        value={storeModelText}
                        onChangeText={setModelText}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="文本模型：例如 gpt-4o-mini"
                        placeholderTextColor={c.textFaint}
                    />
                    <Text style={styles.hint}>
                        填了就用你指定的，留空则用服务器下发的默认模型。图片与文本沿用上面的分能力配置；
                        视频模型在 Agent、画布和视频创作台的模型列表里按「通道名 · 模型」选择，选中哪条通道就发往哪条通道。
                        三栏都存本机，随时改。
                    </Text>
                </View>

                <Text style={styles.sectionTitle}>模型名（可选，图片 / 视频 / 文本混写）</Text>
                <View style={styles.section}>
                    <Text style={styles.hint}>
                        服务器下发模型目录时，下面的输入框不用填；没下发时在这里手动补模型名，逗号分隔。
                        这些名字会同时出现在生图工作台、视频创作台、画布节点和 Agent 的模型列表里。
                    </Text>
                    <TextInput
                        style={styles.input}
                        value={modelsText}
                        onChangeText={setModelsText}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="例如：gpt-image-1, seedream-3, kling-v2, gpt-4o-mini"
                        placeholderTextColor={c.textFaint}
                    />
                    <Pressable
                        style={styles.ghostBtn}
                        onPress={() => {
                            setCustomModels(modelsText);
                            Alert.alert("已保存", "模型名会出现在生图 / 视频 / Agent 的模型列表里。");
                        }}
                    >
                        <Text style={styles.ghostBtnText}>保存模型列表</Text>
                    </Pressable>
                </View>
                <Text style={styles.sectionTitle}>外观与手感</Text>
                <View style={styles.section}>
                    <View style={styles.row}>
                        <Text style={styles.ghostBtnText}>深浅色</Text>
                        <View style={{ flexDirection: "row", gap: gap.sm }}>
                            <Pressable
                                onPress={() => setTheme("dark")}
                                style={[styles.ghostBtn, theme === "dark" && { borderColor: c.accent, backgroundColor: c.accentSoft }]}
                            >
                                <Text style={styles.ghostBtnText}>深色</Text>
                            </Pressable>
                            <Pressable
                                onPress={() => setTheme("light")}
                                style={[styles.ghostBtn, theme === "light" && { borderColor: c.accent, backgroundColor: c.accentSoft }]}
                            >
                                <Text style={styles.ghostBtnText}>浅色</Text>
                            </Pressable>
                        </View>
                    </View>
                    <View style={styles.row}>
                        <Text style={styles.ghostBtnText}>长按与操作震动</Text>
                        <Switch
                            value={hapticsEnabled}
                            onValueChange={setHaptics}
                            trackColor={{ true: c.accent, false: c.border }}
                            thumbColor={c.text}
                        />
                    </View>
                    <Text style={styles.hint}>浅色主题会作用到画布与所有列表页，设置会记住。</Text>
                </View>

                <Pressable style={styles.linkBtn} onPress={() => router.push("/image")}>
                    <Text style={styles.linkBtnText}>去生图工作台 →</Text>
                </Pressable>

                <Text style={styles.footer}>
                    无限画布 iOS 原生客户端 · 基于 tigerowo/infinite-canvas（AGPL-3.0）的界面与接口
                </Text>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const useStyles = makeStyles((c) => ({
    content: { padding: 16, paddingBottom: 48, gap: 8 },
    brand: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
    brandLogo: {
        width: 48,
        height: 48,
        borderRadius: 14,
        backgroundColor: c.accent,
        alignItems: "center",
        justifyContent: "center",
    },
    brandLogoText: { color: c.accentText, fontSize: 26, fontWeight: "700" },
    brandTitle: { color: c.text, fontSize: 17, fontWeight: "700" },
    brandMeta: { color: c.textFaint, fontSize: 11, marginTop: 2 },
    brandLink: { color: c.accent, fontSize: 13, fontWeight: "600" },
    modeRow: { flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" },
    modeChip: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    modeText: { color: c.textDim, fontSize: 12, fontWeight: "600" },
    sectionTitle: {
        color: c.textDim,
        fontSize: 12,
        fontWeight: "600",
        marginTop: 12,
        marginBottom: 6,
        letterSpacing: 0.4,
    },
    section: {
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        padding: 14,
        gap: 10,
    },
    input: {
        backgroundColor: c.bg,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        color: c.text,
        fontSize: 15,
        paddingHorizontal: 12,
        paddingVertical: 12,
    },
    hint: { color: c.textFaint, fontSize: 12, lineHeight: 18 },
    row: { flexDirection: "row", gap: 10, alignItems: "center" },
    ghostBtn: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    ghostBtnText: { color: c.text, fontSize: 13, fontWeight: "600" },
    primaryBtn: {
        backgroundColor: c.accent,
        borderRadius: radius.md,
        paddingVertical: 13,
        alignItems: "center",
    },
    btnDisabled: { opacity: 0.6 },
    primaryBtnText: { color: c.accentText, fontSize: 15, fontWeight: "700" },
    saveBtn: {
        marginTop: 18,
        backgroundColor: c.accent,
        borderRadius: radius.md,
        paddingVertical: 14,
        alignItems: "center",
    },
    linkBtn: { marginTop: 12, alignItems: "center", paddingVertical: 10 },
    linkBtnText: { color: c.accent, fontSize: 14, fontWeight: "600" },
    probe: { color: c.success, fontSize: 12 },
    loggedIn: { color: c.text, fontSize: 15, fontWeight: "600" },
    footer: { color: c.textFaint, fontSize: 11, textAlign: "center", marginTop: 26, lineHeight: 17 },
}));
