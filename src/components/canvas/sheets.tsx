import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { radius, makeStyles, useColors, gap, font } from "../../lib/theme";

export type SheetItem = {
    key: string;
    label: string;
    icon?: ReactNode;
    danger?: boolean;
    subtitle?: string;
    onPress?: () => void;
};

export function BottomSheet({
    visible,
    onClose,
    title,
    children,
    maxHeight = "78%",
}: {
    visible: boolean;
    onClose: () => void;
    title?: string;
    children: ReactNode;
    maxHeight?: number | `${number}%`;
}) {
    const styles = useStyles();
    const c = useColors();
    const insets = useSafeAreaInsets();
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <Pressable style={styles.backdrop} onPress={onClose}>
                <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 12, maxHeight }]} onPress={() => undefined}>
                    <View style={styles.handle} />
                    {title ? <Text style={styles.title}>{title}</Text> : null}
                    {children}
                </Pressable>
            </Pressable>
        </Modal>
    );
}

export function SheetList({ items, onClose }: { items: SheetItem[]; onClose?: () => void }) {
    const styles = useStyles();
    const c = useColors();
    return (
        <ScrollView contentContainerStyle={{ paddingVertical: 6 }} showsVerticalScrollIndicator={false}>
            {items.map((item) => (
                <Pressable
                    key={item.key}
                    style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}
                    onPress={() => {
                        onClose?.();
                        setTimeout(() => item.onPress?.(), 120);
                    }}
                >
                    <View style={[styles.iconBox, item.danger && { backgroundColor: "rgba(220,68,70,0.16)" }]}>
                        {item.icon ?? <Text style={styles.iconFallback}>•</Text>}
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={[styles.rowLabel, item.danger && { color: c.danger }]}>{item.label}</Text>
                        {item.subtitle ? <Text style={styles.rowSub}>{item.subtitle}</Text> : null}
                    </View>
                </Pressable>
            ))}
        </ScrollView>
    );
}

/** 圆形 + 按钮那种竖排图标面板（图二） */
export function NodeTypeSheet({
    visible,
    onClose,
    onPick,
}: {
    visible: boolean;
    onClose: () => void;
    onPick: (kind: "video" | "image" | "audio" | "text" | "panorama" | "compose" | "upload" | "upload-video" | "upload-audio") => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const kinds: { key: "video" | "image" | "audio" | "text" | "panorama" | "compose" | "upload" | "upload-video" | "upload-audio"; label: string; glyph: string }[] = [
        { key: "video", label: "视频", glyph: "▶" },
        { key: "image", label: "图片", glyph: "◨" },
        { key: "audio", label: "音频", glyph: "♪" },
        { key: "text", label: "文本", glyph: "≡" },
        { key: "panorama", label: "全景", glyph: "◍" },
        { key: "compose", label: "视频合成", glyph: "✂" },
        { key: "upload", label: "上传素材", glyph: "↑" },
        { key: "upload-video", label: "上传视频", glyph: "⤒" },
        { key: "upload-audio", label: "上传音频", glyph: "♫" },
    ];
    return (
        <BottomSheet visible={visible} onClose={onClose} title="添加节点">
            <View style={{ paddingHorizontal: 8 }}>
                {kinds.map((k) => (
                    <Pressable
                        key={k.key}
                        style={({ pressed }) => [styles.addRow, pressed && { backgroundColor: c.surfaceAlt }]}
                        onPress={() => {
                            onClose();
                            setTimeout(() => onPick(k.key), 120);
                        }}
                    >
                        <View style={styles.addIcon}>
                            <Text style={styles.addGlyph}>{k.glyph}</Text>
                        </View>
                        <Text style={styles.addLabel}>{k.label}</Text>
                    </Pressable>
                ))}
                <Pressable style={styles.closeRow} onPress={onClose}>
                    <View style={[styles.addIcon, { backgroundColor: c.surfaceAlt }]}>
                        <Text style={styles.addGlyph}>×</Text>
                    </View>
                </Pressable>
            </View>
        </BottomSheet>
    );
}

const useStyles = makeStyles((c) => ({
    backdrop: { flex: 1, backgroundColor: c.overlay, justifyContent: "flex-end" },
    sheet: {
        backgroundColor: c.surface,
        borderTopLeftRadius: radius.xl,
        borderTopRightRadius: radius.xl,
        paddingTop: 8,
        paddingHorizontal: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: c.border, marginBottom: 8 },
    title: { color: c.textDim, fontSize: 12, textAlign: "center", marginBottom: 10 },
    row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, paddingHorizontal: 10, borderRadius: radius.md },
    iconBox: {
        width: 38,
        height: 38,
        borderRadius: 12,
        backgroundColor: c.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    iconFallback: { color: c.text, fontSize: 16 },
    rowLabel: { color: c.text, fontSize: 16, fontWeight: "600" },
    rowSub: { color: c.textFaint, fontSize: 11, marginTop: 2 },
    addRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, paddingHorizontal: 10, borderRadius: radius.md },
    addIcon: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: c.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
    },
    addGlyph: { color: c.text, fontSize: 17 },
    addLabel: { color: c.text, fontSize: 16 },
    closeRow: { paddingVertical: 14, paddingHorizontal: 10 },
}));
