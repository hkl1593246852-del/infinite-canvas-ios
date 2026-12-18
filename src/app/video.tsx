import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import * as MediaLibrary from "expo-media-library";
import { useRouter } from "expo-router";
import { Alert, Image, Pressable, ScrollView, Text, View } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";

import { pollVideo, submitVideo } from "../lib/api-extra";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Field, Input, Section } from "../lib/ui";
import {
    initialVideoOption,
    resolveVideoOption,
    useVideoModelOptions,
    useVideoProviders,
    videoKeyRequired,
} from "../lib/video-channels";

const SIZES = ["480p", "720p", "1080p"] as const;
const DURATIONS = ["5", "10", "15"] as const;
const RATIOS = ["16:9", "9:16", "1:1"] as const;
const POLL_MS = 4000;
const MAX_POLLS = 240;
const PENDING_KEY = "infinite-canvas-ios-video-pending";

type Pending = {
    id: string;
    model: string;
    modelValue?: string;
    baseUrl?: string;
    key?: string;
    prompt: string;
    createdAt: string;
};

function Player({ url }: { url: string }) {
    const styles = useStyles();
    const player = useVideoPlayer(url, (p) => {
        p.loop = true;
        p.play();
    });
    return <VideoView style={styles.video} player={player} nativeControls contentFit="contain" />;
}

export default function VideoScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const router = useRouter();
    const videoProviders = useVideoProviders();
    const videoOptions = useVideoModelOptions();
    const prefVideoModel = useAppStore((s) => s.modelVideo);

    const [selectedModel, setSelectedModel] = useState("");
    const [prompt, setPrompt] = useState("");
    const [size, setSize] = useState<(typeof SIZES)[number]>("720p");
    const [duration, setDuration] = useState<(typeof DURATIONS)[number]>("5");
    const [ratio, setRatio] = useState<(typeof RATIOS)[number]>("16:9");
    const [image, setImage] = useState<string[]>([]);
    const [videos, setVideos] = useState<string[]>([]);
    const [audios, setAudios] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [phase, setPhase] = useState("");
    const [videoUrl, setVideoUrl] = useState<string | null>(null);
    const [taskId, setTaskId] = useState<string | null>(null);
    const [log, setLog] = useState<string[]>([]);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopped = useRef(false);

    const append = useCallback((line: string) => {
        setLog((l) => [`${new Date().toLocaleTimeString()} ${line}`, ...l].slice(0, 40));
    }, []);

    const pollRef = useRef<(id: string, modelName: string, baseUrl: string, key: string, tries: number) => Promise<void>>(async () => {});

    const poll = useCallback(
        async (id: string, modelName: string, baseUrl: string, key: string, tries: number) => {
            if (stopped.current) return;
            if (tries >= MAX_POLLS) {
                setBusy(false);
                setPhase("");
                append("轮询超时，任务可能还在跑");
                return;
            }
            try {
                const task = await pollVideo({ fitBaseUrl: baseUrl, fitKey: key, id, model: modelName });
                const status = String(task.status ?? "");
                const progress = typeof task.progress === "number" ? `${Math.round(task.progress)}%` : "";
                setPhase(`${status} ${progress}`.trim());
                if (tries % 3 === 0) append(`状态 ${status} ${progress}`);
                if (status === "completed" || status === "succeeded" || status === "success") {
                    const url = (task.video_url as string) || (task.url as string);
                    setBusy(false);
                    setPhase("");
                    await AsyncStorage.removeItem(PENDING_KEY);
                    if (url) {
                        setVideoUrl(url);
                        append("完成，开始播放");
                        h.success();
                    } else {
                        append("完成，但没拿到播放地址");
                    }
                    return;
                }
                if (status === "failed" || status === "error" || status === "cancelled") {
                    setBusy(false);
                    setPhase("");
                    await AsyncStorage.removeItem(PENDING_KEY);
                    const msg = String(task.error ?? task.message ?? "未知");
                    append(`失败：${msg}`);
                    h.error();
                    Alert.alert("生成失败", msg);
                    return;
                }
            } catch (e) {
                append(`轮询出错：${e instanceof Error ? e.message : "未知"}`);
            }
            timer.current = setTimeout(() => void pollRef.current(id, modelName, baseUrl, key, tries + 1), POLL_MS);
        },
        [append, h],
    );

    useEffect(() => {
        pollRef.current = poll;
    }, [poll]);

    useEffect(() => {
        stopped.current = false;
        AsyncStorage.getItem(PENDING_KEY)
            .then((raw) => {
                if (!raw) return;
                const pending = JSON.parse(raw) as Pending;
                if (!pending?.id) return;
                const state = useAppStore.getState();
                const fallbackBase = ((state.fitBaseVideo ?? "").trim() || (state.fitBaseUrl ?? "").trim()).replace(/\/+$/, "");
                const fallbackKey = (state.fitKeyVideo ?? "").trim() || (state.fitKey ?? "").trim();
                const baseUrl = pending.baseUrl || fallbackBase;
                const key = pending.key || fallbackKey;
                setTaskId(pending.id);
                setSelectedModel(pending.modelValue || pending.model);
                setPrompt(pending.prompt);
                setBusy(true);
                append(`恢复了上次的任务 ${pending.id}`);
                void pollRef.current(pending.id, pending.model, baseUrl, key, 0);
            })
            .catch(() => undefined);

        return () => {
            stopped.current = true;
            if (timer.current) clearTimeout(timer.current);
        };
    }, [append]);

    const modelOption = useMemo(
        () =>
            resolveVideoOption(selectedModel || prefVideoModel, videoOptions, videoProviders) ??
            initialVideoOption(videoOptions, videoProviders, prefVideoModel),
        [prefVideoModel, selectedModel, videoOptions, videoProviders],
    );

    const models = useMemo(() => {
        if (modelOption && !videoOptions.some((option) => option.value === modelOption.value)) {
            return [modelOption, ...videoOptions];
        }
        return videoOptions;
    }, [modelOption, videoOptions]);

    const submit = useCallback(async () => {
        if (!prompt.trim()) {
            h.warn();
            Alert.alert("提示词是空的", "写一段视频描述。");
            return;
        }
        const option = modelOption;
        if (!option || !option.baseUrl || (videoKeyRequired(option.baseUrl) && !option.key)) {
            h.warn();
            Alert.alert("视频通道还没配全", "去设置里填视频通道地址和 Key，或选中一条已有模型的通道。");
            return;
        }
        setBusy(true);
        setVideoUrl(null);
        setPhase("提交中");
        append(`提交 ${option.label} · ${size} · ${duration}s · ${ratio}`);
        try {
            const res = await submitVideo({
                fitBaseUrl: option.baseUrl,
                fitKey: option.key,
                model: option.model,
                prompt: `${prompt.trim()}${ratio !== "16:9" ? `（画面比例 ${ratio}）` : ""}${
                    videos.length || audios.length ? `（参考视频 ${videos.length} 个、参考音频 ${audios.length} 个）` : ""
                }`,
                size,
                duration,
                image: image[0],
                ratio,
                resolution: size,
            });
            const id = String(res.id ?? res.task_id ?? "");
            if (!id) throw new Error(`没拿到任务 id：${JSON.stringify(res).slice(0, 120)}`);
            setTaskId(id);
            append(`任务 ${id}`);
            await AsyncStorage.setItem(
                PENDING_KEY,
                JSON.stringify({
                    id,
                    model: option.model,
                    modelValue: option.value,
                    baseUrl: option.baseUrl,
                    key: option.key,
                    prompt: prompt.trim(),
                    createdAt: new Date().toISOString(),
                } satisfies Pending),
            );
            void poll(id, option.model, option.baseUrl, option.key, 0);
        } catch (e) {
            setBusy(false);
            setPhase("");
            const msg = e instanceof Error ? e.message : "未知错误";
            append(`提交失败：${msg}`);
            h.error();
            if (msg.includes("号池为空")) {
                Alert.alert("提交失败", msg, [
                    { text: "关闭", style: "cancel" },
                    { text: "豆包账号登录", onPress: () => router.push("/doubao-login") },
                ]);
            } else {
                Alert.alert("提交失败", msg);
            }
        }
    }, [append, audios.length, duration, h, image, modelOption, poll, prompt, ratio, router, size, videos.length]);

    const cancel = useCallback(async () => {
        stopped.current = true;
        if (timer.current) clearTimeout(timer.current);
        await AsyncStorage.removeItem(PENDING_KEY);
        setBusy(false);
        setPhase("");
        append("已停止本地轮询（服务端任务可能还在跑）");
    }, [append]);

    const pickImages = useCallback(async () => {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) return;
        const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
        if (!res.canceled && res.assets?.[0]?.uri) {
            setImage((list) => [...list, res.assets![0].uri]);
            h.tap();
        }
    }, [h]);

    const pickVideos = useCallback(async () => {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) return;
        const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"], quality: 1 });
        if (!res.canceled && res.assets?.[0]?.uri) {
            setVideos((list) => [...list, res.assets![0].uri]);
            h.tap();
        }
    }, [h]);

    const pickAudio = useCallback(async () => {
        const res = await DocumentPicker.getDocumentAsync({ type: "audio/*", multiple: false, copyToCacheDirectory: true });
        if (!res.canceled && res.assets?.[0]?.uri) {
            setAudios((list) => [...list, res.assets![0].uri]);
            h.tap();
        }
    }, [h]);

    const download = useCallback(async () => {
        if (!videoUrl) return;
        try {
            const perm = await MediaLibrary.requestPermissionsAsync();
            if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
            const target = `${FileSystem.cacheDirectory}video-${Date.now()}.mp4`;
            const { uri } = await FileSystem.downloadAsync(videoUrl, target);
            await MediaLibrary.createAssetAsync(uri);
            h.success();
            Alert.alert("已保存", "成片进了系统相册。");
        } catch (e) {
            Alert.alert("下载失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, videoUrl]);

    return (
        <ScrollView style={styles.root} contentContainerStyle={{ padding: gap.lg, paddingBottom: 48, gap: gap.md }}>
            <Section title="视频创作台">
                <Field label="模型（通道 · 模型）">
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                        {models.map((option) => (
                            <Chip
                                key={option.value}
                                label={option.label}
                                active={modelOption?.value === option.value}
                                onPress={() => setSelectedModel(option.value)}
                            />
                        ))}
                    </ScrollView>
                </Field>
                <Field label="提示词">
                    <Input value={prompt} onChangeText={setPrompt} placeholder="描述镜头、主体、动作、光线" multiline style={styles.textarea} />
                </Field>
                <Field label="清晰度">
                    <View style={styles.chipRow}>
                        {SIZES.map((s) => (
                            <Chip key={s} label={s} active={size === s} onPress={() => setSize(s)} />
                        ))}
                    </View>
                </Field>
                <Field label="比例">
                    <View style={styles.chipRow}>
                        {RATIOS.map((r) => (
                            <Chip key={r} label={r} active={ratio === r} onPress={() => setRatio(r)} />
                        ))}
                    </View>
                </Field>
                <Field label="时长">
                    <View style={styles.chipRow}>
                        {DURATIONS.map((d) => (
                            <Chip key={d} label={`${d}s`} active={duration === d} onPress={() => setDuration(d)} />
                        ))}
                    </View>
                </Field>
            </Section>

            <Section title={`参考素材 · 图 ${image.length} / 视频 ${videos.length} / 音频 ${audios.length}`}>
                <View style={styles.chipRow}>
                    <Button title="＋ 参考图" variant="ghost" onPress={() => void pickImages()} />
                    <Button title="＋ 参考视频" variant="ghost" onPress={() => void pickVideos()} />
                    <Button title="＋ 参考音频" variant="ghost" onPress={() => void pickAudio()} />
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm, marginTop: gap.sm }}>
                    {image.map((uri, i) => (
                        <Pressable key={`i-${i}`} onPress={() => setImage((list) => list.filter((_, idx) => idx !== i))}>
                            <Image source={{ uri }} style={styles.thumb} />
                        </Pressable>
                    ))}
                    {videos.map((uri, i) => (
                        <Pressable
                            key={`v-${i}`}
                            onPress={() => setVideos((list) => list.filter((_, idx) => idx !== i))}
                            style={[styles.thumb, styles.thumbFile]}
                        >
                            <Text style={styles.thumbText}>视频 {i + 1}</Text>
                        </Pressable>
                    ))}
                    {audios.map((uri, i) => (
                        <Pressable
                            key={`a-${i}`}
                            onPress={() => setAudios((list) => list.filter((_, idx) => idx !== i))}
                            style={[styles.thumb, styles.thumbFile]}
                        >
                            <Text style={styles.thumbText}>音频 {i + 1}</Text>
                        </Pressable>
                    ))}
                </ScrollView>
                <Text style={styles.hint}>点缩略图删除。参考视频/音频会写进提示词说明，是否被模型接受取决于上游。</Text>
            </Section>

            <View style={{ flexDirection: "row", gap: gap.sm }}>
                <View style={{ flex: 1 }}>
                    <Button title={busy ? `生成中 ${phase}` : "生成视频"} onPress={() => void submit()} busy={busy} />
                </View>
                {busy ? (
                    <View style={{ width: 90 }}>
                        <Button title="停止" variant="danger" onPress={() => void cancel()} />
                    </View>
                ) : null}
            </View>

            {taskId ? <Text style={styles.meta}>任务 ID：{taskId}</Text> : null}

            {videoUrl ? (
                <Section title="成片">
                    <Player url={videoUrl} />
                    <Button title="下载到相册" onPress={() => void download()} />
                    <Text style={styles.meta} numberOfLines={2}>
                        {videoUrl}
                    </Text>
                </Section>
            ) : null}

            <Section title={`任务日志 · ${log.length}`}>
                {log.length ? (
                    log.map((line, i) => (
                        <Text key={i} style={[styles.logLine, i === 0 && { color: c.text }]}>
                            {line}
                        </Text>
                    ))
                ) : (
                    <Text style={styles.hint}>还没有任务</Text>
                )}
            </Section>
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    video: { width: "100%", aspectRatio: 16 / 9, borderRadius: radius.md, backgroundColor: c.canvasBg },
    textarea: { minHeight: 90, textAlignVertical: "top" },
    chipRow: { flexDirection: "row", gap: gap.sm, flexWrap: "wrap" },
    thumb: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: c.surfaceAlt },
    thumbFile: { alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.border },
    thumbText: { color: c.textDim, fontSize: 10 },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 17 },
    meta: { color: c.textFaint, fontSize: 10 },
    logLine: { color: c.textDim, fontSize: font.xs, lineHeight: 17 },
}));
