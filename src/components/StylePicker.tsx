import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Image } from "expo-image";

import { ALL_DRAMA_STYLES, type DramaStyle } from "../lib/drama";
import { styleCoverThumb } from "../lib/novel-styles";
import { useHaptics } from "../lib/haptics";
import { font, gap, makeStyles, radius, useColors } from "../lib/theme";
import { Chip, Input } from "../lib/ui";

export default function StylePicker({
    visible,
    value,
    onClose,
    onSelect,
}: {
    visible: boolean;
    value: DramaStyle;
    onClose: () => void;
    onSelect: (style: DramaStyle) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState("全部");

    const categories = useMemo(
        () => ["全部", ...Array.from(new Set(ALL_DRAMA_STYLES.map((s) => s.category).filter(Boolean)))],
        [],
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return ALL_DRAMA_STYLES.filter((s) => {
            const inCategory = category === "全部" || s.category === category;
            const inQuery =
                !q ||
                s.label.toLowerCase().includes(q) ||
                s.officialTitle.toLowerCase().includes(q) ||
                s.category.toLowerCase().includes(q);
            return inCategory && inQuery;
        });
    }, [category, query]);

    if (!visible) return null;

    return (
        <View style={styles.root}>
            <Pressable style={styles.backdrop} onPress={onClose} />
            <View style={styles.sheet}>
                <View style={styles.head}>
                    <Text style={styles.title}>选择画面风格</Text>
                    <Pressable style={styles.closeBtn} onPress={onClose}>
                        <Text style={styles.closeText}>关闭</Text>
                    </Pressable>
                </View>
                <Input
                    value={query}
                    onChangeText={setQuery}
                    placeholder="搜索 82 个官方风格名或分类"
                />
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipBar}
                    contentContainerStyle={styles.chips}
                >
                    {categories.map((cat) => (
                        <Chip
                            key={cat}
                            label={cat}
                            active={category === cat}
                            onPress={() => setCategory(cat)}
                        />
                    ))}
                </ScrollView>
                <ScrollView
                    style={{ flex: 1 }}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{ gap: gap.sm, paddingBottom: gap.lg }}
                >
                    <View style={styles.grid}>
                        {filtered.map((s) => (
                            <Pressable
                                key={s.key}
                                style={[
                                    styles.option,
                                    s.key === value.key && { borderColor: c.accent, backgroundColor: c.accentSoft },
                                ]}
                                onPress={() => {
                                    h.select();
                                    onSelect(s);
                                    onClose();
                                }}
                            >
                                {s.cover ? (
                                    <Image
                                        source={{ uri: styleCoverThumb(s.cover, 320) }}
                                        style={styles.poster}
                                        contentFit="cover"
                                        transition={120}
                                        cachePolicy="memory-disk"
                                        recyclingKey={s.key}
                                    />
                                ) : (
                                    <View style={styles.poster} />
                                )}
                                <View style={{ paddingHorizontal: 8, paddingTop: 6, gap: 2 }}>
                                    <Text style={styles.optionTitle} numberOfLines={1}>
                                        {s.label}
                                    </Text>
                                    <Text style={styles.optionMeta} numberOfLines={1}>
                                        {s.category}
                                        {s.key === value.key ? " · 当前" : ""}
                                    </Text>
                                </View>
                            </Pressable>
                        ))}
                    </View>
                    {filtered.length === 0 ? <Text style={styles.emptyText}>匹配结果为空</Text> : null}
                </ScrollView>
            </View>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        justifyContent: "flex-end",
        zIndex: 20,
        elevation: 20,
    },
    backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.35)" },
    sheet: {
        height: "86%",
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.lg,
        borderTopRightRadius: radius.lg,
        padding: gap.lg,
        gap: gap.sm,
    },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: gap.sm },
    title: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    closeBtn: {
        paddingHorizontal: gap.sm,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    closeText: { color: c.textDim, fontSize: font.xs },
    chipBar: { flexGrow: 0, flexShrink: 0, maxHeight: 44 },
    chips: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingRight: gap.md },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: gap.sm },
    option: {
        width: "48%",
        borderRadius: radius.md,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
        overflow: "hidden",
        paddingBottom: 8,
    },
    poster: { width: "100%", aspectRatio: 3 / 4, backgroundColor: c.surfaceAlt },
    optionTitle: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    optionMeta: { color: c.textDim, fontSize: font.xs },
    optionCurrent: { color: c.accent, fontSize: font.xs, fontWeight: "700" },
    emptyText: { color: c.textDim, fontSize: font.sm, textAlign: "center", paddingVertical: gap.xl },
}));
