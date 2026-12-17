import { useCallback, useEffect, useMemo, useState } from "react";
import * as Clipboard from "expo-clipboard";
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    Text,
    View,
} from "react-native";

import {
    chatCompletion,
    fetchCatalog,
    pickTextModels,
    type Catalog,
} from "../lib/api-extra";
import {
    ALL_DRAMA_STYLES,
    DRAMA_GENRES,
    DRAMA_STYLES,
    EPISODE_OPTIONS,
    buildDramaEpisodeMessages,
    buildDramaOutlineMessages,
    buildDramaSettingMessages,
    type DramaDraft,
    type DramaGenre,
    type DramaStyle,
} from "../lib/drama";
import { useHaptics } from "../lib/haptics";
import { useAppStore, useCatalogEndpoints, useTextBase, useTextKey } from "../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Button, Chip, Input } from "../lib/ui";

type Stage = "" | "setting" | "outline" | "episode";

const STAGE_LABEL: Record<Exclude<Stage, "">, string> = {
    setting: "故事设定",
    outline: "分集大纲",
    episode: "第 1 集正文",
};

function ResultCard({ title, text, onCopy }: { title: string; text: string; onCopy: () => void }) {
    const styles = useStyles();
    const h = useHaptics();
    return (
        <View style={styles.card}>
            <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>{title}</Text>
                <Pressable
                    hitSlop={8}
                    onPress={() => {
                        h.tap();
                        onCopy();
                    }}
                    style={styles.copyBtn}
                >
                    <Text style={styles.copyText}>复制</Text>
                </Pressable>
            </View>
            <Text selectable style={styles.cardText}>
                {text}
            </Text>
        </View>
    );
}

export default function DramaStudio({ embedded = false }: { embedded?: boolean }) {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const textBase = useTextBase();
    const textKey = useTextKey();
    const catalogEndpoints = useCatalogEndpoints();
    const customModels = useAppStore((s) => s.customModels);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [textModel, setTextModel] = useState("");
    const [genre, setGenre] = useState<DramaGenre>(DRAMA_GENRES[0]);
    const [style, setStyle] = useState<DramaStyle>(DRAMA_STYLES[0]);
    const [episodes, setEpisodes] = useState(EPISODE_OPTIONS[0]);
    const [idea, setIdea] = useState("");
    const [busy, setBusy] = useState(false);
    const [stage, setStage] = useState<Stage>("");
    const [setting, setSetting] = useState("");
    const [outline, setOutline] = useState("");
    const [episode, setEpisode] = useState("");
    const [styleOpen, setStyleOpen] = useState(false);
    const [styleQuery, setStyleQuery] = useState("");
    const [styleCategory, setStyleCategory] = useState("全部");

    useEffect(() => {
        let alive = true;
        fetchCatalog(catalogEndpoints)
            .then((res) => {
                if (!alive) return;
                setCatalog(res);
                const list = pickTextModels(res);
                if (list.length) setTextModel((prev) => prev || list[0]);
                else setTextModel((prev) => prev || "gpt-4o-mini");
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [catalogEndpoints]);

    const textModels = useMemo(() => {
        const list = pickTextModels(catalog);
        const manual = customModels
            .split(/[,，\s]+/)
            .map((x) => x.trim())
            .filter(Boolean);
        const merged = [...new Set([...list, ...manual])];
        return merged.length ? merged : [textModel || "gpt-4o-mini"];
    }, [catalog, customModels, textModel]);

    const styleCategories = useMemo(
        () => ["全部", ...Array.from(new Set(ALL_DRAMA_STYLES.map((s) => s.category).filter(Boolean)))],
        [],
    );

    const filteredStyles = useMemo(() => {
        const query = styleQuery.trim().toLowerCase();
        return ALL_DRAMA_STYLES.filter((s) => {
            const inCategory = styleCategory === "全部" || s.category === styleCategory;
            const inQuery =
                !query ||
                s.label.toLowerCase().includes(query) ||
                s.officialTitle.toLowerCase().includes(query) ||
                s.category.toLowerCase().includes(query);
            return inCategory && inQuery;
        });
    }, [styleCategory, styleQuery]);

    const copyText = useCallback(
        async (text: string, label: string) => {
            await Clipboard.setStringAsync(text);
            h.success();
            Alert.alert("已复制", label);
        },
        [h],
    );

    const bundle = useMemo(() => {
        return [
            setting ? `【故事设定】\n${setting}` : "",
            outline ? `【分集大纲】\n${outline}` : "",
            episode ? `【第 1 集正文】\n${episode}` : "",
        ]
            .filter((x): x is string => Boolean(x))
            .join("\n\n");
    }, [episode, outline, setting]);

    const generate = useCallback(async () => {
        const ideaText = idea.trim();
        if (!ideaText) {
            Alert.alert("先写故事想法");
            return;
        }
        if (!textBase || !textKey) {
            Alert.alert("先配置文本接口", "到设置页填写文本 API 地址与 Key。");
            return;
        }
        const model = textModel || textModels[0] || "gpt-4o-mini";
        const draft: DramaDraft = { idea: ideaText, genre, style, episodes };
        setBusy(true);
        setSetting("");
        setOutline("");
        setEpisode("");
        setStage("setting");
        try {
            const nextSetting = (
                await chatCompletion({
                    fitBaseUrl: textBase,
                    fitKey: textKey,
                    model,
                    messages: buildDramaSettingMessages(draft),
                    temperature: 0.85,
                })
            ).trim();
            if (!nextSetting) throw new Error("故事设定返回空文本");
            setSetting(nextSetting);

            setStage("outline");
            const nextOutline = (
                await chatCompletion({
                    fitBaseUrl: textBase,
                    fitKey: textKey,
                    model,
                    messages: buildDramaOutlineMessages(draft, nextSetting),
                    temperature: 0.85,
                })
            ).trim();
            if (!nextOutline) throw new Error("分集大纲返回空文本");
            setOutline(nextOutline);

            setStage("episode");
            const nextEpisode = (
                await chatCompletion({
                    fitBaseUrl: textBase,
                    fitKey: textKey,
                    model,
                    messages: buildDramaEpisodeMessages(draft, nextSetting, nextOutline),
                    temperature: 0.85,
                })
            ).trim();
            if (!nextEpisode) throw new Error("第 1 集正文返回空文本");
            setEpisode(nextEpisode);
            h.success();
        } catch (e) {
            Alert.alert("生成中断", e instanceof Error ? e.message : "检查文本模型配置后重试。");
        } finally {
            setBusy(false);
            setStage("");
        }
    }, [episodes, genre, h, idea, style, textBase, textKey, textModel, textModels]);

    const body = (
        <>
        <ScrollView
            style={styles.root}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
            >
                <View style={styles.hero}>
                    <Text style={styles.heroTitle}>短剧 Agent · 剧本模式</Text>
                    <Text style={styles.heroText}>
                        12 种题材、82 个官方画面风格；先出故事设定，再出分集大纲，最后写第 1 集正文。
                    </Text>
                </View>

                <View style={styles.section}>
                    <Text style={styles.label}>题材</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {DRAMA_GENRES.map((g) => (
                            <Chip key={g.key} label={g.label} active={genre.key === g.key} onPress={() => setGenre(g)} />
                        ))}
                    </ScrollView>
                    <Text style={styles.hint}>{genre.instruction}</Text>
                </View>

                <View style={styles.section}>
                    <View style={styles.styleHead}>
                        <Text style={styles.label}>画面风格</Text>
                        <Pressable style={styles.styleAllBtn} onPress={() => setStyleOpen(true)}>
                            <Text style={styles.styleAllText}>全部 {ALL_DRAMA_STYLES.length} 个官方风格</Text>
                        </Pressable>
                    </View>
                    <Pressable style={styles.styleCurrent} onPress={() => setStyleOpen(true)}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.styleCurrentTitle} numberOfLines={1}>
                                {style.label}
                            </Text>
                            <Text style={styles.styleCurrentMeta} numberOfLines={1}>
                                {style.category} · 官方风格
                            </Text>
                        </View>
                        <Text style={styles.styleCurrentAction}>更换</Text>
                    </Pressable>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {DRAMA_STYLES.map((s) => (
                            <Chip key={s.key} label={s.label} active={style.key === s.key} onPress={() => setStyle(s)} />
                        ))}
                    </ScrollView>
                    <Text style={styles.hint} numberOfLines={3}>
                        {style.instruction}
                    </Text>
                </View>

                <View style={styles.section}>
                    <Text style={styles.label}>集数（大纲）</Text>
                    <View style={styles.chips}>
                        {EPISODE_OPTIONS.map((n) => (
                            <Chip key={n} label={`${n} 集`} active={episodes === n} onPress={() => setEpisodes(n)} />
                        ))}
                    </View>
                </View>

                <View style={styles.section}>
                    <Text style={styles.label}>文本模型</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {textModels.slice(0, 12).map((m) => (
                            <Chip key={m} label={m} active={textModel === m} onPress={() => setTextModel(m)} />
                        ))}
                    </ScrollView>
                </View>

                <View style={styles.section}>
                    <Text style={styles.label}>故事想法</Text>
                    <Input
                        value={idea}
                        onChangeText={setIdea}
                        placeholder="一句故事想法，或一段已有剧本：例如「外卖员雨夜捡到一只会说话的猫」"
                        multiline
                        style={styles.idea}
                    />
                    <Text style={styles.hint}>题材与画面风格已决定写作约束；想法里可补充人物、反转和结局。</Text>
                </View>

                <Button title={busy ? "生成中…" : "生成短剧剧本"} onPress={() => void generate()} disabled={busy} />

                {busy && stage ? (
                    <View style={styles.progress}>
                        <ActivityIndicator size="small" color={c.accent} />
                        <Text style={styles.progressText}>正在生成：{STAGE_LABEL[stage]}</Text>
                    </View>
                ) : null}

                {setting ? (
                    <ResultCard title="故事设定" text={setting} onCopy={() => void copyText(setting, "故事设定")} />
                ) : null}
                {outline ? (
                    <ResultCard title="分集大纲" text={outline} onCopy={() => void copyText(outline, "分集大纲")} />
                ) : null}
                {episode ? (
                    <ResultCard title="第 1 集正文" text={episode} onCopy={() => void copyText(episode, "第 1 集正文")} />
                ) : null}

                {bundle && !busy ? (
                    <Button variant="ghost" title="复制全部" onPress={() => void copyText(bundle, "全部剧本")} />
                ) : null}
                {!setting && !busy ? (
                    <Text style={styles.emptyText}>生成结果会显示在这里。</Text>
                ) : null}
        </ScrollView>
        <Modal
            visible={styleOpen}
            transparent
            animationType="slide"
            onRequestClose={() => setStyleOpen(false)}
        >
            <View style={styles.styleModalRoot}>
                <Pressable style={styles.styleModalBackdrop} onPress={() => setStyleOpen(false)} />
                <View style={styles.styleModalSheet}>
                    <View style={styles.styleModalHead}>
                        <Text style={styles.styleModalTitle}>选择画面风格</Text>
                        <Pressable style={styles.copyBtn} onPress={() => setStyleOpen(false)}>
                            <Text style={styles.copyText}>关闭</Text>
                        </Pressable>
                    </View>
                    <Input
                        value={styleQuery}
                        onChangeText={setStyleQuery}
                        placeholder="搜索 82 个官方风格名或分类"
                    />
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {styleCategories.map((cat) => (
                            <Chip
                                key={cat}
                                label={cat}
                                active={styleCategory === cat}
                                onPress={() => setStyleCategory(cat)}
                            />
                        ))}
                    </ScrollView>
                    <ScrollView
                        style={{ flex: 1 }}
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ gap: gap.sm, paddingBottom: gap.lg }}
                    >
                        {filteredStyles.map((s) => (
                            <Pressable
                                key={s.key}
                                style={[
                                    styles.styleOption,
                                    s.key === style.key && { borderColor: c.accent, backgroundColor: c.accentSoft },
                                ]}
                                onPress={() => {
                                    h.select();
                                    setStyle(s);
                                    setStyleOpen(false);
                                }}
                            >
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text style={styles.styleOptionTitle} numberOfLines={1}>
                                        {s.label}
                                    </Text>
                                    <Text style={styles.styleOptionMeta} numberOfLines={1}>
                                        {s.category} · {s.officialTitle === s.label ? s.styleId : s.officialTitle}
                                    </Text>
                                </View>
                                {s.key === style.key ? <Text style={styles.styleOptionCurrent}>当前</Text> : null}
                            </Pressable>
                        ))}
                        {filteredStyles.length === 0 ? <Text style={styles.emptyText}>匹配结果为空</Text> : null}
                    </ScrollView>
                </View>
            </View>
        </Modal>
        </>
    );
    if (embedded) return <View style={styles.root}>{body}</View>;
    return (
        <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            {body}
        </KeyboardAvoidingView>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    content: { padding: gap.md, paddingBottom: gap.xl * 2, gap: gap.lg },
    hero: {
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: radius.lg,
        padding: gap.lg,
        gap: gap.xs,
    },
    heroTitle: { color: c.text, fontSize: font.xl, fontWeight: "700" },
    heroText: { color: c.textDim, fontSize: font.sm, lineHeight: 19 },
    section: { gap: gap.xs },
    label: { color: c.text, fontSize: font.sm, fontWeight: "700" },
    hint: { color: c.textDim, fontSize: font.xs, lineHeight: 17 },
    chips: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingRight: gap.md },
    styleHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    styleAllBtn: {
        paddingHorizontal: gap.sm,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    styleAllText: { color: c.accent, fontSize: font.xs, fontWeight: "600" },
    styleCurrent: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        padding: gap.sm,
        borderRadius: radius.md,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    styleCurrentTitle: { color: c.text, fontSize: font.sm, fontWeight: "700" },
    styleCurrentMeta: { color: c.textDim, fontSize: font.xs },
    styleCurrentAction: { color: c.accent, fontSize: font.xs, fontWeight: "600" },
    styleModalRoot: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end" },
    styleModalBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    styleModalSheet: {
        height: "86%",
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.lg,
        borderTopRightRadius: radius.lg,
        padding: gap.lg,
        gap: gap.sm,
    },
    styleModalHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    styleModalTitle: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    styleOption: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        padding: gap.sm,
        borderRadius: radius.md,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    styleOptionTitle: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    styleOptionMeta: { color: c.textDim, fontSize: font.xs },
    styleOptionCurrent: { color: c.accent, fontSize: font.xs, fontWeight: "700" },
    idea: { minHeight: 120, maxHeight: 220, paddingTop: gap.sm, textAlignVertical: "top" },
    progress: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingHorizontal: gap.xs },
    progressText: { color: c.accent, fontSize: font.sm },
    card: {
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: radius.lg,
        padding: gap.md,
        gap: gap.sm,
    },
    cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    cardTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
    copyBtn: {
        paddingHorizontal: gap.sm,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    copyText: { color: c.textDim, fontSize: font.xs },
    cardText: { color: c.text, fontSize: font.md, lineHeight: 22 },
    emptyText: { color: c.textDim, fontSize: font.sm, textAlign: "center", paddingVertical: gap.xl },
}));
