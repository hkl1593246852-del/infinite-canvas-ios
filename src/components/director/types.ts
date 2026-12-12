import type { Controls } from "../../lib/skeleton";

export type Ease = "linear" | "in" | "out" | "inOut";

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

export type ObjKind = "character" | "camera";

export type DObject = {
    id: string;
    name: string;
    kind: ObjKind;
    colorHex: string;
    visible: boolean;
    locked: boolean;
    pos: [number, number, number];
    ry: number;
    scale: number;
    poseId: string;
    controls: Controls;
    keys: ObjKey[];
    poseKeys: PoseKey[];
    fov: number;
    /** 摄像机注视目标（objectId）；空 = 手动坐标 */
    targetId?: string;
    /** 摄像机俯仰角（度），对应「机位旋转 X」 */
    pitch?: number;
};

export type SceneSettings = {
    scale: number;
    position: [number, number, number];
    rotation: [number, number, number];
    skyColor: string;
    panoramaRadius: number;
    panoramaYaw: number;
    showLabels: boolean;
    snapToGrid: boolean;
    showGround: boolean;
    /** 网格线（网页端「网格显示」） */
    showGrid: boolean;
};

export const DURATION = 10;

export function defaultScene(light: boolean): SceneSettings {
    return {
        scale: 1,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        skyColor: light ? "#e9edf4" : "#12141a",
        panoramaRadius: 40,
        panoramaYaw: 0,
        showLabels: true,
        snapToGrid: true,
        showGround: true,
        showGrid: true,
    };
}

export const CHARACTER_COLORS = ["#d27b36", "#3c89e8", "#49aa19", "#8b5cf6", "#e05d5d", "#0ea5a5", "#d4a017", "#7c8794"];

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
        fov: 50,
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
