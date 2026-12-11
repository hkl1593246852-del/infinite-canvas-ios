import { useCallback, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as MediaLibrary from "expo-media-library";
import { ActivityIndicator, Alert, FlatList, Image, Pressable, ScrollView, Text, View } from "react-native";

import { generateImages } from "../lib/api";
import { fetchCatalog, pickImageModels, type Catalog } from "../lib/api-extra";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Empty, Field, Input, Section } from "../lib/ui";

type Job = { id: string; prompt: string };
type Result = {
    id: string;
    prompt: string;
    uri: string;
    model: string;
    size: string;
    category: string;
    createdAt: string;
};

const HISTORY_KEY = "infinite-canvas-ios-studio-history";
const SIZES = ["1024x1024", "1024x1536", "1536x1024"] as const;
const CONCURRENCY = 3;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export default function StudioScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [model, setModel] = useState("gpt-image-1");
    const [size, setSize] = useState<(typeof SIZES)[number]>("1024x1024");
    const [jobs, setJobs] = useState<Job[]>([{ id: uid(), prompt: "" }]);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState({ done: 0, total: 0 });
    const [history, setHistory] = useState<Result[]>([]);
    const [category, setCategory] = useState("");
    const [filter, setFilter] = useState<string>("");

    useEffect(() => {
        fetchCatalog(serverUrl)
            .then((res) => {
                setCatalog(res);
                const models = pickImageModels(res);
                if (models.length) setModel(models[0]);
            })
            .catch(() => undefined);
        AsyncStorage.getItem(HISTORY_KEY)
            .then((raw) => {
                if (raw) setHistory(JSON.parse(raw) as Result[]);
            })
            .catch(() => undefined);
    }, [serverUrl]);

    const persist = useCallback(async (next: Result[]) => {
        setHistory(next);
        await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(0, 200)));
    }, []);

    const models = useMemo(() => {
        const list = pickImageModels(catalog);
        return list.length ? list : [model];
    }, [catalog, model]);

    const filtered = useMemo(() => (filter ? history.filter((x) => x.category === filter) : history), [filter, history]);
    const categories = useMemo(() => Array.from(new Set(history.map((x) => x.category).filter(Boolean))), [history]);

    const run = useCallback(async () => {
        const valid = jobs.filter((j) => j.prompt.trim());
        if (!valid.length) {
            h.warn();
            Alert.alert("提示词是空的", "至少写一条提示词。");
            return;
        }
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        setBusy(true);
        setProgress({ done: 0, total: valid.length });
        const collected: Result[] = [];
        const queue = [...valid];

        const worker = async () => {
            for (;;) {
                const job = queue.shift();
                if (!job) return;
                try {
                    const items = await generateImages({
                        fitBaseUrl,
                        fitKey,
                        prompt: job.prompt.trim(),
                        model,
                        size,
                        n: 1,
                    });
                    for (const item of items) {
                        const uri = item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;
                        if (uri) {
                            collected.push({
                                id: uid(),
                                prompt: job.prompt.trim(),
                                uri,
                                model,
                                size,
                                category,
                                createdAt: new Date().toISOString(),
                            });
                        }
                    }
                } catch {
                    collected.push({
                        id: uid(),
                        prompt: `失败：${job.prompt.trim()}`,
                        uri: "",
                        model,
                        size,
                        category,
                        createdAt: new Date().toISOString(),
                    });
                }
                setProgress((prev) => ({ ...prev, done: prev.done + 1 }));
                h.soft();
            }
        };

        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, valid.length) }, () => worker()));
        setBusy(false);
        h.success();
        if (collected.length) await persist([...collected, ...history]);
    }, [category, fitBaseUrl, fitKey, h, history, jobs, model, persist, size]);

    const saveToAlbum = useCallback(
        async (uri: string) => {
            try {
                const perm = await MediaLibrary.requestPermissionsAsync();
                if (!perm.granted) return Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
                await MediaLibrary.createAssetAsync(uri);
                h.success();
                Alert.alert("已保存", "图片进了系统相册。");
            } catch (e) {
                Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [h],
    );

    return (
        <FlatList
            style={styles.root}
            data={filtered}
            keyExtractor={(item) => item.id}
            numColumns={2}
            columnWrapperStyle={{ gap: gap.md }}
            contentContainerStyle={{ padding: gap.lg, paddingBottom: 44, gap: gap.md }}
            ListHeaderComponent={
                <View style={{ gap: gap.md, marginBottom: gap.sm }}>
                    <Section title="批量任务">
                        {jobs.map((job, index) => (
                            <View key={job.id} style={styles.jobRow}>
                                <Input
                                    value={job.prompt}
                                    onChangeText={(v) => setJobs((list) => list.map((j) => (j.id === job.id ? { ...j, prompt: v } : j)))}
                                    placeholder={`提示词 ${index + 1}`}
                                    multiline
                                    style={styles.jobInput}
                                />
                                <Pressable
                                    onPress={() => {
                                        h.tap();
                                        setJobs((list) => (list.length > 1 ? list.filter((j) => j.id !== job.id) : list));
                                    }}
                                    hitSlop={8}
                                    style={styles.jobDel}
                                >
                                    <Text style={styles.jobDelText}>删</Text>
                                </Pressable>
                            </View>
                        ))}
                        <Button
                            title="＋ 加一条提示词"
                            variant="ghost"
                            onPress={() => setJobs((list) => [...list, { id: uid(), prompt: "" }])}
                        />
                    </Section>

                    <Section title="参数">
                        <Field label="模型">
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                                {models.map((m) => (
                                    <Chip key={m} label={m} active={model === m} onPress={() => setModel(m)} />
                                ))}
                            </ScrollView>
                        </Field>
                        <Field label="尺寸">
                            <View style={{ flexDirection: "row", gap: gap.sm }}>
                                {SIZES.map((s) => (
                                    <Chip key={s} label={s} active={size === s} onPress={() => setSize(s)} />
                                ))}
                            </View>
                        </Field>
                        <Field label="结果分类（可选）">
                            <Input value={category} onChangeText={setCategory} placeholder="例如：封面、海报" />
                        </Field>
                        <Button
                            title={busy ? `执行中 ${progress.done}/${progress.total}` : `开始执行（${jobs.filter((j) => j.prompt.trim()).length} 条，并发 ${CONCURRENCY}）`}
                            onPress={() => void run()}
                            busy={busy}
                        />
                        <Text style={styles.hint}>每条提示词出一张，结果按分类沉到下面的历史，点图存相册。</Text>
                    </Section>

                    <View style={styles.historyHead}>
                        <Text style={styles.historyTitle}>历史 · {filtered.length}</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                            <Chip label="全部" active={!filter} onPress={() => setFilter("")} />
                            {categories.map((cat) => (
                                <Chip key={cat} label={cat} active={filter === cat} onPress={() => setFilter(cat)} />
                            ))}
                        </ScrollView>
                    </View>
                </View>
            }
            ListEmptyComponent={busy ? <Empty title="正在生成…" /> : <Empty title="还没有结果" text="填好提示词，点开始执行。并发 3 条，跑完自动落历史。" />}
            renderItem={({ item }) => (
                <View style={{ flex: 1, gap: gap.xs }}>
                    {item.uri ? (
                        <Pressable onPress={() => void saveToAlbum(item.uri)}>
                            <Image source={{ uri: item.uri }} style={styles.resultImg} resizeMode="cover" />
                        </Pressable>
                    ) : (
                        <View style={[styles.resultImg, styles.resultFail]}>
                            <Text style={styles.failText}>生成失败</Text>
                        </View>
                    )}
                    <Text style={styles.resultPrompt} numberOfLines={2}>
                        {item.prompt}
                    </Text>
                    <Text style={styles.resultMeta}>
                        {item.model} · {item.category || "未分类"}
                    </Text>
                </View>
            )}
        />
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    jobRow: { flexDirection: "row", gap: gap.sm, alignItems: "flex-start" },
    jobInput: { flex: 1, minHeight: 56, textAlignVertical: "top" },
    jobDel: { paddingVertical: gap.md },
    jobDelText: { color: c.danger, fontSize: font.sm },
    hint: { color: c.textFaint, fontSize: font.xs },
    historyHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    historyTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    resultImg: { width: "100%", aspectRatio: 1, borderRadius: radius.md, backgroundColor: c.surfaceAlt },
    resultFail: {
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "rgba(220,68,70,0.5)",
    },
    failText: { color: c.danger, fontSize: font.xs },
    resultPrompt: { color: c.textDim, fontSize: font.xs },
    resultMeta: { color: c.textFaint, fontSize: 10 },
}));
