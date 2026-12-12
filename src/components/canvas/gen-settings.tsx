import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import {
    activeAspectOf,
    alignDimension,
    ASPECT_OPTIONS,
    imageFormatLabel,
    imageQualityLabel,
    OUTPUT_FORMATS,
    QUALITY_OPTIONS,
    readSizeDimensions,
    type AspectOption,
} from "../../lib/image-settings";
import { makeStyles, radius, useColors } from "../../lib/theme";

/** 官方 seedance-video.ts 的像素表：清晰度 × 比例 → WxH */
const SEEDANCE_PIXELS: Record<string, Record<string, string>> = {
    "480p": { "16:9": "864x496", "4:3": "752x560", "1:1": "640x640", "3:4": "560x752", "9:16": "496x864", "21:9": "992x432" },
    "720p": { "16:9": "1280x720", "4:3": "1112x834", "1:1": "960x960", "3:4": "834x1112", "9:16": "720x1280", "21:9": "1470x630" },
    "1080p": { "16:9": "1920x1080", "4:3": "1664x1248", "1:1": "1440x1440", "3:4": "1248x1664", "9:16": "1080x1920", "21:9": "2206x946" },
};

/** 官方 seedanceRatioOptions 顺序与文案 */
export const VIDEO_RATIOS = [
    { value: "16:9", label: "横屏" },
    { value: "9:16", label: "竖屏" },
    { value: "1:1", label: "方形" },
    { value: "4:3", label: "标准横屏" },
    { value: "3:4", label: "标准竖屏" },
    { value: "21:9", label: "宽银幕" },
    { value: "adaptive", label: "自适应" },
] as const;

export const VIDEO_QUALITIES = ["480p", "720p", "1080p"] as const;

function ratioOfSize(size: string): string | null {
    for (const quality of Object.keys(SEEDANCE_PIXELS)) {
        for (const [ratio, value] of Object.entries(SEEDANCE_PIXELS[quality])) {
            if (value === size) return ratio;
        }
    }
    return null;
}

/** 图像设置内容：与官方 image-settings-panel.tsx 同结构，嵌在各自的弹层里 */
export function ImageSettingsContent({
    quality,
    size,
    count,
    format,
    snap16,
    showSize = true,
    showCount = true,
    onQuality,
    onSize,
    onCount,
    onFormat,
    onSnap16,
}: {
    quality: string;
    size: string;
    count: number;
    format: string;
    snap16: boolean;
    showSize?: boolean;
    showCount?: boolean;
    onQuality: (v: string) => void;
    onSize: (v: string) => void;
    onCount: (v: number) => void;
    onFormat: (v: string) => void;
    onSnap16: (v: boolean) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const active: AspectOption = activeAspectOf(size) ?? ASPECT_OPTIONS[0];
    const dims = readSizeDimensions(size, active);
    const setDimension = (key: "width" | "height", raw: string) => {
        const value = Math.max(1, Math.floor(Number(raw.replace(/[^\d]/g, "")) || dims[key]));
        const width = key === "width" ? value : dims.width;
        const height = key === "height" ? value : dims.height;
        onSize(`${alignDimension(width, snap16)}x${alignDimension(height, snap16)}`);
    };

    return (
        <View style={{ gap: 10 }}>
            <Text style={styles.groupLabel}>质量</Text>
            <View style={styles.pillGrid}>
                {QUALITY_OPTIONS.map((q) => (
                    <Pressable
                        key={q.value}
                        onPress={() => onQuality(q.value)}
                        style={[styles.pill, quality === q.value ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                    >
                        <Text style={[styles.pillText, quality === q.value ? { color: c.accent } : null]}>{q.label}</Text>
                    </Pressable>
                ))}
            </View>

            {showSize ? (
                <>
                    <View style={styles.groupHead}>
                        <Text style={styles.groupLabel}>尺寸</Text>
                        <Pressable style={styles.snapRow} onPress={() => onSnap16(!snap16)}>
                            <Text style={styles.snapLabel}>16倍数对齐</Text>
                            <Switch
                                value={snap16}
                                onValueChange={onSnap16}
                                trackColor={{ true: c.accent, false: c.border }}
                                thumbColor="#fff"
                                style={{ transform: [{ scale: 0.8 }] }}
                            />
                        </Pressable>
                    </View>
                    <View style={styles.dimRow}>
                        <View style={styles.dimBox}>
                            <Text style={styles.dimPrefix}>W</Text>
                            <TextInput
                                key={`w-${dims.width}`}
                                defaultValue={String(dims.width)}
                                keyboardType="number-pad"
                                onEndEditing={(e) => setDimension("width", e.nativeEvent.text)}
                                style={styles.dimInput}
                                editable={size !== "auto"}
                                placeholderTextColor={c.textFaint}
                            />
                        </View>
                        <Text style={styles.dimArrow}>↔</Text>
                        <View style={styles.dimBox}>
                            <Text style={styles.dimPrefix}>H</Text>
                            <TextInput
                                key={`h-${dims.height}`}
                                defaultValue={String(dims.height)}
                                keyboardType="number-pad"
                                onEndEditing={(e) => setDimension("height", e.nativeEvent.text)}
                                style={styles.dimInput}
                                editable={size !== "auto"}
                                placeholderTextColor={c.textFaint}
                            />
                        </View>
                    </View>

                    <Text style={styles.groupLabel}>宽高比</Text>
                    <View style={styles.aspectGrid}>
                        {ASPECT_OPTIONS.map((item) => {
                            const value = item.size || item.value;
                            const on = value === size || item.value === size;
                            const ratio = item.width / Math.max(1, item.height);
                            const boxW = item.icon === "auto" ? 0 : ratio >= 1 ? 24 : Math.max(10, 24 * ratio);
                            const boxH = item.icon === "auto" ? 0 : ratio >= 1 ? Math.max(10, 24 / ratio) : 24;
                            return (
                                <Pressable
                                    key={item.value}
                                    onPress={() => onSize(item.size || item.value)}
                                    style={[styles.aspectCell, on ? { borderColor: c.accent } : null]}
                                >
                                    {item.icon === "auto" ? (
                                        <Text style={styles.aspectAuto}>auto</Text>
                                    ) : (
                                        <View style={{ height: 26, justifyContent: "center" }}>
                                            <View style={{ width: boxW, height: boxH, borderWidth: 2, borderColor: on ? c.accent : c.text }} />
                                        </View>
                                    )}
                                    <Text style={[styles.aspectLabel, on ? { color: c.accent } : null]}>{item.label}</Text>
                                </Pressable>
                            );
                        })}
                    </View>
                </>
            ) : null}

            <Text style={styles.groupLabel}>输出格式</Text>
            <View style={styles.pillGrid}>
                {OUTPUT_FORMATS.map((f) => (
                    <Pressable
                        key={f || "default"}
                        onPress={() => onFormat(f)}
                        style={[styles.pill, format === f ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                    >
                        <Text style={[styles.pillText, format === f ? { color: c.accent } : null]}>{f ? imageFormatLabel(f) : "默认"}</Text>
                    </Pressable>
                ))}
            </View>

            {showCount ? (
                <>
                    <Text style={styles.groupLabel}>生成张数</Text>
                    <View style={styles.pillGrid}>
                        {[1, 2, 3, 4].map((n) => (
                            <Pressable
                                key={n}
                                onPress={() => onCount(n)}
                                style={[styles.pill, count === n ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                            >
                                <Text style={[styles.pillText, count === n ? { color: c.accent } : null]}>{n} 张</Text>
                            </Pressable>
                        ))}
                        <View style={[styles.pill, { flexBasis: "48%" }]}>
                            <TextInput
                                key={`count-${count}`}
                                defaultValue={String(count)}
                                keyboardType="number-pad"
                                onEndEditing={(e) => onCount(Math.max(1, Math.min(10, Math.floor(Number(e.nativeEvent.text.replace(/[^\d]/g, "")) || 1))))}
                                style={[styles.pillText, { minWidth: 40, textAlign: "center", padding: 0 }]}
                            />
                        </View>
                    </View>
                </>
            ) : null}
        </View>
    );
}

/** 视频设置内容：清晰度 + 尺寸 + 官方 seedance 比例预设（含像素标签） */
export function VideoSettingsContent({
    quality,
    size,
    onQuality,
    onSize,
}: {
    quality: string;
    size: string;
    onQuality: (v: string) => void;
    onSize: (v: string) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const currentRatio = ratioOfSize(size);
    const pixels = SEEDANCE_PIXELS[quality] ?? SEEDANCE_PIXELS["720p"];
    const dims = /^\d+x\d+$/.test(size) ? size.split("x") : (pixels["16:9"] ?? "1280x720").split("x");
    const setDimension = (key: 0 | 1, raw: string) => {
        const value = Math.max(1, Math.floor(Number(raw.replace(/[^\d]/g, "")) || Number(dims[key])));
        onSize(key === 0 ? `${value}x${dims[1]}` : `${dims[0]}x${value}`);
    };

    return (
        <View style={{ gap: 10 }}>
            <Text style={styles.groupLabel}>清晰度</Text>
            <View style={styles.pillGrid}>
                {VIDEO_QUALITIES.map((q) => (
                    <Pressable
                        key={q}
                        onPress={() => {
                            onQuality(q);
                            if (currentRatio) onSize(SEEDANCE_PIXELS[q][currentRatio]);
                        }}
                        style={[styles.pill, quality === q ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                    >
                        <Text style={[styles.pillText, quality === q ? { color: c.accent } : null]}>{q}</Text>
                    </Pressable>
                ))}
            </View>

            <Text style={styles.groupLabel}>尺寸</Text>
            <View style={styles.dimRow}>
                <View style={styles.dimBox}>
                    <Text style={styles.dimPrefix}>W</Text>
                    <TextInput
                        key={`vw-${dims[0]}`}
                        defaultValue={dims[0]}
                        keyboardType="number-pad"
                        onEndEditing={(e) => setDimension(0, e.nativeEvent.text)}
                        style={styles.dimInput}
                        editable={size !== "adaptive"}
                        placeholderTextColor={c.textFaint}
                    />
                </View>
                <Text style={styles.dimArrow}>↔</Text>
                <View style={styles.dimBox}>
                    <Text style={styles.dimPrefix}>H</Text>
                    <TextInput
                        key={`vh-${dims[1]}`}
                        defaultValue={dims[1]}
                        keyboardType="number-pad"
                        onEndEditing={(e) => setDimension(1, e.nativeEvent.text)}
                        style={styles.dimInput}
                        editable={size !== "adaptive"}
                        placeholderTextColor={c.textFaint}
                    />
                </View>
            </View>

            <View style={styles.aspectGrid}>
                {VIDEO_RATIOS.map((ratio) => {
                    const value = ratio.value === "adaptive" ? "adaptive" : pixels[ratio.value] ?? "";
                    const on = ratio.value === "adaptive" ? size === "adaptive" : value === size || (currentRatio === ratio.value && size !== "adaptive");
                    return (
                        <Pressable
                            key={ratio.value}
                            onPress={() => onSize(value || size)}
                            style={[styles.aspectCell, on ? { borderColor: c.accent } : null]}
                        >
                            <Text style={[styles.aspectLabel, { fontSize: 13 }, on ? { color: c.accent } : null]}>{ratio.label}</Text>
                            <Text style={styles.aspectSub}>{ratio.value === "adaptive" ? "adaptive" : value}</Text>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );
}

export function imageSummary(quality: string, size: string, count: number) {
    return `${imageQualityLabel(quality)} · ${size === "auto" ? "auto" : size} · ${count} 张`;
}

const useStyles = makeStyles((c) => ({
    groupLabel: { color: c.textDim, fontSize: 12, fontWeight: "600" },
    groupHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    pillGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    pill: {
        minWidth: 78,
        height: 38,
        paddingHorizontal: 14,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
    },
    pillText: { color: c.text, fontSize: 13, fontWeight: "600" },
    snapRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    snapLabel: { color: c.textDim, fontSize: 11 },
    dimRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    dimBox: {
        flex: 1,
        height: 40,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 12,
        backgroundColor: c.surfaceAlt,
        paddingHorizontal: 10,
        gap: 6,
    },
    dimPrefix: { color: c.textDim, fontSize: 12, width: 14 },
    dimInput: { flex: 1, color: c.text, fontSize: 14, padding: 0 },
    dimArrow: { color: c.textDim, fontSize: 16 },
    aspectGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    aspectCell: {
        width: "23%",
        minHeight: 72,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingVertical: 6,
    },
    aspectAuto: { color: c.textDim, fontSize: 12, height: 26, textAlignVertical: "center" },
    aspectLabel: { color: c.text, fontSize: 12 },
    aspectSub: { color: c.textFaint, fontSize: 10 },
}));
