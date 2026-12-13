import { useCallback, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as MediaLibrary from "expo-media-library";
import { ActivityIndicator, Alert, FlatList, Image, Pressable, ScrollView, Text, View } from "react-native";

import { generateImages } from "../lib/api";
import { fetchCatalog, pickImageModels, type Catalog } from "../lib/api-extra";
import { useHaptics } from "../lib/haptics";
import { pickImageDataUrl } from "../lib/image-ops";
import { useAppStore, useCatalogEndpoints, useImageBase, useImageKey } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Empty, Field, Input, Section } from "../lib/ui";

type Job = { id: string; prompt: string };
type Result = {
    id: string;
    prompt: string;
    uri: string;
    model: string;
    size: string;
    quality: string;
    category: string;
    createdAt: string;
    error?: string;
};

const HISTORY_KEY = "infinite-canvas-ios-studio-history";
const SIZES = [
    { label: "1:1", value: "1024x1024" },
    { label: "3:4", value: "1024x1536" },
    { label: "4:3", value: "1536x1024" },
    { label: "16:9", value: "1536x1024" },
    { label: "9:16", value: "1024x1536" },
    { label: "2:1", value: "1536x768" },
    { label: "2K", value: "2048x2048" },
] as const;
const QUALITIES = ["auto", "high", "medium", "low"] as const;
const CONCURRENCY = 3;
const MAX_REFS = 4;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export default function StudioScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const fitBaseUrl = useImageBase();
    const fitKey = useImageKey();
    const catalogEndpoints = useCatalogEndpoints();
    const customModels = useAppStore((s) => s.customModels);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [model, setModel] = useState("gpt-image-1");
    const [size, setSize] = useState<string>("1024x1024");
    const [quality, setQuality] = useState<string>("auto");
    const [jobs, setJobs] = useState<Job[]>([{ id: uid(), prompt: "" }]);
    const [refs, setRefs] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState({ done: 0, total: 0 });
    const [history, setHistory] = useState<Result[]>([]);
    const [category, setCategory] = useState("");
    const [filter, setFilter] = useState<string>("");
    const [detail, setDetail] = useState<Result | null>(null);

    useEffect(() => {
        fetchCatalog(catalogEndpoints)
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
    }, [fitBaseUrl, fitKey]);

    const persist = useCallback(async (next: Result[]) => {
        setHistory(next);
        await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next.slice(0, 200)));
    }, []);

    const models = useMemo(() => {
        const list = pickImageModels(catalog);
        const manual = customModels.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
        const merged = [...new Set([...list, ...manual])];
        return merged.length ? merged : [model];
    }, [catalog, customModels, model]);

    const filtered = useMemo(() => (filter ? history.filter((x) => x.category === filter) : history), [filter, history]);
    const categories = useMemo(() => Array.from(new Set(history.map((x) => x.category).filter(Boolean))), [history]);

    const addRef = useCallback(async () => {
        if (refs.length >= MAX_REFS) {
            Alert.alert("参考图上限", `最多 ${MAX_REFS} 张。`);
            return;
        }
        const uri = await pickImageDataUrl();
        if (uri) {
            setRefs((list) => [...list, uri]);
            h.tap();
        }
    }, [h, refs.length]);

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
                        quality,
                        n: 1,
                        imageUris: refs.length ? refs : undefined,
                    });
                    if (!items.length) throw new Error("接口没返回图片");
                    for (const item of items) {
                        const uri = item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;
                        if (uri) {
                            collected.push({
                                id: uid(),
                                prompt: job.prompt.trim(),
                                uri,
                                model,
                                size,
                                quality,
                                category,
                                createdAt: new Date().toISOString(),
                            });
                        }
                    }
                } catch (e) {
                    collected.push({
                        id: uid(),
                        prompt: job.prompt.trim(),
                        uri: "",
                        model,
                        size,
                        quality,
                        category,
                        createdAt: new Date().toISOString(),
                        error: e instanceof Error ? e.message : "未知错误",
                    });
                }
                setProgress((prev) => ({ ...prev, done: prev.done + 1 }));
                h.soft();
            }
        };

        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, valid.length) }, () => worker()));
        setBusy(false);
        const failed = collected.filter((x) => x.error).length;
        failed ? h.warn() : h.success();
        if (collected.length) await persist([...collected, ...history]);
    }, [category, fitBaseUrl, fitKey, h, history, jobs, model, persist, quality, refs, size]);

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

    const refillFromHistory = useCallback(
        (item: Result) => {
            setJobs((list) => {
                const first = list[0];
                if (first) return [{ ...first, prompt: item.prompt }, ...list.slice(1)];
                return [{ id: uid(), prompt: item.prompt }];
            });
            setModel(item.model);
            setSize(item.size);
            setQuality(item.quality);
            setDetail(null);
            h.success();
            Alert.alert("已回填", "提示词与参数已填回上面的表单。");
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
                        <Button title="＋ 加一条提示词" variant="ghost" onPress={() => setJobs((list) => [...list, { id: uid(), prompt: "" }])} />
                    </Section>

                    <Section title={`参考图 · ${refs.length}/${MAX_REFS}`}>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                            <Pressable style={styles.refAdd} onPress={() => void addRef()}>
                                <Text style={styles.refAddText}>＋</Text>
                            </Pressable>
                            {refs.map((uri, i) => (
                                <Pressable
                                    key={`${uri.slice(-16)}-${i}`}
                                    onPress={() => {
                                        h.warn();
                                        setRefs((list) => list.filter((_, idx) => idx !== i));
                                    }}
                                >
                                    <Image source={{ uri }} style={styles.refImg} />
                                </Pressable>
                            ))}
                        </ScrollView>
                        <Text style={styles.hint}>有参考图时走图生图（/v1/images/edits），点缩略图删除。</Text>
                    </Section>

                    <Section title="参数">
                        <Field label="模型">
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                                {models.map((m) => (
                                    <Chip key={m} label={m} active={model === m} onPress={() => setModel(m)} />
                                ))}
                            </ScrollView>
                        </Field>
                        <Field label="尺寸 / 比例">
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm }}>
                                {SIZES.map((s) => (
                                    <Chip key={s.label} label={`${s.label}`} active={size === s.value && s.label !== "16:9" && s.label !== "9:16" ? true : size === s.value && (s.label === "16:9" || s.label === "9:16")} onPress={() => setSize(s.value)} />
                                ))}
                            </ScrollView>
                        </Field>
                        <Field label="质量">
                            <View style={{ flexDirection: "row", gap: gap.sm }}>
                                {QUALITIES.map((q) => (
                                    <Chip key={q} label={q} active={quality === q} onPress={() => setQuality(q)} />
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
                    <Pressable onPress={() => (item.uri ? void saveToAlbum(item.uri) : setDetail(item))}>
                        {item.uri ? (
                            <Image source={{ uri: item.uri }} style={styles.resultImg} resizeMode="cover" />
                        ) : (
                            <View style={[styles.resultImg, styles.resultFail]}>
                                <Text style={styles.failText}>失败</Text>
                                <Text style={styles.failDetail} numberOfLines={3}>
                                    {item.error ?? "未知原因"}
                                </Text>
                            </View>
                        )}
                    </Pressable>
                    <Pressable onPress={() => setDetail(item)}>
                        <Text style={styles.resultPrompt} numberOfLines={2}>
                            {item.prompt}
                        </Text>
                    </Pressable>
                    <Text style={styles.resultMeta}>
                        {item.model} · {item.size} · {item.quality} · {item.category || "未分类"}
                    </Text>
                </View>
            )}
            ListFooterComponent={
                detail ? (
                    <View style={styles.detailCard}>
                        <Text style={styles.detailTitle}>详情</Text>
                        <Text style={styles.detailLine}>提示词：{detail.prompt}</Text>
                        <Text style={styles.detailLine}>
                            模型 {detail.model} · {detail.size} · {detail.quality}
                        </Text>
                        {detail.error ? <Text style={[styles.detailLine, { color: c.danger }]}>错误：{detail.error}</Text> : null}
                        <View style={{ flexDirection: "row", gap: gap.sm, marginTop: gap.sm }}>
                            <Button title="回填参数" onPress={() => refillFromHistory(detail)} />
                            <Button title="关闭" variant="ghost" onPress={() => setDetail(null)} />
                        </View>
                    </View>
                ) : null
            }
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
    refAdd: {
        width: 64,
        height: 64,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
    },
    refAddText: { color: c.textDim, fontSize: 20 },
    refImg: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: c.surfaceAlt },
    historyHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    historyTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    resultImg: { width: "100%", aspectRatio: 1, borderRadius: radius.md, backgroundColor: c.surfaceAlt },
    resultFail: { alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(220,68,70,0.5)", padding: 8, gap: 4 },
    failText: { color: c.danger, fontSize: font.sm, fontWeight: "700" },
    failDetail: { color: c.textFaint, fontSize: 10, textAlign: "center" },
    resultPrompt: { color: c.textDim, fontSize: font.xs },
    resultMeta: { color: c.textFaint, fontSize: 10 },
    detailCard: {
        marginTop: gap.lg,
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        padding: gap.lg,
        gap: gap.xs,
    },
    detailTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    detailLine: { color: c.textDim, fontSize: font.sm, lineHeight: 19 },
}));
