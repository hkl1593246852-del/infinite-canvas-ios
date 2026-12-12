import {
    Camera as CameraIcon,
    ChevronDown,
    ChevronRight,
    Eye,
    EyeOff,
    Lock,
    Minus,
    Plus,
    Trash2,
    Unlock,
    X,
} from "lucide-react-native";
import { useState } from "react";
import { Image, Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";

import { POSE_GROUPS, POSES, type Controls } from "../../lib/skeleton";
import { CHANNELS, EASE_HANDLES, type Channel } from "./types";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";
import type { DObject, Ease, SceneSettings } from "./types";

/* ---------------- 通用控件 ---------------- */
export function Step({
    label,
    value,
    min,
    max,
    step = 1,
    digits = 2,
    onChange,
}: {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    digits?: number;
    onChange: (v: number) => void;
}) {
    const styles = useStyles();
    const h = useColors();
    const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
    return (
        <View style={styles.stepRow}>
            <Text style={styles.stepLabel}>{label}</Text>
            <View style={styles.stepper}>
                <Pressable style={styles.stepBtn} onPress={() => onChange(clamp(value - step))} hitSlop={6}>
                    <Minus size={13} color={h.textDim} strokeWidth={2} />
                </Pressable>
                <Text style={styles.stepValue}>{value.toFixed(digits)}</Text>
                <Pressable style={styles.stepBtn} onPress={() => onChange(clamp(value + step))} hitSlop={6}>
                    <Plus size={13} color={h.textDim} strokeWidth={2} />
                </Pressable>
            </View>
        </View>
    );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
    const styles = useStyles();
    const c = useColors();
    return (
        <View style={styles.toggleRow}>
            <Text style={styles.stepLabel}>{label}</Text>
            <Switch
                value={value}
                onValueChange={onChange}
                trackColor={{ false: c.border, true: c.accent }}
                thumbColor="#fff"
                style={{ transform: [{ scale: 0.8 }] }}
            />
        </View>
    );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
    const styles = useStyles();
    return (
        <View style={styles.group}>
            <Text style={styles.groupTitle}>{title}</Text>
            <View style={styles.groupBody}>{children}</View>
        </View>
    );
}

function PanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
    const styles = useStyles();
    const c = useColors();
    return (
        <View style={styles.shell}>
            <View style={styles.shellHead}>
                <Text style={styles.shellTitle}>{title}</Text>
                <Pressable onPress={onClose} hitSlop={10} style={styles.iconBtn}>
                    <X size={16} color={c.textDim} strokeWidth={2} />
                </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: gap.md, gap: gap.md, paddingBottom: 90 }}>{children}</ScrollView>
        </View>
    );
}

/* ---------------- 3D 场景面板 ---------------- */
export function ScenePanel({
    scene,
    onChange,
    onClose,
    panoramas = [],
}: {
    scene: SceneSettings;
    onChange: (patch: Partial<SceneSettings>) => void;
    onClose: () => void;
    panoramas?: { id: string; label: string; uri: string }[];
}) {
    const styles = useStyles();
    const c = useColors();
    return (
        <PanelShell title="3D场景" onClose={onClose}>
            <Step label="场景缩放" value={scene.scale} min={0.1} max={3} step={0.01} onChange={(scale) => onChange({ scale })} />
            {(["X", "Y", "Z"] as const).map((axis, i) => (
                <Step
                    key={`p${axis}`}
                    label={`场景平移 ${axis}`}
                    value={scene.position[i]}
                    min={-20}
                    max={20}
                    step={0.1}
                    onChange={(v) => {
                        const next = [...scene.position] as [number, number, number];
                        next[i] = v;
                        onChange({ position: next });
                    }}
                />
            ))}
            {(["X", "Y", "Z"] as const).map((axis, i) => (
                <Step
                    key={`r${axis}`}
                    label={`场景旋转 ${axis}`}
                    value={scene.rotation[i]}
                    min={-180}
                    max={180}
                    step={1}
                    digits={0}
                    onChange={(v) => {
                        const next = [...scene.rotation] as [number, number, number];
                        next[i] = v;
                        onChange({ rotation: next });
                    }}
                />
            ))}

            <Group title="全景背景">
                <Text style={styles.hint}>全景图来源</Text>
                <View style={styles.poseGrid}>
                    <Pressable
                        onPress={() => onChange({ panoramaUri: undefined })}
                        style={[styles.poseChip, !scene.panoramaUri ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                    >
                        <Text style={[styles.poseText, !scene.panoramaUri ? { color: c.accentText } : null]}>未选择全景图</Text>
                    </Pressable>
                    {panoramas.map((pano) => (
                        <Pressable
                            key={pano.id}
                            onPress={() => onChange({ panoramaUri: pano.uri })}
                            style={[styles.poseChip, scene.panoramaUri === pano.uri ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                        >
                            <Text
                                style={[styles.poseText, scene.panoramaUri === pano.uri ? { color: c.accentText } : null]}
                                numberOfLines={1}
                            >
                                {pano.label}
                            </Text>
                        </Pressable>
                    ))}
                </View>
                {panoramas.length === 0 ? <Text style={styles.hint}>未连接全景图</Text> : null}
                <Text style={styles.hint}>天空颜色</Text>
                <View style={styles.swatchRow}>
                    {["#000000", "#12141a", "#2a3140", "#8fa6c4", "#cfd8e6", "#ffffff"].map((hex) => (
                        <Pressable
                            key={hex}
                            onPress={() => onChange({ skyColor: hex })}
                            style={[
                                styles.swatch,
                                { backgroundColor: hex },
                                scene.skyColor.toLowerCase() === hex ? styles.swatchOn : null,
                            ]}
                        />
                    ))}
                </View>
            </Group>

            <Group title="全景球">
                <Step label="水平旋转" value={scene.panoramaYaw} min={-180} max={180} step={1} digits={0} onChange={(panoramaYaw) => onChange({ panoramaYaw })} />
                <Step label="球形半径" value={scene.panoramaRadius} min={10} max={300} step={1} digits={0} onChange={(panoramaRadius) => onChange({ panoramaRadius })} />
            </Group>

            <Group title="开关项">
                <Toggle label="角色标签" value={scene.showLabels} onChange={(showLabels) => onChange({ showLabels })} />
                <Toggle label="网格吸附" value={scene.snapToGrid} onChange={(snapToGrid) => onChange({ snapToGrid })} />
                <Toggle label="地面" value={scene.showGround} onChange={(showGround) => onChange({ showGround })} />
                <Toggle label="网格显示" value={scene.showGrid} onChange={(showGrid) => onChange({ showGrid })} />
            </Group>

            {scene.showGround ? (
                <Group title="地面">
                    <Step label="透明度" value={scene.groundOpacity} min={0} max={1} step={0.01} onChange={(groundOpacity) => onChange({ groundOpacity })} />
                    <Step label="高度" value={scene.groundHeight} min={-5} max={5} step={0.1} onChange={(groundHeight) => onChange({ groundHeight })} />
                </Group>
            ) : null}
        </PanelShell>
    );
}

/* ---------------- 角色面板 ---------------- */
export function CharacterPanel({
    obj,
    tab,
    onTab,
    onPatch,
    onClose,
    onDelete,
    snapStep = 0.05,
    captures,
    onCapture,
    objects = [],
    onSwitch,
}: {
    obj: DObject;
    tab: "props" | "pose" | "capture";
    onTab: (t: "props" | "pose" | "capture") => void;
    onPatch: (patch: Partial<DObject>) => void;
    onClose: () => void;
    onDelete: () => void;
    snapStep?: number;
    captures?: { uri: string }[];
    onCapture?: () => void;
    objects?: DObject[];
    onSwitch?: (id: string) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const [openGroup, setOpenGroup] = useState<string | null>("左肩");

    const setControl = (key: string, v: number) => onPatch({ controls: { ...obj.controls, [key]: v } });
    const cameras = objects.filter((o) => o.kind === "camera");
    const characters = objects.filter((o) => o.kind === "character");

    return (
        <PanelShell title={obj.kind === "camera" ? "机位" : obj.kind === "prop" ? "物体" : "角色"} onClose={onClose}>
            <View style={styles.tabs}>
                {(obj.kind === "camera" && onCapture ? (["props", "pose", "capture"] as const) : (["props", "pose"] as const)).map((t) => (
                    <Pressable key={t} onPress={() => onTab(t)} style={[styles.tab, tab === t ? styles.tabOn : null]}>
                        <Text style={[styles.tabText, tab === t ? { color: c.accentText } : null]}>
                            {t === "props" ? "属性" : t === "pose" ? "姿势" : "摄像机截图"}
                        </Text>
                    </Pressable>
                ))}
            </View>

            {tab === "capture" ? (
                <Group title="相机截图">
                    <Pressable style={styles.captureBtn} onPress={onCapture}>
                        <CameraIcon size={15} color={c.text} strokeWidth={2} />
                        <Text style={styles.captureBtnText}>当前机位截图</Text>
                    </Pressable>
                    {captures && captures.length ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.captureRow}>
                            {captures.map((cap, i) => (
                                <Image key={String(i)} source={{ uri: cap.uri }} style={styles.captureThumb} />
                            ))}
                        </ScrollView>
                    ) : (
                        <Text style={styles.hint}>当前还没有机位截图，可先从当前机位生成一张预览。</Text>
                    )}
                </Group>
            ) : tab === "props" ? (
                <>
                    <Group title="基本">
                        <View style={styles.stepRow}>
                            <Text style={styles.stepLabel}>名称</Text>
                            <TextInput
                                value={obj.name}
                                onChangeText={(name) => onPatch({ name })}
                                style={styles.nameInput}
                                placeholderTextColor={c.textFaint}
                            />
                        </View>
                        {obj.kind === "character" ? (
                            <>
                                <Text style={styles.stepLabel}>颜色</Text>
                                <View style={styles.swatchRow}>
                                    {["#4F8EF7", "#E0524D", "#E91E63", "#F2A900", "#9C4DCC", "#12B886", "#00B8D9", "#FF7A45"].map((hex) => (
                                        <Pressable
                                            key={hex}
                                            onPress={() => onPatch({ colorHex: hex })}
                                            style={[
                                                styles.swatch,
                                                { backgroundColor: hex },
                                                obj.colorHex === hex ? styles.swatchOn : null,
                                            ]}
                                        />
                                    ))}
                                </View>
                            </>
                        ) : null}
                    </Group>

                    {obj.kind === "character" ? (
                        <Group title="体型">
                            <View style={styles.poseGrid}>
                                {[
                                    ["mannequin", "标准"],
                                    ["female", "女性"],
                                    ["broad", "壮硕"],
                                    ["muscular", "肌肉"],
                                    ["slim", "纤细"],
                                    ["teen", "少年"],
                                    ["child", "小孩"],
                                    ["chibi", "Q 版"],
                                ].map(([key, label]) => (
                                    <Pressable
                                        key={key}
                                        onPress={() => onPatch({ bodyType: key })}
                                        style={[styles.poseChip, obj.bodyType === key ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                    >
                                        <Text style={[styles.poseText, obj.bodyType === key ? { color: c.accentText } : null]}>{label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        </Group>
                    ) : null}

                    {obj.kind === "character" ? (
                        <Group title="群众阵列">
                            <View style={styles.poseGrid}>
                                {[0, 6, 12, 24].map((n) => (
                                    <Pressable
                                        key={n}
                                        onPress={() => onPatch({ crowd: n })}
                                        style={[styles.poseChip, obj.crowd === n ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                    >
                                        <Text style={[styles.poseText, obj.crowd === n ? { color: c.accentText } : null]}>
                                            {n === 0 ? "单人" : n + " 人"}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                            {obj.crowd > 0 ? (
                                <View style={styles.poseGrid}>
                                    {[2.5, 4, 6].map((r) => (
                                        <Pressable
                                            key={r}
                                            onPress={() => onPatch({ crowdRadius: r })}
                                            style={[styles.poseChip, obj.crowdRadius === r ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                        >
                                            <Text style={[styles.poseText, obj.crowdRadius === r ? { color: c.accentText } : null]}>半径 {r}m</Text>
                                        </Pressable>
                                    ))}
                                </View>
                            ) : null}
                        </Group>
                    ) : null}

                    {obj.kind === "camera" ? (
                        <Group title="机位">
                            <Text style={styles.stepLabel}>切换机位</Text>
                            <View style={styles.poseGrid}>
                                {cameras.map((cam) => (
                                    <Pressable
                                        key={cam.id}
                                        onPress={() => onSwitch?.(cam.id)}
                                        style={[styles.poseChip, cam.id === obj.id ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                    >
                                        <Text style={[styles.poseText, cam.id === obj.id ? { color: c.accentText } : null]}>{cam.name}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <Text style={styles.stepLabel}>注视目标</Text>
                            <View style={styles.poseGrid}>
                                <Pressable
                                    onPress={() => onPatch({ targetId: undefined })}
                                    style={[styles.poseChip, !obj.targetId ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                >
                                    <Text style={[styles.poseText, !obj.targetId ? { color: c.accentText } : null]}>手动坐标</Text>
                                </Pressable>
                                {characters.map((ch) => (
                                    <Pressable
                                        key={ch.id}
                                        onPress={() => onPatch({ targetId: ch.id })}
                                        style={[styles.poseChip, obj.targetId === ch.id ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                    >
                                        <Text style={[styles.poseText, obj.targetId === ch.id ? { color: c.accentText } : null]}>{ch.name}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <Step
                                label="机位旋转 X"
                                value={obj.pitch ?? 0}
                                min={-80}
                                max={80}
                                step={1}
                                digits={0}
                                onChange={(v) => onPatch({ pitch: v })}
                            />
                            <Step label="机位旋转 Y" value={obj.ry} min={-180} max={180} step={1} digits={0} onChange={(ry) => onPatch({ ry })} />
                            <Step
                                label="机位旋转 Z"
                                value={obj.roll ?? 0}
                                min={-180}
                                max={180}
                                step={1}
                                digits={0}
                                onChange={(roll) => onPatch({ roll })}
                            />
                        </Group>
                    ) : null}

                    <Group title="变换">
                        <Step label="位置 X" value={obj.pos[0]} min={-20} max={20} step={snapStep} onChange={(v) => onPatch({ pos: [v, obj.pos[1], obj.pos[2]] })} />
                        <Step label="位置 Y" value={obj.pos[1]} min={-5} max={10} step={snapStep} onChange={(v) => onPatch({ pos: [obj.pos[0], v, obj.pos[2]] })} />
                        <Step label="位置 Z" value={obj.pos[2]} min={-20} max={20} step={snapStep} onChange={(v) => onPatch({ pos: [obj.pos[0], obj.pos[1], v] })} />
                        {(["X", "Y", "Z"] as const).map((axis, i) => (
                            <Step
                                key={`rot${axis}`}
                                label={`旋转 ${axis}`}
                                value={i === 1 ? obj.ry + (obj.rotation3?.[1] ?? 0) : (obj.rotation3?.[i] ?? 0)}
                                min={-180}
                                max={180}
                                step={1}
                                digits={0}
                                onChange={(v) => {
                                    const next = [...(obj.rotation3 ?? [0, 0, 0])] as [number, number, number];
                                    if (i === 1) next[1] = v - obj.ry;
                                    else next[i] = v;
                                    onPatch({ rotation3: next });
                                }}
                            />
                        ))}
                        {(["X", "Y", "Z"] as const).map((axis, i) => (
                            <Step
                                key={`scl${axis}`}
                                label={`缩放 ${axis}`}
                                value={(obj.scale3?.[i] ?? 1) * obj.scale}
                                min={0.1}
                                max={5}
                                step={0.01}
                                onChange={(v) => {
                                    const next = [...(obj.scale3 ?? [1, 1, 1])] as [number, number, number];
                                    next[i] = Math.max(0.05, v / Math.max(0.0001, obj.scale));
                                    onPatch({ scale3: next });
                                }}
                            />
                        ))}
                        <Step label="统一缩放" value={obj.scale} min={0.3} max={2.5} step={0.01} onChange={(scale) => onPatch({ scale })} />
                        <Text style={styles.hint}>{snapStep > 0.1 ? "网格吸附：位置按 0.5m 对齐" : "自由摆放：位置按 0.05m 微调"}</Text>
                        {obj.kind === "camera" ? (
                            <Step label="视野" value={obj.fov} min={10} max={120} step={0.1} digits={1} onChange={(fov) => onPatch({ fov })} />
                        ) : null}
                    </Group>
                    <Pressable style={styles.dangerBtn} onPress={onDelete}>
                        <Trash2 size={14} color={c.danger} strokeWidth={2} />
                        <Text style={[styles.dangerText, { color: c.danger }]}>删除这个{obj.kind === "camera" ? "机位" : "角色"}</Text>
                    </Pressable>
                </>
            ) : (
                <>
                    <Group title="姿势预设">
                        <View style={styles.poseGrid}>
                            {POSES.map((p) => {
                                const on = obj.poseId === p.id;
                                return (
                                    <Pressable
                                        key={p.id}
                                        onPress={() => onPatch({ poseId: p.id })}
                                        style={[styles.poseChip, on ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                                    >
                                        <Text style={[styles.poseText, on ? { color: c.accentText } : null]}>{p.label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </Group>

                    <Group title="姿势调节">
                        {POSE_GROUPS.map((g) => {
                            const open = openGroup === g.title;
                            return (
                                <View key={g.title}>
                                    <Pressable style={styles.groupHead} onPress={() => setOpenGroup(open ? null : g.title)}>
                                        {open ? (
                                            <ChevronDown size={13} color={c.textDim} strokeWidth={2} />
                                        ) : (
                                            <ChevronRight size={13} color={c.textDim} strokeWidth={2} />
                                        )}
                                        <Text style={styles.stepLabel}>{g.title}</Text>
                                    </Pressable>
                                    {open
                                        ? g.items.map((it) => (
                                              <Step
                                                  key={it.key}
                                                  label={it.label}
                                                  value={(obj.controls as Controls)[it.key] ?? 0}
                                                  min={it.min}
                                                  max={it.max}
                                                  step={1}
                                                  digits={0}
                                                  onChange={(v) => setControl(it.key, v)}
                                              />
                                          ))
                                        : null}
                                </View>
                            );
                        })}
                    </Group>
                </>
            )}
        </PanelShell>
    );
}

/* ---------------- 左侧场景树 ---------------- */
export function SceneTree({
    objects,
    selectedId,
    onSelect,
    onToggleVisible,
    onToggleLock,
    onAddCharacter,
    onAddCamera,
    onClose,
}: {
    objects: DObject[];
    selectedId: string | null;
    onSelect: (id: string) => void;
    onToggleVisible: (id: string) => void;
    onToggleLock: (id: string) => void;
    onAddCharacter: () => void;
    onAddCamera: () => void;
    onClose: () => void;
}) {
    const styles = useStyles();
    const c = useColors();
    return (
        <PanelShell title="场景" onClose={onClose}>
            <View style={styles.treeActions}>
                <Pressable style={styles.treeAdd} onPress={onAddCharacter}>
                    <Plus size={13} color={c.text} strokeWidth={2} />
                    <Text style={styles.treeAddText}>角色</Text>
                </Pressable>
                <Pressable style={styles.treeAdd} onPress={onAddCamera}>
                    <Plus size={13} color={c.text} strokeWidth={2} />
                    <Text style={styles.treeAddText}>机位</Text>
                </Pressable>
            </View>

            {objects.length === 0 ? <Text style={styles.hint}>场景是空的，先加一个角色。</Text> : null}

            {objects.map((o) => {
                const on = o.id === selectedId;
                return (
                    <Pressable
                        key={o.id}
                        onPress={() => onSelect(o.id)}
                        style={[styles.treeRow, on ? { backgroundColor: c.accentSoft, borderColor: c.accent } : null]}
                    >
                        <View style={[styles.treeDot, { backgroundColor: o.colorHex }]} />
                        <Text style={[styles.treeName, o.visible ? null : { color: c.textFaint }]} numberOfLines={1}>
                            {o.name}
                        </Text>
                        <Pressable onPress={() => onToggleVisible(o.id)} hitSlop={8} style={styles.iconBtn}>
                            {o.visible ? (
                                <Eye size={14} color={c.textDim} strokeWidth={2} />
                            ) : (
                                <EyeOff size={14} color={c.textFaint} strokeWidth={2} />
                            )}
                        </Pressable>
                        <Pressable onPress={() => onToggleLock(o.id)} hitSlop={8} style={styles.iconBtn}>
                            {o.locked ? (
                                <Lock size={13} color={c.accent} strokeWidth={2} />
                            ) : (
                                <Unlock size={13} color={c.textFaint} strokeWidth={2} />
                            )}
                        </Pressable>
                    </Pressable>
                );
            })}
        </PanelShell>
    );
}

/* ---------------- 时间轴 ---------------- */
const EASE_LABEL: Record<Ease, string> = { linear: "匀速", in: "渐入", out: "渐出", inOut: "缓入缓出" };

export function TimelinePanel({
    objects,
    selectedId,
    channel,
    onChannel,
    time,
    duration,
    onSeek,
    onSelect,
    onAddKey,
    onRemoveKey,
    onEase,
    onHandles,
    playing,
    onTogglePlay,
    autoFrame,
    onToggleAutoFrame,
    loop,
    onToggleLoop,
    onExportVideo,
    onExportFrames,
    exporting,
    canExport = true,
    durationSec,
    onDurationChange,
}: {
    objects: DObject[];
    selectedId: string | null;
    channel: Channel;
    onChannel: (c: Channel) => void;
    time: number;
    duration: number;
    onSeek: (t: number) => void;
    onSelect: (id: string) => void;
    onAddKey: () => void;
    onRemoveKey: () => void;
    onEase: (ease: Ease) => void;
    onHandles: (h1: [number, number], h2: [number, number]) => void;
    playing?: boolean;
    onTogglePlay?: () => void;
    autoFrame?: boolean;
    onToggleAutoFrame?: () => void;
    loop?: boolean;
    onToggleLoop?: () => void;
    onExportVideo?: () => void;
    onExportFrames?: () => void;
    exporting?: boolean;
    canExport?: boolean;
    durationSec?: number;
    onDurationChange?: (v: number) => void;
}) {
    const styles = useStyles();
    const c = useColors();
    const [width, setWidth] = useState(1);
    const selected = objects.find((o) => o.id === selectedId) ?? null;
    const pct = Math.max(0, Math.min(1, time / duration));

    return (
        <View style={styles.timeline}>
            <View style={styles.timelineHead}>
                <Pressable style={styles.tlBtn} onPress={onTogglePlay}>
                    <Text style={styles.tlBtnText}>{playing ? "暂停" : "播放"}</Text>
                </Pressable>
                <Pressable style={[styles.tlBtn, autoFrame ? { backgroundColor: c.accentSoft } : null]} onPress={onToggleAutoFrame}>
                    <Text style={styles.tlBtnText}>自动帧</Text>
                </Pressable>
                <Pressable style={[styles.tlBtn, loop ? { backgroundColor: c.accentSoft } : null]} onPress={onToggleLoop}>
                    <Text style={styles.tlBtnText}>循环播放</Text>
                </Pressable>
                <Text style={styles.timelineTime}>{time.toFixed(2)} /</Text>
                <TextInput
                    value={(durationSec ?? duration).toString()}
                    onChangeText={(text) => {
                        const value = Number(text);
                        if (Number.isFinite(value) && value > 0) onDurationChange?.(value);
                    }}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    style={{ width: 42, color: c.textFaint, fontSize: font.xs, textAlign: "center", padding: 0 }}
                />
                <Text style={styles.timelineTime}>s</Text>
                <Pressable
                    style={[styles.tlBtn, { backgroundColor: canExport ? c.accent : c.surfaceAlt }]}
                    onPress={onExportFrames}
                    disabled={exporting || !canExport}
                >
                    <Text style={[styles.tlBtnText, { color: canExport ? c.accentText : c.textFaint }]}>导出帧序列</Text>
                </Pressable>
                <Pressable
                    style={[styles.tlBtn, { backgroundColor: canExport ? c.accent : c.surfaceAlt }]}
                    onPress={onExportVideo}
                    disabled={exporting || !canExport}
                >
                    <Text style={[styles.tlBtnText, { color: canExport ? c.accentText : c.textFaint }]}>
                        {exporting ? "正在导出…" : "导出视频到画布"}
                    </Text>
                </Pressable>
            </View>
            <Text style={styles.hint}>场景轨道</Text>

            <View
                style={styles.ruler}
                onLayout={(e) => setWidth(e.nativeEvent.layout.width || 1)}
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderGrant={(e) => onSeek(Math.min(duration, Math.max(0, (e.nativeEvent.locationX / width) * duration)))}
                onResponderMove={(e) => onSeek(Math.min(duration, Math.max(0, (e.nativeEvent.locationX / width) * duration)))}
            >
                {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                    <View key={f} style={[styles.tick, { left: `${f * 100}%` }]} />
                ))}
                <View style={[styles.playhead, { left: `${pct * 100}%` }]} />
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: gap.sm, paddingVertical: 6 }}>
                {objects.map((o) => {
                    const on = o.id === selectedId;
                    return (
                        <Pressable
                            key={o.id}
                            onPress={() => onSelect(o.id)}
                            style={[styles.track, on ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                        >
                            <View style={[styles.trackDot, { backgroundColor: o.colorHex }]} />
                            <Text style={styles.trackName} numberOfLines={1}>
                                {o.name}
                            </Text>
                            <View style={styles.trackBar}>
                                {(o.tracks?.[channel] ?? []).map((k) => (
                                    <View
                                        key={`k${k.t}`}
                                        style={[styles.keyDot, { left: `${(k.t / duration) * 100}%`, backgroundColor: c.accent }]}
                                    />
                                ))}
                            </View>
                        </Pressable>
                    );
                })}
            </ScrollView>

            {selected ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.channelRow}>
                    <Pressable style={styles.channelChip} onPress={onAddKey}>
                        <Text style={styles.channelText}>打帧</Text>
                    </Pressable>
                    <Pressable style={styles.channelChip} onPress={onRemoveKey}>
                        <Text style={styles.channelText}>删帧</Text>
                    </Pressable>
                    {CHANNELS.map((ch) => (
                        <Pressable
                            key={ch.key}
                            onPress={() => onChannel(ch.key)}
                            style={[styles.channelChip, channel === ch.key ? { backgroundColor: c.accent, borderColor: c.accent } : null]}
                        >
                            <Text style={[styles.channelText, channel === ch.key ? { color: c.accentText } : null]}>
                                {ch.label}
                                {(selected.tracks?.[ch.key] ?? []).length ? ` · ${(selected.tracks[ch.key] ?? []).length}` : ""}
                            </Text>
                        </Pressable>
                    ))}
                </ScrollView>
            ) : null}

            {selected ? (
                <View style={styles.easeRow}>
                    <Text style={styles.hint}>曲线</Text>
                    {(Object.keys(EASE_LABEL) as Ease[]).map((e) => (
                        <Pressable
                            key={e}
                            onPress={() => onEase(e)}
                            style={styles.easeChip}
                        >
                            <Text style={styles.easeText}>{EASE_LABEL[e]}</Text>
                        </Pressable>
                    ))}
                    <Pressable
                        style={styles.easeChip}
                        onPress={() => {
                            const h = EASE_HANDLES.inOut;
                            onHandles(h.h1, h.h2);
                        }}
                    >
                        <Text style={styles.easeText}>贝塞尔</Text>
                    </Pressable>
                    <Step
                        label="h1"
                        value={(selected.tracks?.[channel]?.[0]?.h1 ?? [0.42, 0])[0]}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(v) => {
                            const key = selected.tracks?.[channel]?.[0];
                            onHandles([v, key?.h1[1] ?? 0], key?.h2 ?? [0.58, 1]);
                        }}
                    />
                    <Step
                        label="h2"
                        value={(selected.tracks?.[channel]?.[0]?.h2 ?? [0.58, 1])[0]}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(v) => {
                            const key = selected.tracks?.[channel]?.[0];
                            onHandles(key?.h1 ?? [0.42, 0], [v, key?.h2[1] ?? 1]);
                        }}
                    />
                </View>
            ) : null}
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    shell: {
        flex: 1,
        width: 268,
        backgroundColor: c.surface,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderColor: c.border,
    },
    shellHead: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.md,
        paddingVertical: gap.sm,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    shellTitle: { color: c.text, fontSize: font.md, fontWeight: "600" },
    iconBtn: { padding: 4 },
    group: { backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: gap.sm, gap: 2 },
    groupTitle: { color: c.textDim, fontSize: font.xs, fontWeight: "600", paddingHorizontal: 2, paddingBottom: 2 },
    groupBody: { gap: 2 },
    groupHead: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6 },
    stepRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 30 },
    stepLabel: { color: c.text, fontSize: font.sm },
    stepper: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: c.surface,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
    },
    stepBtn: { width: 26, height: 26, alignItems: "center", justifyContent: "center" },
    stepValue: { color: c.text, fontSize: font.sm, minWidth: 46, textAlign: "center", fontVariant: ["tabular-nums"] },
    toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 34 },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 16 },
    nameInput: {
        flex: 1,
        maxWidth: 150,
        height: 30,
        paddingHorizontal: 8,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
        color: c.text,
        fontSize: font.sm,
        textAlign: "right",
    },
    swatchRow: { flexDirection: "row", gap: gap.sm, paddingVertical: 4, flexWrap: "wrap" },
    swatch: { width: 32, height: 32, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border },
    swatchOn: { borderWidth: 2, borderColor: c.accent },
    captureBtn: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingVertical: 11,
        borderRadius: radius.md,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    captureBtnText: { color: c.text, fontSize: font.sm, fontWeight: "500" },
    captureRow: { flexDirection: "row", gap: gap.sm, paddingVertical: 6 },
    captureThumb: { width: 132, height: 82, borderRadius: radius.sm, backgroundColor: c.surfaceAlt },
    tabs: { flexDirection: "row", backgroundColor: c.surfaceAlt, borderRadius: radius.sm, padding: 3, gap: 3 },
    tab: { flex: 1, paddingVertical: 7, borderRadius: radius.sm - 2, alignItems: "center" },
    tabOn: { backgroundColor: c.accent },
    tabText: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    poseGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    poseChip: {
        paddingHorizontal: 9,
        paddingVertical: 6,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface,
    },
    poseText: { color: c.text, fontSize: font.xs },
    dangerBtn: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingVertical: 10,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.danger,
    },
    dangerText: { fontSize: font.sm, fontWeight: "600" },
    treeActions: { flexDirection: "row", gap: gap.sm },
    treeAdd: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        paddingVertical: 9,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    treeAddText: { color: c.text, fontSize: font.sm },
    treeRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        paddingHorizontal: gap.sm,
        paddingVertical: 9,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.borderSoft,
        backgroundColor: c.surfaceAlt,
    },
    treeDot: { width: 9, height: 9, borderRadius: 5 },
    treeName: { flex: 1, color: c.text, fontSize: font.sm },
    timeline: { backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.border, paddingHorizontal: gap.md, paddingTop: 6, paddingBottom: 2 },
    timelineHead: { flexDirection: "row", alignItems: "center", gap: gap.sm },
    timelineTitle: { color: c.text, fontSize: font.sm, fontWeight: "600" },
    timelineTime: { flex: 1, color: c.textFaint, fontSize: font.xs, fontVariant: ["tabular-nums"] },
    tlBtn: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: radius.sm, backgroundColor: c.chipBg },
    tlBtnText: { color: c.text, fontSize: font.xs },
    ruler: { height: 26, backgroundColor: c.surfaceAlt, borderRadius: radius.sm, marginTop: 6, justifyContent: "center" },
    tick: { position: "absolute", top: 4, bottom: 4, width: 1, backgroundColor: c.border },
    playhead: { position: "absolute", top: 0, bottom: 0, width: 2, backgroundColor: c.accent },
    track: {
        width: 150,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 7,
        paddingVertical: 5,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    trackDot: { width: 7, height: 7, borderRadius: 4 },
    trackName: { color: c.text, fontSize: 10, maxWidth: 44 },
    trackBar: { flex: 1, height: 12, justifyContent: "center" },
    keyDot: { position: "absolute", width: 5, height: 5, transform: [{ rotate: "45deg" }] },
    poseDot: { position: "absolute", width: 5, height: 5, borderRadius: 1 },
    channelRow: { flexDirection: "row", gap: 6, paddingBottom: 4, paddingTop: 2 },
    channelChip: {
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
    },
    channelText: { color: c.textDim, fontSize: 10 },
    easeRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 4 },
    easeChip: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
    },
    easeText: { color: c.textDim, fontSize: 10 },
}));
