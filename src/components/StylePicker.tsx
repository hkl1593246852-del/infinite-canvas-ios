import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";

import { ALL_DRAMA_STYLES, type DramaStyle } from "../lib/drama";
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

    return (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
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
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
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
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text style={styles.optionTitle} numberOfLines={1}>
                                        {s.label}
                                    </Text>
                                    <Text style={styles.optionMeta} numberOfLines={1}>
                                        {s.category} · {s.officialTitle === s.label ? s.styleId : s.officialTitle}
                                    </Text>
                                </View>
                                {s.key === value.key ? <Text style={styles.optionCurrent}>当前</Text> : null}
                            </Pressable>
                        ))}
                        {filtered.length === 0 ? <Text style={styles.emptyText}>匹配结果为空</Text> : null}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end" },
    backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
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
    chips: { flexDirection: "row", alignItems: "center", gap: gap.sm, paddingRight: gap.md },
    option: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        padding: gap.sm,
        borderRadius: radius.md,
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    optionTitle: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    optionMeta: { color: c.textDim, fontSize: font.xs },
    optionCurrent: { color: c.accent, fontSize: font.xs, fontWeight: "700" },
    emptyText: { color: c.textDim, fontSize: font.sm, textAlign: "center", paddingVertical: gap.xl },
}));
