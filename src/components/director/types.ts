import type { Controls } from "../../lib/skeleton";

export type Ease = "linear" | "in" | "out" | "inOut";

/** 时间轴通道：位置 XYZ / 三轴旋转 / 三轴缩放 / 姿势 */
export type Channel = "x" | "y" | "z" | "rx" | "ry" | "rz" | "scale" | "sx" | "sy" | "sz" | "pose";

export const CHANNELS: { key: Channel; label: string; step: number; min: number; max: number }[] = [
    { key: "x", label: "位置 X", step: 0.05, min: -30, max: 30 },
    { key: "y", label: "位置 Y", step: 0.05, min: -5, max: 20 },
    { key: "z", label: "位置 Z", step: 0.05, min: -30, max: 30 },
    { key: "rx", label: "旋转 X", step: 1, min: -180, max: 180 },
    { key: "ry", label: "旋转 Y", step: 1, min: -180, max: 180 },
    { key: "rz", label: "旋转 Z", step: 1, min: -180, max: 180 },
    { key: "scale", label: "缩放", step: 0.01, min: 0.2, max: 3 },
    { key: "sx", label: "缩放 X", step: 0.01, min: 0.05, max: 5 },
    { key: "sy", label: "缩放 Y", step: 0.01, min: 0.05, max: 5 },
    { key: "sz", label: "缩放 Z", step: 0.01, min: 0.05, max: 5 },
    { key: "pose", label: "姿势", step: 1, min: 0, max: 19 },
];

/** 单个通道的关键帧；h1/h2 是贝塞尔手柄（x 0..1，y -1..2） */
export type TrackKey = {
    t: number;
    v: number;
    h1: [number, number];
    h2: [number, number];
};

export const EASE_HANDLES: Record<Ease, { h1: [number, number]; h2: [number, number] }> = {
    linear: { h1: [0.25, 0.25], h2: [0.75, 0.75] },
    in: { h1: [0.42, 0], h2: [1, 1] },
    out: { h1: [0, 0], h2: [0.58, 1] },
    inOut: { h1: [0.42, 0], h2: [0.58, 1] },
};

export type TrackMap = Partial<Record<Channel, TrackKey[]>>;

/** 三次贝塞尔求值（控制点 x1,y1,x2,y2），返回 0..1 的缓动值 */
function bezierYatX(x1: number, y1: number, x2: number, y2: number, x: number) {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;
    let lo = 0;
    let hi = 1;
    let s = x;
    for (let i = 0; i < 24; i++) {
        const v = ((ax * s + bx) * s + cx) * s;
        if (Math.abs(v - x) < 1e-4) break;
        if (v < x) lo = s;
        else hi = s;
        s = (lo + hi) / 2;
    }
    return ((ay * s + by) * s + cy) * s;
}

/** 采样一个通道；track 为空时返回 fallback */
export function sampleChannel(track: TrackKey[] | undefined, time: number, fallback: number): number {
    if (!track || track.length === 0) return fallback;
    const s = [...track].sort((a, b) => a.t - b.t);
    if (time <= s[0].t) return s[0].v;
    if (time >= s[s.length - 1].t) return s[s.length - 1].v;
    for (let i = 0; i < s.length - 1; i++) {
        const a = s[i];
        const b = s[i + 1];
        if (time >= a.t && time <= b.t) {
            const span = Math.max(0.0001, b.t - a.t);
            const x = (time - a.t) / span;
            const k = bezierYatX(a.h2[0], a.h2[1], b.h1[0], b.h1[1], x);
            return a.v + (b.v - a.v) * k;
        }
    }
    return s[0].v;
}

export function pushTrackKey(track: TrackKey[] | undefined, key: TrackKey): TrackKey[] {
    const list = track ?? [];
    const near = list.find((k) => Math.abs(k.t - key.t) < 0.08);
    if (near) return list.map((k) => (k === near ? { ...key, h1: near.h1, h2: near.h2 } : k)).sort((a, b) => a.t - b.t);
    return [...list, key].sort((a, b) => a.t - b.t);
}


/** 变换关键帧 */
export type ObjKey = {
    t: number;
    pos: [number, number, number];
    ry: number;
    scale: number;
    ease: Ease;
};

/** 姿势关键帧 */
export type PoseKey = { t: number; poseId: string };

export type ObjKind = "character" | "camera" | "prop";

export type DObject = {
    id: string;
    name: string;
    kind: ObjKind;
    colorHex: string;
    visible: boolean;
    locked: boolean;
    pos: [number, number, number];
    ry: number;
    /** 追加的本地 X/Z 旋转及 Y 基准偏移，旧存档缺省为 [0, 0, 0] */
    rotation3?: [number, number, number];
    /** 非均匀轴向缩放倍率，旧存档缺省为 [1, 1, 1] */
    scale3?: [number, number, number];
    scale: number;
    poseId: string;
    controls: Controls;
    keys: ObjKey[];
    poseKeys: PoseKey[];
    /** 分通道关键帧 */
    tracks: TrackMap;
    /** 群众阵列人数（0 = 单人）与半径 */
    crowd: number;
    crowdRadius: number;
    crowdId?: string;
    /** 体型：mannequin / female / broad / muscular / teen / child / chibi */
    bodyType: string;
    /** 导入的模型 URI（glb/gltf），有值时不画人偶 */
    modelUri?: string;
    /** 几何体：cube / sphere / cylinder / torus / cone / pyramid */
    primitive?: string;
    fov: number;
    /** 摄像机注视目标（objectId）；空 = 手动坐标 */
    targetId?: string;
    /** 摄像机俯仰角（度），对应「机位旋转 X」 */
    pitch?: number;
    /** 摄像机横滚角（度），对应「机位旋转 Z」 */
    roll?: number;
};

export type SceneSettings = {
    scale: number;
    position: [number, number, number];
    rotation: [number, number, number];
    skyColor: string;
    panoramaRadius: number;
    panoramaYaw: number;
    /** 已连接的全景图地址（画布全景图节点 → 存储 URL） */
    panoramaUri?: string;
    showLabels: boolean;
    snapToGrid: boolean;
    showGround: boolean;
    /** 地面透明度（网页端「地面 · 透明度」） */
    groundOpacity: number;
    /** 地面高度（网页端「地面 · 高度」） */
    groundHeight: number;
    /** 网格线（网页端「网格显示」） */
    showGrid: boolean;
};

export const DURATION = 10;

export function defaultScene(light = false): SceneSettings {
    void light;
    return {
        scale: 1,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        skyColor: "#000000",
        panoramaRadius: 60,
        panoramaYaw: 0,
        panoramaUri: undefined,
        showLabels: true,
        snapToGrid: false,
        showGround: true,
        groundOpacity: 0.4,
        groundHeight: 0,
        showGrid: true,
    };
}

export const CHARACTER_COLORS = ["#4F8EF7", "#E0524D", "#E91E63", "#F2A900", "#9C4DCC", "#12B886", "#00B8D9", "#FF7A45"];

let seq = 0;
export function nextId(prefix: string) {
    seq += 1;
    return `${prefix}_${Date.now().toString(36)}${seq}`;
}

export function makeCharacter(index: number): DObject {
    const ring = Math.max(1, 3);
    const a = ((index % ring) / ring) * Math.PI * 2;
    return {
        id: nextId("ch"),
        name: `角色 ${index + 1}`,
        kind: "character",
        colorHex: CHARACTER_COLORS[index % CHARACTER_COLORS.length],
        visible: true,
        locked: false,
        pos: [Math.cos(a) * 1.6, 0, Math.sin(a) * 1.6],
        ry: (a * 180) / Math.PI + 90,
        scale: 1,
        poseId: "stand",
        controls: {},
        keys: [],
        poseKeys: [],
        tracks: {},
        crowd: 0,
        crowdRadius: 4,
        bodyType: "mannequin",
        fov: 50,
    };
}

export function makeProp(index: number, name: string, modelUri: string): DObject {
    return {
        id: nextId("prop"),
        name: name.replace(/\.(glb|gltf)$/i, "") || `模型 ${index + 1}`,
        kind: "prop",
        colorHex: "#8b5cf6",
        visible: true,
        locked: false,
        pos: [0, 0, 0],
        ry: 0,
        scale: 1,
        poseId: "stand",
        controls: {},
        keys: [],
        poseKeys: [],
        tracks: {},
        crowd: 0,
        crowdRadius: 4,
        bodyType: "mannequin",
        fov: 50,
        modelUri,
    };
}

export function makeCamera(index: number): DObject {
    return {
        id: nextId("cam"),
        name: `机位 ${index + 1}`,
        kind: "camera",
        colorHex: "#3c89e8",
        visible: true,
        locked: false,
        pos: (index === 0 ? [0, 1.6, 5.2] : index === 1 ? [3.4, 1.3, 3.2] : [-3.2, 2.2, 3.6]) as [number, number, number],
        ry: index === 0 ? 0 : index === 1 ? -46 : 42,
        scale: 1,
        poseId: "stand",
        controls: {},
        keys: [],
        poseKeys: [],
        tracks: {},
        crowd: 0,
        crowdRadius: 4,
        bodyType: "mannequin",
        fov: index === 0 ? 50 : 40,
    };
}

/** 缓动曲线 */
export function easeOf(kind: Ease, k: number) {
    switch (kind) {
        case "in":
            return k * k;
        case "out":
            return 1 - (1 - k) * (1 - k);
        case "inOut":
            return k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
        default:
            return k;
    }
}

export function sampleKeys(keys: ObjKey[], t: number, fallback: ObjKey): ObjKey {
    if (!keys.length) return fallback;
    const s = [...keys].sort((a, b) => a.t - b.t);
    if (t <= s[0].t) return s[0];
    if (t >= s[s.length - 1].t) return s[s.length - 1];
    for (let i = 0; i < s.length - 1; i++) {
        const a = s[i];
        const b = s[i + 1];
        if (t >= a.t && t <= b.t) {
            const raw = (t - a.t) / Math.max(0.0001, b.t - a.t);
            const k = easeOf(a.ease, raw);
            return {
                t,
                pos: [
                    a.pos[0] + (b.pos[0] - a.pos[0]) * k,
                    a.pos[1] + (b.pos[1] - a.pos[1]) * k,
                    a.pos[2] + (b.pos[2] - a.pos[2]) * k,
                ],
                ry: a.ry + (b.ry - a.ry) * k,
                scale: a.scale + (b.scale - a.scale) * k,
                ease: a.ease,
            };
        }
    }
    return s[0];
}

export function samplePose(keys: PoseKey[], t: number, fallback: string): string {
    if (!keys.length) return fallback;
    const s = [...keys].sort((a, b) => a.t - b.t);
    let cur = s[0].poseId;
    for (const k of s) if (k.t <= t + 1e-6) cur = k.poseId;
    return cur;
}

export function pushObjKey(keys: ObjKey[], key: ObjKey): ObjKey[] {
    const near = keys.find((k) => Math.abs(k.t - key.t) < 0.08);
    if (near) return keys.map((k) => (k === near ? key : k));
    return [...keys, key].sort((a, b) => a.t - b.t);
}

export function pushPoseKey(keys: PoseKey[], key: PoseKey): PoseKey[] {
    const near = keys.find((k) => Math.abs(k.t - key.t) < 0.08);
    if (near) return keys.map((k) => (k === near ? key : k));
    return [...keys, key].sort((a, b) => a.t - b.t);
}

export function hexToRgb(hex: string): [number, number, number] {
    const s = hex.replace("#", "");
    const n = s.length === 3 ? s.split("").map((x) => x + x).join("") : s;
    const v = parseInt(n, 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
