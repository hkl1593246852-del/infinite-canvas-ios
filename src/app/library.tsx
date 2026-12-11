import { useCallback, useEffect, useMemo, useState } from "react";
import * as Clipboard from "expo-clipboard";
import * as MediaLibrary from "expo-media-library";
import {
    Alert,
    FlatList,
    Image,
    Modal,
    Pressable,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from "react-native";

import {
    fetchAssets,
    fetchMyAssets,
    fetchPrompts,
    type AssetLibraryItem,
    type MyAsset,
    type PromptItem,
} from "../lib/api-extra";
import { useAppStore } from "../lib/store";
import { colors, radius } from "../lib/theme";
import { Button, Chip, Empty, Input, Loading } from "../lib/ui";

type Tab = "prompts" | "library" | "mine";

const TABS: { key: Tab; label: string }[] = [
    { key: "prompts", label: "提示词库" },
    { key: "library", label: "素材库" },
    { key: "mine", label: "我的素材" },
];

export default function LibraryScreen() {
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);

    const [tab, setTab] = useState<Tab>("prompts");
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState<string>("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [prompts, setPrompts] = useState<PromptItem[]>([]);
    const [promptTags, setPromptTags] = useState<string[]>([]);
    const [promptCats, setPromptCats] = useState<string[]>([]);
    const [assets, setAssets] = useState<AssetLibraryItem[]>([]);
    const [assetCats, setAssetCats] = useState<string[]>([]);
    const [mine, setMine] = useState<MyAsset[]>([]);
    const [detail, setDetail] = useState<PromptItem | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            if (tab === "prompts") {
                const res = await fetchPrompts(serverUrl, { keyword, category: category || undefined, pageSize: 40 });
                setPrompts(res.items ?? []);
                setPromptTags(res.tags ?? []);
                setPromptCats(res.categories ?? []);
            } else if (tab === "library") {
                const res = await fetchAssets(serverUrl, { keyword, category: category || undefined, pageSize: 40 });
                setAssets(res.items ?? []);
                setAssetCats(res.categories ?? []);
            } else {
                if (!token) throw new Error("我的素材需要登录");
                const res = await fetchMyAssets(serverUrl, token);
                setMine(res.assets ?? []);
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "加载失败");
        } finally {
            setLoading(false);
        }
    }, [category, keyword, serverUrl, tab, token]);

    useEffect(() => {
        void load();
    }, [load]);

    const cats = tab === "prompts" ? promptCats : tab === "library" ? assetCats : [];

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

            {cats.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
                    <Chip label="全部" active={!category} onPress={() => setCategory("")} />
                    {cats.map((c) => (
                        <Chip key={c} label={c} active={category === c} onPress={() => setCategory(c)} />
                    ))}
                </ScrollView>
            ) : null}

            {error ? (
                <Pressable style={styles.errorBar} onPress={() => void load()}>
                    <Text style={styles.errorText}>{error}　点按重试</Text>
                </Pressable>
            ) : null}

            <FlatList
                data={data as (PromptItem | AssetLibraryItem | MyAsset)[]}
                keyExtractor={(item, index) => `${(item as { id?: string }).id ?? index}`}
                contentContainerStyle={{ padding: 14, paddingBottom: 40, gap: 10 }}
                refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={colors.textDim} />}
                ListEmptyComponent={loading ? <Loading text="加载中…" /> : <Empty title="这里还是空的" text={tab === "mine" ? "网页端收藏的素材会出现在这里。" : "后台同步提示词 / 素材后这里就有内容。"} />}
                renderItem={({ item }) => {
                    const anyItem = item as PromptItem & AssetLibraryItem & MyAsset;
                    const cover = anyItem.coverUrl || anyItem.url || "";
                    const isImage = (anyItem.type === "image" || (!anyItem.type && !!cover)) && !!cover;
                    const text = anyItem.prompt || anyItem.content || anyItem.description || "";
                    return (
                        <Pressable
                            style={styles.card}
                            onPress={() => {
                                if (anyItem.prompt) setDetail(item as PromptItem);
                                else if (text) void copy(text, "内容");
                                else if (cover) void saveToAlbum(cover);
                            }}
                        >
                            {isImage ? <Image source={{ uri: cover }} style={styles.cover} resizeMode="cover" /> : null}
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
                        {detail?.coverUrl ? <Image source={{ uri: detail.coverUrl }} style={styles.bigCover} resizeMode="cover" /> : null}
                        <Text style={styles.detailText}>{detail?.prompt}</Text>
                    </ScrollView>
                    <View style={{ padding: 16, gap: 10 }}>
                        <Button title="复制提示词" onPress={() => detail && void copy(detail.prompt, "提示词")} />
                        {detail?.coverUrl ? (
                            <Button title="封面存相册" variant="ghost" onPress={() => detail && void saveToAlbum(detail.coverUrl)} />
                        ) : null}
                    </View>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    tabs: { flexDirection: "row", gap: 8, padding: 12, paddingBottom: 6 },
    tab: {
        flex: 1,
        paddingVertical: 9,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        alignItems: "center",
    },
    tabActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
    tabText: { color: colors.textDim, fontSize: 13, fontWeight: "600" },
    tabTextActive: { color: colors.accent },
    searchRow: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingBottom: 6 },
    catRow: { paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
    errorBar: { marginHorizontal: 12, marginBottom: 6, padding: 10, borderRadius: radius.sm, backgroundColor: "rgba(220,68,70,0.12)" },
    errorText: { color: colors.danger, fontSize: 12 },
    card: {
        flexDirection: "row",
        gap: 12,
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        padding: 12,
    },
    cover: { width: 76, height: 76, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
    cardTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
    cardBody: { color: colors.textDim, fontSize: 12, lineHeight: 17 },
    cardMetaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    tag: { color: colors.textFaint, fontSize: 11 },
    cardActions: { justifyContent: "center", gap: 10 },
    action: { color: colors.accent, fontSize: 13, fontWeight: "600" },
    modal: { flex: 1, backgroundColor: colors.bg, paddingTop: 48 },
    modalHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingHorizontal: 16,
        paddingBottom: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.borderSoft,
    },
    modalTitle: { color: colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
    bigCover: { width: "100%", aspectRatio: 1, borderRadius: radius.md, backgroundColor: colors.surfaceAlt },
    detailText: { color: colors.text, fontSize: 14, lineHeight: 22 },
});
