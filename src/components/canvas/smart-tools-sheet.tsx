import type { ReactNode } from "react";
import { useState } from "react";
import {
    Aperture,
    Bot,
    Brush,
    ChevronLeft,
    ChevronRight,
    Ellipsis,
    Globe2,
    Layers3,
    Maximize2,
    Scissors,
    Sparkles,
    X,
    ZoomIn,
} from "lucide-react-native";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { QUALITY_OPTIONS } from "../../lib/image-settings";
import { SMART_ACTION_PROMPTS, SMART_MARKETING, SMART_PRESETS, type SmartImagePreset } from "../../lib/smart-tools";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

type SmartRow = {
    id: string;
    title: string;
    desc?: string;
    icon: ReactNode;
    onPress: () => void;
};

/** 图片节点的「智能工具」入口：对齐即梦截图的工具名，预设与营销为二级菜单 */
export function SmartToolsSheet({
    onClose,
    onMaskEdit,
    onUpscale,
    onAngle,
    onCrop,
    onSplit,
    onToolbarSettings,
    onGenerate,
}: {
    onClose: () => void;
    onMaskEdit: () => void;
    onUpscale: () => void;
    onAngle: () => void;
    onCrop: () => void;
    onSplit: () => void;
    onToolbarSettings: () => void;
    onGenerate: (preset: SmartImagePreset, count: number, quality: string) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const insets = useSafeAreaInsets();
    const [sub, setSub] = useState<null | "presets" | "marketing" | "more">(null);
    const [count, setCount] = useState(1);
    const [quality, setQuality] = useState("auto");

    const close = () => {
        setSub(null);
        onClose();
    };

    const rows: SmartRow[] = [
        {
            id: "smartEdit",
            title: "智能改图",
            desc: "涂抹局部后按提示词修改",
            icon: <Brush size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onMaskEdit,
        },
        {
            id: "panorama",
            title: "全景",
            desc: "扩展为 360° 全景",
            icon: <Globe2 size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () =>
                onGenerate({
                    id: "panorama",
                    title: "全景",
                    prompt: SMART_ACTION_PROMPTS.panorama,
                    ratio: "21:9",
                    resolution: "2k",
                }, count, quality),
        },
        {
            id: "expand",
            title: "扩图",
            desc: "向四周扩展画面环境",
            icon: <Maximize2 size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () =>
                onGenerate({
                    id: "expand",
                    title: "扩图",
                    prompt: SMART_ACTION_PROMPTS.expand,
                    ratio: "16:9",
                    resolution: "2k",
                }, count, quality),
        },
        {
            id: "upscale",
            title: "超清",
            desc: "高清放大的图片节点",
            icon: <ZoomIn size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onUpscale,
        },
        {
            id: "cutout",
            title: "抠图",
            desc: "主体抠出，替换干净背景",
            icon: <Scissors size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () =>
                onGenerate({
                    id: "cutout",
                    title: "抠图",
                    prompt: SMART_ACTION_PROMPTS.cutout,
                    ratio: "1:1",
                    resolution: "2k",
                }, count, quality),
        },
        {
            id: "presets",
            title: "预设",
            desc: "场景俯视图、三视图、九宫格等",
            icon: <Sparkles size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () => setSub("presets"),
        },
        {
            id: "angle",
            title: "多角度",
            desc: "水平、俯仰、镜头距离、广角",
            icon: <Aperture size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onAngle,
        },
        {
            id: "layer",
            title: "图层分离",
            desc: "主体与背景分层展示",
            icon: <Layers3 size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () =>
                onGenerate({
                    id: "layer",
                    title: "图层分离",
                    prompt: SMART_ACTION_PROMPTS.layer,
                    ratio: "16:9",
                    resolution: "2k",
                }, count, quality),
        },
        {
            id: "marketing",
            title: "营销",
            desc: "电商主图、促销海报、社媒封面",
            icon: <Bot size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () => setSub("marketing"),
        },
        {
            id: "more",
            title: "更多工具",
            desc: "裁剪、切图、局部编辑、自定义工具栏",
            icon: <Ellipsis size={19} color={c.textDim} strokeWidth={2} />,
            onPress: () => setSub("more"),
        },
    ];

    const moreRows: SmartRow[] = [
        {
            id: "more-edit",
            title: "智能改图",
            desc: "蒙版局部修改",
            icon: <Brush size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onMaskEdit,
        },
        {
            id: "more-crop",
            title: "裁剪",
            desc: "比例预设与保留范围",
            icon: <Scissors size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onCrop,
        },
        {
            id: "more-split",
            title: "切图",
            desc: "按行列拆成多个子节点",
            icon: <Layers3 size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onSplit,
        },
        {
            id: "more-upscale",
            title: "放大",
            desc: "1K / 2K / 4K 本地放大",
            icon: <ZoomIn size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onUpscale,
        },
        {
            id: "more-toolbar",
            title: "自定义工具栏",
            desc: "选择节点上方显示的工具",
            icon: <Sparkles size={19} color={c.textDim} strokeWidth={2} />,
            onPress: onToolbarSettings,
        },
    ];

    const presetRows: SmartRow[] | null =
        sub === "presets"
            ? SMART_PRESETS.map((preset) => ({
                  id: preset.id,
                  title: preset.title,
                  desc: preset.desc,
                  icon: <Sparkles size={19} color={c.textDim} strokeWidth={2} />,
                  onPress: () => onGenerate(preset, count, quality),
              }))
            : sub === "marketing"
              ? SMART_MARKETING.map((preset) => ({
                    id: preset.id,
                    title: preset.title,
                    desc: preset.desc,
                    icon: <Bot size={19} color={c.textDim} strokeWidth={2} />,
                    onPress: () => onGenerate(preset, count, quality),
                }))
              : sub === "more"
                ? moreRows
                : null;

    const title = sub === "presets" ? "预设" : sub === "marketing" ? "营销" : sub === "more" ? "更多工具" : "智能工具";
    const list = presetRows ?? rows;

    return (
        <Modal visible transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
            <Pressable style={styles.backdrop} onPress={close}>
                <Pressable
                    style={[styles.sheet, { paddingBottom: insets.bottom + 10 }]}
                    onPress={() => undefined}
                >
                    <View style={styles.handle} />
                    <View style={styles.head}>
                        {sub ? (
                            <Pressable onPress={() => setSub(null)} hitSlop={10} style={styles.headBtn}>
                                <ChevronLeft size={20} color={c.text} strokeWidth={2} />
                            </Pressable>
                        ) : (
                            <Sparkles size={18} color={c.text} strokeWidth={2} />
                        )}
                        <Text style={styles.title}>{title}</Text>
                        <Pressable onPress={close} hitSlop={10} style={styles.headBtn}>
                            <X size={18} color={c.textDim} strokeWidth={2} />
                        </Pressable>
                    </View>
                    {sub !== "more" ? (
                        <>
                            <Text style={styles.hintLine}>
                                预设和智能生成类工具会先创建子节点；在底部面板确认画质、尺寸和张数后点发送。
                            </Text>
                            <View style={styles.countRow}>
                                <Text style={styles.countLabel}>画质</Text>
                                {QUALITY_OPTIONS.map((opt) => (
                                    <Pressable
                                        key={opt.value}
                                        style={[styles.countChip, quality === opt.value && styles.countChipOn]}
                                        onPress={() => setQuality(opt.value)}
                                    >
                                        <Text style={[styles.countChipText, quality === opt.value && styles.countChipTextOn]}>
                                            {opt.label}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                            <View style={styles.countRow}>
                                <Text style={styles.countLabel}>生成张数</Text>
                                {[1, 2, 3, 4].map((n) => (
                                    <Pressable
                                        key={n}
                                        style={[styles.countChip, count === n && styles.countChipOn]}
                                        onPress={() => setCount(n)}
                                    >
                                        <Text style={[styles.countChipText, count === n && styles.countChipTextOn]}>{n} 张</Text>
                                    </Pressable>
                                ))}
                            </View>
                        </>
                    ) : null}
                    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.list}>
                        {list.map((row) => (
                            <Pressable key={row.id} style={styles.row} onPress={row.onPress}>
                                <View style={styles.iconBox}>{row.icon}</View>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text style={styles.rowTitle}>{row.title}</Text>
                                    {row.desc ? (
                                        <Text style={styles.rowDesc} numberOfLines={1}>
                                            {row.desc}
                                        </Text>
                                    ) : null}
                                </View>
                                <ChevronRight size={16} color={c.textFaint} strokeWidth={2} />
                            </Pressable>
                        ))}
                    </ScrollView>
                </Pressable>
            </Pressable>
        </Modal>
    );
}

const useStyles = makeStyles((c) => ({
    backdrop: {
        flex: 1,
        backgroundColor: "rgba(0,0,0,0.5)",
        justifyContent: "flex-end",
    },
    sheet: {
        backgroundColor: c.surface,
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        maxHeight: "82%",
        paddingHorizontal: gap.md,
        paddingTop: 8,
    },
    handle: {
        alignSelf: "center",
        width: 42,
        height: 4,
        borderRadius: 2,
        backgroundColor: c.border,
        marginBottom: 8,
    },
    head: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginBottom: 6,
        paddingHorizontal: 2,
    },
    headBtn: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
    title: { color: c.text, fontSize: font.lg, fontWeight: "700", flex: 1 },
    hintLine: { color: c.textDim, fontSize: font.xs, lineHeight: 17, marginBottom: 4, paddingHorizontal: 2 },
    countRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, marginBottom: 2 },
    countLabel: { color: c.textDim, fontSize: font.sm, fontWeight: "600", marginRight: 2 },
    countChip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    countChipOn: { backgroundColor: c.accent, borderColor: c.accent },
    countChipText: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    countChipTextOn: { color: c.accentText },
    list: { paddingBottom: gap.md },
    row: {
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: c.borderSoft,
    },
    iconBox: {
        width: 40,
        height: 40,
        borderRadius: 12,
        backgroundColor: c.surfaceAlt,
        alignItems: "center",
        justifyContent: "center",
    },
    rowTitle: { color: c.text, fontSize: font.md, fontWeight: "600" },
    rowDesc: { color: c.textDim, fontSize: font.xs, marginTop: 2 },
}));
