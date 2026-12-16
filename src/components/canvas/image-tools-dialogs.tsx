import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Aperture, Brush, Check, Grid2x2, Minus, Plus, Scissors, ZoomIn, X } from "lucide-react-native";
import {
    ActivityIndicator,
    Image,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    View,
    useWindowDimensions,
} from "react-native";
import Slider from "@react-native-community/slider";

import { getImageSize } from "../../lib/image-ops";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";

export type CropPickerRect = { x: number; y: number; width: number; height: number };
export type AngleParams = { horizontalAngle: number; pitchAngle: number; cameraDistance: number; wideAngle: boolean };

type DialogShellProps = {
    title: string;
    icon: ReactNode;
    onCancel: () => void;
    children: ReactNode;
    footer?: ReactNode;
    maxHeight?: number;
};

function DialogShell({ title, icon, onCancel, children, footer, maxHeight }: DialogShellProps) {
    const styles = useStyles();
    const c = useColors();
    const { width, height } = useWindowDimensions();
    return (
        <Modal visible transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
            <Pressable style={styles.backdrop} onPress={onCancel}>
                <Pressable
                    style={[styles.card, { width: Math.min(width - 24, 520), maxHeight: maxHeight ?? Math.max(360, height * 0.88) }]}
                    onPress={() => undefined}
                >
                    <View style={styles.header}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                            {icon}
                            <Text style={styles.title}>{title}</Text>
                        </View>
                        <Pressable onPress={onCancel} hitSlop={10}>
                            <X size={18} color={c.textDim} strokeWidth={2} />
                        </Pressable>
                    </View>
                    <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                        {children}
                    </ScrollView>
                    {footer ? <View style={styles.footer}>{footer}</View> : null}
                </Pressable>
            </Pressable>
        </Modal>
    );
}

function DialogButton({ title, onPress, primary, disabled }: { title: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
    const styles = useStyles();
    return (
        <Pressable style={[styles.btn, primary ? styles.btnPrimary : null, disabled ? { opacity: 0.45 } : null]} onPress={onPress} disabled={disabled}>
            <Text style={[styles.btnText, primary ? { color: "#ffffff" } : null]}>{title}</Text>
        </Pressable>
    );
}

/** 裁剪：对齐网页端 canvas-node-crop-dialog 的比例预设；裁剪框居中，可用滑杆调整保留范围 */
export function CropDialog({
    uri,
    onCancel,
    onConfirm,
}: {
    uri: string;
    onCancel: () => void;
    onConfirm: (rect: CropPickerRect) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const { width: windowWidth } = useWindowDimensions();
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const [ratioKey, setRatioKey] = useState("free");
    const [amount, setAmount] = useState(0.8);
    useEffect(() => {
        let alive = true;
        getImageSize(uri)
            .then((s) => {
                if (alive) setSize(s);
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [uri]);
    const ratioOptions: { key: string; label: string; ratio?: number }[] = [
        { key: "free", label: "自由" },
        { key: "original", label: "原始" },
        { key: "1:1", label: "1:1", ratio: 1 },
        { key: "4:3", label: "4:3", ratio: 4 / 3 },
        { key: "16:9", label: "16:9", ratio: 16 / 9 },
        { key: "3:4", label: "3:4", ratio: 3 / 4 },
        { key: "9:16", label: "9:16", ratio: 9 / 16 },
    ];
    const ratio = ratioKey === "free" || ratioKey === "original" || !size ? size ? size.width / size.height : 1 : ratioOptions.find((o) => o.key === ratioKey)?.ratio ?? 1;
    let cw = size?.width ?? 0;
    let ch = size?.height ?? 0;
    if (size && ratio > 0) {
        cw = size.width;
        ch = cw / ratio;
        if (ch > size.height) {
            ch = size.height;
            cw = ch * ratio;
        }
        cw = Math.max(8, Math.round(cw * amount));
        ch = Math.max(8, Math.round(ch * amount));
    }
    const maxW = Math.min(windowWidth - 72, 420);
    const aspect = size ? size.width / size.height : 1;
    const previewW = Math.min(maxW, 240 * aspect);
    const previewH = previewW / aspect;
    const confirm = () => {
        if (!size) return;
        const width = Math.max(8, Math.min(size.width, cw));
        const height = Math.max(8, Math.min(size.height, ch));
        onConfirm({ x: Math.round((size.width - width) / 2), y: Math.round((size.height - height) / 2), width, height });
    };
    return (
        <DialogShell
            title="裁剪"
            icon={<Scissors size={17} color={c.text} strokeWidth={2} />}
            onCancel={onCancel}
            footer={
                <>
                    <DialogButton title="取消" onPress={onCancel} />
                    <DialogButton title="裁剪并生成新节点" onPress={confirm} primary disabled={!size} />
                </>
            }
        >
            <View style={{ alignItems: "center", gap: 12 }}>
                {size ? (
                    <View style={{ width: previewW, height: previewH, borderRadius: 12, overflow: "hidden", backgroundColor: c.surfaceAlt }}>
                        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="contain" />
                        <View
                            pointerEvents="none"
                            style={{
                                position: "absolute",
                                left: `${((size.width - cw) / 2 / size.width) * 100}%`,
                                top: `${((size.height - ch) / 2 / size.height) * 100}%`,
                                width: `${(cw / size.width) * 100}%`,
                                height: `${(ch / size.height) * 100}%`,
                                borderWidth: 2,
                                borderColor: c.info,
                            }}
                        />
                    </View>
                ) : (
                    <ActivityIndicator color={c.accent} />
                )}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
                    {ratioOptions.map((opt) => {
                        const on = ratioKey === opt.key;
                        return (
                            <Pressable key={opt.key} style={[styles.pill, on ? { backgroundColor: c.accentSoft, borderColor: c.accent } : null]} onPress={() => setRatioKey(opt.key)}>
                                <Text style={[styles.pillText, on ? { color: c.accent, fontWeight: "700" } : null]}>{opt.label}</Text>
                            </Pressable>
                        );
                    })}
                </View>
                <Text style={styles.dim}>保留范围 {Math.round(amount * 100)}% · 居中裁剪</Text>
                <Slider
                    style={{ width: "100%", height: 28 }}
                    minimumValue={0.3}
                    maximumValue={1}
                    value={amount}
                    onValueChange={setAmount}
                    minimumTrackTintColor={c.accent}
                    maximumTrackTintColor={c.border}
                    thumbTintColor={c.accent}
                />
                {size ? (
                    <Text style={styles.dim}>
                        结果约 {Math.round(cw)} × {Math.round(ch)} px
                    </Text>
                ) : null}
            </View>
        </DialogShell>
    );
}

/** 切图：对齐网页端 canvas-node-split-dialog 的行列切分 */
export function SplitDialog({
    uri,
    onCancel,
    onConfirm,
}: {
    uri: string;
    onCancel: () => void;
    onConfirm: (rows: number, cols: number) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const { width: windowWidth } = useWindowDimensions();
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const [rows, setRows] = useState(2);
    const [cols, setCols] = useState(2);
    useEffect(() => {
        let alive = true;
        getImageSize(uri)
            .then((s) => {
                if (alive) setSize(s);
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [uri]);
    const aspect = size ? size.width / size.height : 1;
    const maxW = Math.min(windowWidth - 72, 380);
    const previewW = Math.min(maxW, 220 * aspect);
    const previewH = previewW / aspect;
    const clamp = (v: number) => Math.max(1, Math.min(12, v));
    return (
        <DialogShell
            title="切图"
            icon={<Grid2x2 size={17} color={c.text} strokeWidth={2} />}
            onCancel={onCancel}
            footer={
                <>
                    <DialogButton title="取消" onPress={onCancel} />
                    <DialogButton title="生成子节点" onPress={() => onConfirm(rows, cols)} primary disabled={!size} />
                </>
            }
        >
            <View style={{ alignItems: "center", gap: 12 }}>
                {size ? (
                    <View style={{ width: previewW, height: previewH, borderRadius: 12, overflow: "hidden", backgroundColor: c.surfaceAlt }}>
                        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="contain" />
                        {Array.from({ length: cols - 1 }).map((_, i) => (
                            <View key={"v" + i} pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: `${((i + 1) / cols) * 100}%`, width: 1, backgroundColor: "rgba(255,255,255,0.85)" }} />
                        ))}
                        {Array.from({ length: rows - 1 }).map((_, i) => (
                            <View key={"h" + i} pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: `${((i + 1) / rows) * 100}%`, height: 1, backgroundColor: "rgba(255,255,255,0.85)" }} />
                        ))}
                    </View>
                ) : (
                    <ActivityIndicator color={c.accent} />
                )}
                <View style={{ flexDirection: "row", gap: 24 }}>
                    {(
                        [
                            { label: "行数", value: rows, set: setRows },
                            { label: "列数", value: cols, set: setCols },
                        ] as const
                    ).map((item) => (
                        <View key={item.label} style={{ alignItems: "center", gap: 6 }}>
                            <Text style={styles.dim}>{item.label}</Text>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                                <Pressable style={styles.stepBtn} onPress={() => item.set(clamp(item.value - 1))} hitSlop={6}>
                                    <Minus size={14} color={c.text} strokeWidth={2} />
                                </Pressable>
                                <Text style={styles.stepValue}>{item.value}</Text>
                                <Pressable style={styles.stepBtn} onPress={() => item.set(clamp(item.value + 1))} hitSlop={6}>
                                    <Plus size={14} color={c.text} strokeWidth={2} />
                                </Pressable>
                            </View>
                        </View>
                    ))}
                </View>
                <Text style={styles.dim}>
                    共 {rows * cols} 张{size ? ` · 每张约 ${Math.floor(size.width / cols)} × ${Math.floor(size.height / rows)} px` : ""}
                </Text>
            </View>
        </DialogShell>
    );
}

/** 放大：对齐网页端 canvas-node-upscale-dialog 的目标像素选项 */
export function UpscaleDialog({
    uri,
    onCancel,
    onConfirm,
}: {
    uri: string;
    onCancel: () => void;
    onConfirm: (targetLongEdge: number) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const [target, setTarget] = useState(2048);
    useEffect(() => {
        let alive = true;
        getImageSize(uri)
            .then((s) => {
                if (!alive) return;
                setSize(s);
                const longEdge = Math.max(s.width, s.height);
                setTarget(longEdge < 1024 ? 1024 : longEdge < 2048 ? 2048 : longEdge < 4096 ? 4096 : 4096);
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [uri]);
    const longEdge = size ? Math.max(size.width, size.height) : 0;
    const out = size ? (target / longEdge) : 1;
    const can = Boolean(size && target > longEdge);
    return (
        <DialogShell
            title="放大"
            icon={<ZoomIn size={17} color={c.text} strokeWidth={2} />}
            onCancel={onCancel}
            footer={
                <>
                    <DialogButton title="取消" onPress={onCancel} />
                    <DialogButton title="放大并生成新节点" onPress={() => can && onConfirm(target)} primary disabled={!can} />
                </>
            }
        >
            <View style={{ gap: 12 }}>
                {size ? (
                    <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 12, padding: 12, gap: 6 }}>
                        <Text style={styles.dim}>
                            源图 {size.width} × {size.height} px
                        </Text>
                        <Text style={styles.dim}>
                            输出约 {Math.max(1, Math.round(size.width * out))} × {Math.max(1, Math.round(size.height * out))} px
                        </Text>
                    </View>
                ) : (
                    <ActivityIndicator color={c.accent} />
                )}
                <View style={{ flexDirection: "row", gap: 8 }}>
                    {[1024, 2048, 4096].map((v) => {
                        const on = target === v;
                        const disabled = Boolean(size && v <= longEdge);
                        return (
                            <Pressable
                                key={v}
                                style={[styles.pill, on ? { backgroundColor: c.accentSoft, borderColor: c.accent } : null, disabled ? { opacity: 0.4 } : null]}
                                onPress={() => !disabled && setTarget(v)}
                                disabled={disabled}
                            >
                                <Text style={[styles.pillText, on ? { color: c.accent, fontWeight: "700" } : null]}>{v === 1024 ? "1K" : v === 2048 ? "2K" : "4K"}</Text>
                            </Pressable>
                        );
                    })}
                </View>
                {size && !can ? <Text style={styles.warn}>当前图片已达到或超过所选像素</Text> : null}
                <Text style={styles.dim}>本地高清插值放大，生成新的图片节点并连接到当前图片。</Text>
            </View>
        </DialogShell>
    );
}

/** AI 多角度：对齐网页端 canvas-node-angle-dialog 的参数和提示词格式 */
export function AngleDialog({
    uri,
    onCancel,
    onConfirm,
}: {
    uri: string;
    onCancel: () => void;
    onConfirm: (params: AngleParams) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const [horizontal, setHorizontal] = useState(30);
    const [pitch, setPitch] = useState(15);
    const [distance, setDistance] = useState(4.8);
    const [wide, setWide] = useState(false);
    const label = `AI 多角度：${horizontal === 0 ? "正面视角" : horizontal > 0 ? `向右旋转 ${horizontal} 度` : `向左旋转 ${Math.abs(horizontal)} 度`}，${pitch === 0 ? "水平视角" : pitch > 0 ? `俯视 ${pitch} 度` : `仰视 ${Math.abs(pitch)} 度`}，镜头距离 ${distance.toFixed(1)}，${wide ? "广角" : "标准"}镜头`;
    return (
        <DialogShell
            title="AI 多角度"
            icon={<Aperture size={17} color={c.text} strokeWidth={2} />}
            onCancel={onCancel}
            footer={
                <>
                    <DialogButton title="取消" onPress={onCancel} />
                    <DialogButton title="生成角度图" onPress={() => onConfirm({ horizontalAngle: horizontal, pitchAngle: pitch, cameraDistance: distance, wideAngle: wide })} primary />
                </>
            }
        >
            <View style={{ gap: 12, alignItems: "center" }}>
                <Image source={{ uri }} style={{ width: 150, height: 150, borderRadius: 12, backgroundColor: c.surfaceAlt }} resizeMode="contain" />
                <Text style={styles.dim}>水平角度 {horizontal}°</Text>
                <Slider style={{ width: "100%", height: 28 }} minimumValue={-90} maximumValue={90} step={15} value={horizontal} onValueChange={setHorizontal} minimumTrackTintColor={c.accent} maximumTrackTintColor={c.border} thumbTintColor={c.accent} />
                <Text style={styles.dim}>俯仰角度 {pitch}°</Text>
                <Slider style={{ width: "100%", height: 28 }} minimumValue={-30} maximumValue={30} step={5} value={pitch} onValueChange={setPitch} minimumTrackTintColor={c.accent} maximumTrackTintColor={c.border} thumbTintColor={c.accent} />
                <Text style={styles.dim}>镜头距离 {distance.toFixed(1)}</Text>
                <Slider style={{ width: "100%", height: 28 }} minimumValue={2} maximumValue={8} step={0.4} value={distance} onValueChange={setDistance} minimumTrackTintColor={c.accent} maximumTrackTintColor={c.border} thumbTintColor={c.accent} />
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <Text style={styles.dim}>广角镜头</Text>
                    <Switch value={wide} onValueChange={setWide} trackColor={{ false: c.border, true: c.accent }} thumbColor="#ffffff" />
                </View>
                <Text style={styles.dim}>{label}</Text>
            </View>
        </DialogShell>
    );
}

/** 局部编辑：网页端画蒙版；原生版先提供提示词 + 参考图生成（使用 images/edits） */
export function MaskEditDialog({
    uri,
    onCancel,
    onConfirm,
}: {
    uri: string;
    onCancel: () => void;
    onConfirm: (prompt: string) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const [prompt, setPrompt] = useState("");
    return (
        <DialogShell
            title="局部编辑"
            icon={<Brush size={17} color={c.text} strokeWidth={2} />}
            onCancel={onCancel}
            footer={
                <>
                    <DialogButton title="取消" onPress={onCancel} />
                    <DialogButton title="生成" onPress={() => prompt.trim() && onConfirm(prompt.trim())} primary disabled={!prompt.trim()} />
                </>
            }
        >
            <View style={{ gap: 12 }}>
                <Image source={{ uri }} style={{ width: "100%", height: 190, borderRadius: 12, backgroundColor: c.surfaceAlt }} resizeMode="contain" />
                <Text style={styles.dim}>描述要修改的内容（基于参考图重新生成，结果会作为新节点放到右侧）</Text>
                <TextInput
                    style={styles.textArea}
                    multiline
                    value={prompt}
                    onChangeText={setPrompt}
                    placeholder="例如：把窗户换成夜景，保留书架和地板"
                    placeholderTextColor={c.textFaint}
                />
            </View>
        </DialogShell>
    );
}

/** 截取音频：输入起止秒数，交给服务端 ffmpeg 生成新的音频节点 */
export function AudioTrimDialog({
    durationSec,
    onCancel,
    onConfirm,
}: {
    durationSec?: number;
    onCancel: () => void;
    onConfirm: (startSec: number, endSec: number) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const total = durationSec && durationSec > 0 ? durationSec : 0;
    const [start, setStart] = useState("0");
    const [end, setEnd] = useState(total ? String(Math.round(total * 10) / 10) : "");
    const startNum = Number(start);
    const endNum = Number(end);
    const valid = Number.isFinite(startNum) && Number.isFinite(endNum) && startNum >= 0 && endNum - startNum >= 0.5 && (!total || endNum <= total + 0.05);
    return (
        <DialogShell
            title="截取音频"
            icon={<Scissors size={17} color={c.text} strokeWidth={2} />}
            onCancel={onCancel}
            footer={
                <>
                    <DialogButton title="取消" onPress={onCancel} />
                    <DialogButton title="截取并生成新节点" onPress={() => valid && onConfirm(startNum, endNum)} primary disabled={!valid} />
                </>
            }
        >
            <View style={{ gap: 12 }}>
                <Text style={styles.dim}>{total ? `音频时长约 ${total.toFixed(1)} 秒` : "填写要保留的起止时间（秒）"}</Text>
                <View style={{ flexDirection: "row", gap: 12 }}>
                    <View style={{ flex: 1, gap: 6 }}>
                        <Text style={styles.dim}>开始（秒）</Text>
                        <TextInput style={styles.input} keyboardType="decimal-pad" value={start} onChangeText={setStart} placeholderTextColor={c.textFaint} />
                    </View>
                    <View style={{ flex: 1, gap: 6 }}>
                        <Text style={styles.dim}>结束（秒）</Text>
                        <TextInput style={styles.input} keyboardType="decimal-pad" value={end} onChangeText={setEnd} placeholderTextColor={c.textFaint} />
                    </View>
                </View>
                {valid ? <Text style={styles.dim}>保留 {Math.max(0, endNum - startNum).toFixed(1)} 秒</Text> : <Text style={styles.warn}>需要有效的起止时间，至少保留 0.5 秒</Text>}
            </View>
        </DialogShell>
    );
}

const useStyles = makeStyles((c) => ({
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", padding: 12 },
    card: {
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        padding: gap.lg,
        gap: gap.md,
    },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    title: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: gap.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
    btn: {
        paddingVertical: 9,
        paddingHorizontal: 14,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    btnPrimary: { backgroundColor: c.accent, borderColor: c.accent },
    btnText: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    pill: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    pillText: { color: c.textDim, fontSize: font.sm },
    dim: { color: c.textDim, fontSize: font.sm, lineHeight: 18, textAlign: "center" },
    warn: { color: c.danger, fontSize: font.xs, lineHeight: 17, textAlign: "center" },
    stepBtn: {
        width: 30,
        height: 30,
        borderRadius: 15,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: c.surfaceAlt,
        borderWidth: 1,
        borderColor: c.border,
    },
    stepValue: { color: c.text, fontSize: font.lg, fontWeight: "700", minWidth: 24, textAlign: "center" },
    textArea: {
        minHeight: 80,
        maxHeight: 160,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
        color: c.text,
        padding: 10,
        fontSize: font.sm,
        textAlignVertical: "top",
    },
    input: {
        height: 40,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
        color: c.text,
        paddingHorizontal: 10,
        fontSize: font.sm,
    },
}));
