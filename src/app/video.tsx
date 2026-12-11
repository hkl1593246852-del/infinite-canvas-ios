import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";

import { fetchCatalog, pickVideoModels, pollVideo, submitVideo, type Catalog } from "../lib/api-extra";
import { useAppStore } from "../lib/store";
import { radius, makeStyles, useColors, gap, font } from "../lib/theme";
import { Button, Chip, Field, Input, Section } from "../lib/ui";

const SIZES = ["720p", "1080p"] as const;
const DURATIONS = ["5", "10"] as const;
const POLL_MS = 4000;
const MAX_POLLS = 90;

function Player({ url }: { url: string }) {
    const styles = useStyles();
    const c = useColors();
    const player = useVideoPlayer(url, (p) => {
        p.loop = true;
        p.play();
    });
    return <VideoView style={styles.video} player={player} nativeControls contentFit="contain" />;
}

export default function VideoScreen() {
    const styles = useStyles();
    const c = useColors();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [model, setModel] = useState("");
    const [prompt, setPrompt] = useState("");
    const [size, setSize] = useState<(typeof SIZES)[number]>("720p");
    const [duration, setDuration] = useState<(typeof DURATIONS)[number]>("5");
    const [image, setImage] = useState("");
    const [busy, setBusy] = useState(false);
    const [phase, setPhase] = useState("");
    const [videoUrl, setVideoUrl] = useState<string | null>(null);
    const [taskId, setTaskId] = useState<string | null>(null);
    const [log, setLog] = useState<string[]>([]);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        fetchCatalog(serverUrl)
            .then((c) => {
                setCatalog(c);
                const models = pickVideoModels(c);
                if (models.length) setModel(models[0]);
            })
            .catch(() => undefined);
        return () => {
            if (timer.current) clearTimeout(timer.current);
        };
    }, [serverUrl]);

    const models = useMemo(() => {
        const list = pickVideoModels(catalog);
        return list.length ? list : ["(未从服务器拿到视频模型)"];
    }, [catalog]);

    const append = useCallback((line: string) => {
        setLog((l) => [`${new Date().toLocaleTimeString()} ${line}`, ...l].slice(0, 30));
    }, []);

    const poll = useCallback(
        async (id: string, tries = 0) => {
            if (tries >= MAX_POLLS) {
                setBusy(false);
                setPhase("");
                append("轮询超时，任务可能还在跑，稍后重试");
                return;
            }
            try {
                const task = await pollVideo({ fitBaseUrl, fitKey, id, model });
                const status = String(task.status ?? "");
                const progress = typeof task.progress === "number" ? `${Math.round(task.progress)}%` : "";
                setPhase(`${status} ${progress}`.trim());
                append(`状态 ${status} ${progress}`);
                if (status === "completed" || status === "succeeded" || status === "success") {
                    const url = (task.video_url as string) || (task.url as string);
                    if (url) {
                        setVideoUrl(url);
                        append("完成，开始播放");
                    } else {
                        append("完成，但没拿到播放地址");
                    }
                    setBusy(false);
                    return;
                }
                if (status === "failed" || status === "error" || status === "cancelled") {
                    setBusy(false);
                    append(`失败：${task.error ?? task.message ?? "未知"}`);
                    return;
                }
            } catch (e) {
                append(`轮询出错：${e instanceof Error ? e.message : "未知"}`);
            }
            timer.current = setTimeout(() => void poll(id, tries + 1), POLL_MS);
        },
        [append, fitBaseUrl, fitKey, model],
    );

    const submit = useCallback(async () => {
        if (!prompt.trim()) {
            Alert.alert("提示词是空的", "写一段视频描述。");
            return;
        }
        if (!fitKey) {
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        setBusy(true);
        setVideoUrl(null);
        setPhase("提交中");
        append(`提交 ${model}`);
        try {
            const res = await submitVideo({
                fitBaseUrl,
                fitKey,
                model,
                prompt: prompt.trim(),
                size,
                duration,
                image: image.trim() || undefined,
            });
            const id = String(res.id ?? res.task_id ?? "");
            if (!id) throw new Error(`没拿到任务 id：${JSON.stringify(res).slice(0, 120)}`);
            setTaskId(id);
            append(`任务 ${id}`);
            void poll(id);
        } catch (e) {
            setBusy(false);
            setPhase("");
            append(`提交失败：${e instanceof Error ? e.message : "未知"}`);
            Alert.alert("提交失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [append, duration, fitBaseUrl, fitKey, image, model, poll, prompt, size]);

    return (
        <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 14, paddingBottom: 48, gap: 12 }}>
            <Section title="视频创作台">
                <Field label="模型">
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        {models.map((m) => (
                            <Chip key={m} label={m} active={model === m} onPress={() => setModel(m)} />
                        ))}
                    </ScrollView>
                </Field>
                <Field label="提示词">
                    <Input
                        value={prompt}
                        onChangeText={setPrompt}
                        placeholder="描述镜头、主体、动作、光线"
                        multiline
                        style={{ minHeight: 90, textAlignVertical: "top" }}
                    />
                </Field>
                <Field label="分辨率">
                    <View style={{ flexDirection: "row", gap: 8 }}>
                        {SIZES.map((s) => (
                            <Chip key={s} label={s} active={size === s} onPress={() => setSize(s)} />
                        ))}
                    </View>
                </Field>
                <Field label="时长（秒）">
                    <View style={{ flexDirection: "row", gap: 8 }}>
                        {DURATIONS.map((d) => (
                            <Chip key={d} label={`${d}s`} active={duration === d} onPress={() => setDuration(d)} />
                        ))}
                    </View>
                </Field>
                <Field label="首帧图（可选，填图片地址）">
                    <Input value={image} onChangeText={setImage} placeholder="https://… 或 data:image/png;base64,…" autoCapitalize="none" />
                </Field>
                <Button title={busy ? `生成中 ${phase}` : "生成视频"} onPress={() => void submit()} busy={busy} />
                {taskId ? <Text style={{ color: c.textFaint, fontSize: 11 }}>任务 ID：{taskId}</Text> : null}
            </Section>

            {videoUrl ? (
                <Section title="成片">
                    <Player url={videoUrl} />
                </Section>
            ) : null}

            <Section title={`任务日志 · ${log.length}`}>
                {log.length ? (
                    log.map((line, i) => (
                        <Text key={i} style={{ color: i === 0 ? c.text : c.textDim, fontSize: 11, lineHeight: 17 }}>
                            {line}
                        </Text>
                    ))
                ) : (
                    <Text style={{ color: c.textFaint, fontSize: 12 }}>还没有任务</Text>
                )}
            </Section>
        </ScrollView>
    );
}

const useStyles = makeStyles((c) => ({
    video: { width: "100%", aspectRatio: 16 / 9, borderRadius: radius.md, backgroundColor: "#000" },
}));
