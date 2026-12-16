import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as MediaLibrary from "expo-media-library";
import { Image as ExpoImage } from "expo-image";
import { FlashList } from "@shopify/flash-list";
import {
    Alert,
    RefreshControl,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from "react-native";

import { apiRequest } from "../lib/api";
import {
    fetchAssets,
    fetchMyAssets,
    fetchPrompts,
    normalizeMyAsset,
    toStoredMyAsset,
    type AssetLibraryItem,
    type MyAsset,
    type PromptItem,
} from "../lib/api-extra";
import { listCanvasProjects, saveCanvasProject } from "../lib/api";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { radius, makeStyles, useColors, gap, font } from "../lib/theme";
import { Button, Chip, Empty, Input, Loading } from "../lib/ui";

type Tab = "prompts" | "library" | "mine";

const TABS: { key: Tab; label: string }[] = [
    { key: "prompts", label: "提示词库" },
    { key: "library", label: "素材库" },
    { key: "mine", label: "我的素材" },
];

export default function LibraryScreen() {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);

    const routeParams = useLocalSearchParams<{ tab?: string; canvasId?: string }>();
    const initialTab: Tab = routeParams.tab === "library" || routeParams.tab === "mine" ? routeParams.tab : "prompts";
    const [tab, setTab] = useState<Tab>(initialTab);
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState<string>("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [prompts, setPrompts] = useState<PromptItem[]>([]);
    const [promptTags, setPromptTags] = useState<string[]>([]);
    const [promptCats, setPromptCats] = useState<string[]>([]);
    const [assets, setAssets] = useState<AssetLibraryItem[]>([]);
    const [assetCats, setAssetCats] = useState<string[]>([]);
    const [assetTags, setAssetTags] = useState<string[]>([]);
    const [mine, setMine] = useState<MyAsset[]>([]);
    const [detail, setDetail] = useState<PromptItem | AssetLibraryItem | null>(null);
    const [tag, setTag] = useState("");
    const [page, setPage] = useState(1);
    const [hasMore, setHasMore] = useState(false);

    const PAGE_SIZE = 24;

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            if (tab === "prompts") {
                const res = await fetchPrompts(serverUrl, { keyword, category: category || undefined, tag: tag ? [tag] : undefined, page: page, pageSize: PAGE_SIZE });
                setPrompts((prev) => (page === 1 ? res.items ?? [] : [...prev, ...(res.items ?? [])]));
                setPromptTags(res.tags ?? []);
                setPromptCats(res.categories ?? []);
                setHasMore((res.items ?? []).length >= PAGE_SIZE);
            } else if (tab === "library") {
                const res = await fetchAssets(serverUrl, { keyword, category: category || undefined, tag: tag ? [tag] : undefined, page: page, pageSize: PAGE_SIZE });
                setAssets((prev) => (page === 1 ? res.items ?? [] : [...prev, ...(res.items ?? [])]));
                setAssetCats(res.categories ?? []);
                setAssetTags(res.tags ?? []);
                setHasMore((res.items ?? []).length >= PAGE_SIZE);
            } else {
                if (!token) throw new Error("我的素材需要登录");
                const res = await fetchMyAssets(serverUrl, token);
                setMine((res.assets ?? []).map(normalizeMyAsset));
                setHasMore(false);
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "加载失败");
        } finally {
            setLoading(false);
        }
    }, [category, keyword, page, serverUrl, tab, tag, token]);

    useEffect(() => {
        const timer = setTimeout(() => void load(), 0);
        return () => clearTimeout(timer);
    }, [load]);

    const cats = tab === "prompts" ? promptCats : tab === "library" ? assetCats : [];
    const tags = tab === "prompts" ? promptTags : tab === "library" ? assetTags : [];

    const appendToCanvas = useCallback(
        async (
            project: { id: string; title: string; nodes?: unknown[]; connections?: unknown[]; updatedAt?: string },
            payload: { kind: "text" | "image"; title: string; text?: string; uri?: string },
        ) => {
            if (!token) {
                Alert.alert("先登录", "插入画布需要登录账号。");
                return;
            }
            try {
                const nodes = (project.nodes ?? []) as unknown[];
                const spot = { x: 32 + (nodes.length % 4) * 178, y: 56 + Math.floor(nodes.length / 4) * 190 };
                const node =
                    payload.kind === "image"
                        ? {
                              id: `image-${Date.now().toString(36)}`,
                              type: "image",
                              title: payload.title.slice(0, 20),
                              position: spot,
                              width: 150,
                              height: 168,
                              metadata: { status: "success", references: [payload.uri], source: "library" },
                          }
                        : {
                              id: `text-${Date.now().toString(36)}`,
                              type: "text",
                              title: payload.title.slice(0, 20),
                              position: spot,
                              width: 220,
                              height: 110,
                              metadata: { status: "idle", content: payload.text ?? "" },
                          };
                await saveCanvasProject(serverUrl, token, {
                    ...project,
                    nodes: [...nodes, node],
                    updatedAt: new Date().toISOString(),
                } as never);
                Alert.alert("已插入", `插到「${project.title || "未命名画布"}」，回画布就能看到。`);
            } catch (e) {
                Alert.alert("插入失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [serverUrl, token],
    );

    const pickCanvasThenInsert = useCallback(
        async (payload: { kind: "text" | "image"; title: string; text?: string; uri?: string }) => {
            if (!token) {
                Alert.alert("先登录", "插入画布需要登录账号。");
                return;
            }
            try {
                const list = await listCanvasProjects(serverUrl, token);
                if (!list.length) {
                    Alert.alert("还没有画布", "先回首页点「新建画布」，再回来插入。");
                    return;
                }
                const targetCanvasId = typeof routeParams.canvasId === "string" ? routeParams.canvasId : "";
                if (targetCanvasId) {
                    const target = list.find((p) => p.id === targetCanvasId);
                    if (target) {
                        await appendToCanvas(target, payload);
                        return;
                    }
                }
                const options = list.slice(0, 4);
                Alert.alert(
                    "插入到哪张画布",
                    payload.title.slice(0, 60),
                    [
                        ...options.map((p) => ({
                            text: p.title || "未命名画布",
                            onPress: () => void appendToCanvas(p, payload),
                        })),
                        { text: "取消", style: "cancel" as const },
                    ],
                );
            } catch (e) {
                Alert.alert("读取画布失败", e instanceof Error ? e.message : "未知错误");
            }
        },
        [appendToCanvas, routeParams.canvasId, serverUrl, token],
    );

    /** 我的素材：整表提交（与网页端同一接口） */
    const saveMyAssetList = useCallback(
        async (next: MyAsset[]) => {
            if (!token) throw new Error("先登录");
            await apiRequest(serverUrl, "/api/v1/user-data/assets", {
                method: "POST",
                body: { data: { assets: next.map(toStoredMyAsset) } },
                token,
                timeoutMs: 40000,
            });
            setMine(next);
            h.success();
        },
        [h, serverUrl, token],
    );

    const editMyAsset = useCallback(
        (asset: MyAsset) => {
            Alert.prompt?.("编辑标题", asset.title ?? "", (text) => {
                if (!text?.trim()) return;
                void saveMyAssetList(mine.map((x) => (x.id === asset.id ? { ...x, title: text.trim() } : x))).catch((e) =>
                    Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误"),
                );
            });
        },
        [mine, saveMyAssetList],
    );

    const deleteMyAsset = useCallback(
        (asset: MyAsset) => {
            Alert.alert("删除素材", asset.title ?? "这条素材", [
                { text: "取消", style: "cancel" },
                {
                    text: "删除",
                    style: "destructive",
                    onPress: () =>
                        void saveMyAssetList(mine.filter((x) => x.id !== asset.id)).catch((e) =>
                            Alert.alert("删除失败", e instanceof Error ? e.message : "未知错误"),
                        ),
                },
            ]);
        },
        [mine, saveMyAssetList],
    );

    const addTextAsset = useCallback(
        () => {
            Alert.prompt?.("新建文本素材", "标题", (title) => {
                if (!title?.trim()) return;
                const now = new Date().toISOString();
                const next: MyAsset[] = [
                    {
                        id: `asset-${Date.now().toString(36)}`,
                        title: title.trim(),
                        kind: "text",
                        data: { content: "" },
                        tags: [],
                        category: "手动",
                        createdAt: now,
                    },
                    ...mine,
                ];
                void saveMyAssetList(next).catch((e) => Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误"));
            });
        },
        [mine, saveMyAssetList],
    );
    const copy = useCallback(async (text: string, label: string) => {
        await Clipboard.setStringAsync(text);
        Alert.alert("已复制", `${label}已复制到剪贴板。`);
    }, []);

    const saveToAlbum = useCallback(async (url: string) => {
        try {
            const perm = await MediaLibrary.requestPermissionsAsync();
            if (!perm.granted) {
                Alert.alert("没有相册权限", "去系统设置里给无限画布打开照片权限。");
                return;
            }
            const asset = await MediaLibrary.createAssetAsync(url);
            await MediaLibrary.createAlbumAsync("无限画布", asset, false).catch(() => undefined);
            Alert.alert("已保存", "图片已存进相册的「无限画布」相册。");
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        }
    }, []);

    const data = useMemo(() => {
        if (tab === "prompts") return prompts;
        if (tab === "library") return assets;
        return mine;
    }, [assets, mine, prompts, tab]);

    return (
        <View style={styles.root}>
            <View style={styles.tabs}>
                {TABS.map((t) => (
                    <Pressable
                        key={t.key}
                        onPress={() => {
                            setTab(t.key);
                            setCategory("");
                            setKeyword("");
                        }}
                        style={[styles.tab, tab === t.key && styles.tabActive]}
                    >
                        <Text style={[styles.tabText, tab === t.key && styles.tabTextActive]}>{t.label}</Text>
                    </Pressable>
                ))}
            </View>

            <View style={styles.searchRow}>
                <Input
                    value={keyword}
                    onChangeText={setKeyword}
                    placeholder={tab === "prompts" ? "搜索提示词标题、内容" : "搜索素材标题、标签"}
                    returnKeyType="search"
                    onSubmitEditing={() => void load()}
                    style={{ flex: 1 }}
                />
                <Button title="搜" onPress={() => void load()} />
            </View>

            {tab === "mine" ? (
                <View style={{ flexDirection: "row", gap: gap.sm, paddingHorizontal: 12, paddingBottom: 6 }}>
                    <Chip label="＋ 新建文本素材" onPress={addTextAsset} />
                    <Chip label="刷新" onPress={() => void load()} />
                </View>
            ) : null}

            {cats.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
                    <Chip label="全部" active={!category} onPress={() => { setCategory(""); setPage(1); }} />
                    {cats.map((c) => (
                        <Chip key={c} label={c} active={category === c} onPress={() => { setCategory(c); setPage(1); }} />
                    ))}
                </ScrollView>
            ) : null}

            {tags.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
                    <Chip label="全部标签" active={!tag} onPress={() => { setTag(""); setPage(1); }} />
                    {tags.slice(0, 40).map((t) => (
                        <Chip key={t} label={t} active={tag === t} onPress={() => { setTag(tag === t ? "" : t); setPage(1); }} />
                    ))}
                </ScrollView>
            ) : null}

            {error ? (
                <Pressable style={styles.errorBar} onPress={() => void load()}>
                    <Text style={styles.errorText}>{error}　点按重试</Text>
                </Pressable>
            ) : null}

            <FlashList
                data={data as (PromptItem | AssetLibraryItem | MyAsset)[]}
                keyExtractor={(item, index) => `${(item as { id?: string }).id ?? index}`}
                contentContainerStyle={{ padding: 14, paddingBottom: 40, gap: 10 }}
                refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { setPage(1); void load(); }} tintColor={c.textDim} />}
                onEndReachedThreshold={0.4}
                onEndReached={() => {
                    if (hasMore && !loading) setPage((p) => p + 1);
                }}
                ListFooterComponent={
                    hasMore ? (
                        <Pressable style={{ paddingVertical: 18, alignItems: "center" }} onPress={() => setPage((p) => p + 1)}>
                            <Text style={{ color: c.textDim, fontSize: 13 }}>{loading ? "加载中…" : "加载更多"}</Text>
                        </Pressable>
                    ) : null
                }
                ListEmptyComponent={loading ? <Loading text="加载中…" /> : <Empty title="这里还是空的" text={tab === "mine" ? "网页端收藏的素材会出现在这里。" : "后台同步提示词 / 素材后这里就有内容。"} />}
                renderItem={({ item }) => {
                    const anyItem = item as PromptItem & AssetLibraryItem & MyAsset;
                    const mineAsset = tab === "mine" ? item as MyAsset : null;
                    const cover = anyItem.coverUrl || anyItem.url || mineAsset?.data?.dataUrl || mineAsset?.data?.url || "";
                    const kind = mineAsset?.kind ?? anyItem.type;
                    const isImage = kind === "image" && !!cover;
                    const text = anyItem.prompt || mineAsset?.data?.content || anyItem.content || anyItem.description || "";
                    return (
                        <Pressable
                            style={styles.card}
                            onLongPress={() => {
                                if (tab !== "mine") return;
                                const asset = item as MyAsset;
                                Alert.alert(asset.title ?? "素材", "", [
                                    { text: "取消", style: "cancel" },
                                    { text: "编辑标题", onPress: () => editMyAsset(asset) },
                                    { text: "删除", style: "destructive", onPress: () => deleteMyAsset(asset) },
                                ]);
                            }}
                            onPress={() => {
                                if (anyItem.prompt) setDetail(item as PromptItem);
                                else if (tab === "library") setDetail(item as AssetLibraryItem);
                                else if (text) void copy(text, "内容");
                                else if (cover) void saveToAlbum(cover);
                            }}
                        >
                            {isImage ? <ExpoImage source={{ uri: cover }} style={styles.cover} contentFit="cover" cachePolicy="memory-disk" /> : null}
                            <View style={{ flex: 1, gap: 4 }}>
                                <Text style={styles.cardTitle} numberOfLines={2}>
                                    {anyItem.title || (anyItem as { name?: string }).name || "未命名"}
                                </Text>
                                {text ? (
                                    <Text style={styles.cardBody} numberOfLines={3}>
                                        {text}
                                    </Text>
                                ) : null}
                                <View style={styles.cardMetaRow}>
                                    {(anyItem.tags ?? []).slice(0, 3).map((t) => (
                                        <Text key={t} style={styles.tag}>
                                            #{t}
                                        </Text>
                                    ))}
                                    {anyItem.category ? <Text style={styles.tag}>{anyItem.category}</Text> : null}
                                </View>
                            </View>
                            <View style={styles.cardActions}>
                                {text ? (
                                    <Pressable onPress={() => void copy(text, "内容")} hitSlop={6}>
                                        <Text style={styles.action}>复制</Text>
                                    </Pressable>
                                ) : null}
                                {isImage ? (
                                    <Pressable onPress={() => void saveToAlbum(cover)} hitSlop={6}>
                                        <Text style={styles.action}>存相册</Text>
                                    </Pressable>
                                ) : null}
                                <Pressable
                                    onPress={() =>
                                        void pickCanvasThenInsert({
                                            kind: isImage ? "image" : "text",
                                            title: anyItem.title || (anyItem as { name?: string }).name || "素材",
                                            text,
                                            uri: cover || undefined,
                                        })
                                    }
                                    hitSlop={6}
                                >
                                    <Text style={styles.action}>插入</Text>
                                </Pressable>
                            </View>
                        </Pressable>
                    );
                }}
            />

            <Modal visible={!!detail} animationType="slide" onRequestClose={() => setDetail(null)}>
                <View style={styles.modal}>
                    <View style={styles.modalHead}>
                        <Text style={styles.modalTitle} numberOfLines={2}>
                            {detail?.title}
                        </Text>
                        <Pressable onPress={() => setDetail(null)} hitSlop={8}>
                            <Text style={styles.action}>关闭</Text>
                        </Pressable>
                    </View>
                    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
                        {detail?.coverUrl ? <ExpoImage source={{ uri: detail.coverUrl }} style={styles.bigCover} contentFit="cover" cachePolicy="memory-disk" /> : null}
                        {detail && "prompt" in detail ? (
                            <Text style={styles.detailText}>{detail.prompt}</Text>
                        ) : detail ? (
                            <>
                                <Text style={styles.tag}>{detail.type}　{detail.category}</Text>
                                {detail.description ? <Text style={styles.detailText}>{detail.description}</Text> : null}
                                {detail.content ? <Text style={styles.detailText}>{detail.content}</Text> : null}
                                {detail.url ? <Text selectable style={styles.tag}>{detail.url}</Text> : null}
                                <View style={styles.cardMetaRow}>
                                    {detail.tags.map((tag) => <Text key={tag} style={styles.tag}>#{tag}</Text>)}
                                </View>
                                <Text style={styles.tag}>创建于 {detail.createdAt}</Text>
                                <Text style={styles.tag}>更新于 {detail.updatedAt}</Text>
                            </>
                        ) : null}
                    </ScrollView>
                    <View style={{ padding: 16, gap: 10 }}>
                        {detail ? (
                            <Button
                                title={"prompt" in detail ? "复制提示词" : "复制内容"}
                                onPress={() => detail && void copy("prompt" in detail ? detail.prompt : detail.content || detail.description, "内容")}
                            />
                        ) : null}
                        {detail?.coverUrl ? (
                            <Button title="封面存相册" variant="ghost" onPress={() => detail && void saveToAlbum(detail.coverUrl)} />
                        ) : null}
                        {detail && "prompt" in detail === false && detail.url ? (
                            <Button title="复制素材地址" variant="ghost" onPress={() => void copy(detail.url, "素材地址")} />
                        ) : null}
                    </View>
                </View>
            </Modal>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    tabs: { flexDirection: "row", gap: 8, padding: 12, paddingBottom: 6 },
    tab: {
        flex: 1,
        paddingVertical: 9,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        backgroundColor: c.surface,
        alignItems: "center",
    },
    tabActive: { backgroundColor: c.accentSoft, borderColor: c.accent },
    tabText: { color: c.textDim, fontSize: 13, fontWeight: "600" },
    tabTextActive: { color: c.accent },
    searchRow: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingBottom: 6 },
    catRow: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
    errorBar: { marginHorizontal: 12, marginBottom: 6, padding: 10, borderRadius: radius.sm, backgroundColor: "rgba(220,68,70,0.12)" },
    errorText: { color: c.danger, fontSize: 12 },
    card: {
        flexDirection: "row",
        gap: 12,
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        padding: 12,
    },
    cover: { width: 76, height: 76, borderRadius: radius.sm, backgroundColor: c.surfaceAlt },
    cardTitle: { color: c.text, fontSize: 14, fontWeight: "600" },
    cardBody: { color: c.textDim, fontSize: 12, lineHeight: 17 },
    cardMetaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    tag: { color: c.textFaint, fontSize: 11 },
    cardActions: { justifyContent: "center", gap: 10 },
    action: { color: c.accent, fontSize: 13, fontWeight: "600" },
    modal: { flex: 1, backgroundColor: c.bg, paddingTop: 48 },
    modalHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingHorizontal: 16,
        paddingBottom: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: c.borderSoft,
    },
    modalTitle: { color: c.text, fontSize: 16, fontWeight: "700", flex: 1 },
    bigCover: { width: "100%", aspectRatio: 1, borderRadius: radius.md, backgroundColor: c.surfaceAlt },
    detailText: { color: c.text, fontSize: 14, lineHeight: 22 },
}));
