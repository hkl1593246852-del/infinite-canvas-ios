import type { ReactNode } from "react";
import { useState } from "react";
import { Ellipsis, Image as ImageIcon, Settings2, X } from "lucide-react-native";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View, useWindowDimensions } from "react-native";

import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

export type ToolbarSettingTool = {
    id: string;
    label: string;
    icon: ReactNode;
    danger?: boolean;
};

/** 网页端 canvas-image-toolbar-settings-modal.tsx 的原生版：勾选快捷工具、显示按钮文字开关与预览 */
export function ImageToolbarSettingsModal({
    tools,
    selectedIds,
    showLabels,
    onCancel,
    onSave,
}: {
    tools: ToolbarSettingTool[];
    selectedIds: string[];
    showLabels: boolean;
    onCancel: () => void;
    onSave: (ids: string[], showLabels: boolean) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const { width, height } = useWindowDimensions();
    const [draftIds, setDraftIds] = useState<string[]>(selectedIds);
    const [draftLabels, setDraftLabels] = useState(showLabels);
    const selected = new Set(draftIds);
    const selectedTools = tools.filter((tool) => selected.has(tool.id));
    const toggle = (id: string) => {
        const next = new Set(draftIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setDraftIds(tools.filter((tool) => next.has(tool.id)).map((tool) => tool.id));
    };

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
            <Pressable style={styles.backdrop} onPress={onCancel}>
                <Pressable
                    style={[styles.card, { width: Math.min(width - 24, 520), maxHeight: Math.max(360, height * 0.88) }]}
                    onPress={() => undefined}
                >
                    <View style={styles.header}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                            <Settings2 size={17} color={c.text} strokeWidth={2} />
                            <Text style={styles.title}>自定义工具栏</Text>
                        </View>
                        <Pressable onPress={onCancel} hitSlop={10}>
                            <X size={18} color={c.textDim} strokeWidth={2} />
                        </Pressable>
                    </View>
                    <Text style={styles.subtitle}>选择你想在图片节点编辑栏中使用的快捷工具。</Text>

                    <View style={styles.previewCard}>
                        <Text style={styles.previewTitle}>节点预览</Text>
                        <View style={styles.previewBar}>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.previewContent}>
                                {selectedTools.map((tool) => (
                                    <View key={tool.id} style={[styles.previewTool, tool.danger ? { opacity: 0.95 } : null]}>
                                        {tool.icon}
                                        {draftLabels ? <Text style={styles.previewLabel}>{tool.label}</Text> : null}
                                    </View>
                                ))}
                                <View style={styles.previewTool}>
                                    <Ellipsis size={15} color={c.text} strokeWidth={2} />
                                    {draftLabels ? <Text style={styles.previewLabel}>更多</Text> : null}
                                </View>
                            </ScrollView>
                        </View>
                        <View style={styles.previewNode}>
                            <ImageIcon size={30} color={c.textFaint} strokeWidth={1.7} />
                            <Text style={styles.previewNodeText}>图片节点</Text>
                        </View>
                    </View>

                    <View style={styles.sectionHead}>
                        <Text style={styles.sectionTitle}>快捷工具</Text>
                        <View style={styles.countTag}>
                            <Text style={styles.countText}>
                                {selectedTools.length}/{tools.length}
                            </Text>
                        </View>
                    </View>
                    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.toolGrid} showsVerticalScrollIndicator={false}>
                        {tools.map((tool) => {
                            const on = selected.has(tool.id);
                            return (
                                <Pressable key={tool.id} style={styles.toolRow} onPress={() => toggle(tool.id)}>
                                    <View style={[styles.checkbox, on ? { backgroundColor: c.accent, borderColor: c.accent } : null]}>
                                        {on ? <Text style={styles.checkGlyph}>✓</Text> : null}
                                    </View>
                                    <View style={styles.toolIcon}>{tool.icon}</View>
                                    <Text style={[styles.toolLabel, tool.danger ? { color: c.danger } : null]} numberOfLines={1}>
                                        {tool.label}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </ScrollView>

                    <View style={styles.footer}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Text style={styles.footerLabel}>显示按钮文字</Text>
                            <Switch
                                value={draftLabels}
                                onValueChange={setDraftLabels}
                                trackColor={{ false: c.border, true: c.accent }}
                                thumbColor="#ffffff"
                            />
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Pressable style={styles.cancelBtn} onPress={onCancel}>
                                <Text style={styles.cancelText}>取消</Text>
                            </Pressable>
                            <Pressable style={styles.saveBtn} onPress={() => onSave(draftIds, draftLabels)}>
                                <Text style={styles.saveText}>保存</Text>
                            </Pressable>
                        </View>
                    </View>
                </Pressable>
            </Pressable>
        </Modal>
    );
}

const useStyles = makeStyles((c) => ({
    backdrop: {
        flex: 1,
        backgroundColor: "rgba(0,0,0,0.55)",
        alignItems: "center",
        justifyContent: "center",
        padding: 12,
    },
    card: {
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        padding: gap.lg,
        gap: gap.sm,
    },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    title: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    subtitle: { color: c.textDim, fontSize: font.sm, lineHeight: 18 },
    previewCard: {
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: radius.md,
        padding: gap.sm,
        gap: gap.sm,
        backgroundColor: c.surfaceAlt,
    },
    previewTitle: { color: c.textDim, fontSize: font.xs, fontWeight: "600" },
    previewBar: {
        height: 40,
        borderRadius: 12,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        justifyContent: "center",
    },
    previewContent: { alignItems: "center", gap: 2, paddingHorizontal: 6 },
    previewTool: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 30,
        paddingHorizontal: 6,
        borderRadius: 8,
    },
    previewLabel: { color: c.text, fontSize: 12 },
    previewNode: {
        height: 96,
        borderRadius: radius.md,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
    },
    previewNodeText: { color: c.textFaint, fontSize: font.sm },
    sectionHead: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginTop: 2,
    },
    sectionTitle: { color: c.text, fontSize: font.sm, fontWeight: "700" },
    countTag: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    countText: { color: c.textDim, fontSize: font.xs },
    toolGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 4 },
    toolRow: {
        width: "47%",
        flexGrow: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingVertical: 5,
    },
    checkbox: {
        width: 18,
        height: 18,
        borderRadius: 5,
        borderWidth: 1.5,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
    },
    checkGlyph: { color: c.accentText, fontSize: 11, fontWeight: "900", lineHeight: 13 },
    toolIcon: { width: 20, alignItems: "center", justifyContent: "center" },
    toolLabel: { color: c.text, fontSize: font.sm, flexShrink: 1 },
    footer: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        paddingTop: gap.sm,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: c.borderSoft,
    },
    footerLabel: { color: c.textDim, fontSize: font.sm },
    cancelBtn: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    cancelText: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    saveBtn: {
        paddingVertical: 8,
        paddingHorizontal: 18,
        borderRadius: radius.md,
        backgroundColor: c.accent,
    },
    saveText: { color: c.accentText, fontSize: font.sm, fontWeight: "700" },
}));
