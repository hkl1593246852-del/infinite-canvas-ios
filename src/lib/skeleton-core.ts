/* ============================================================
 * GLB 蒙皮骨架 + 20 套骨骼姿势（与网页端同数据同算法）
 * 算法来源：网页端 director bundle
 *   bone.quaternion = restQuat * eulerXYZ(base) * eulerXYZ(controls)
 *   bone.position  += [0,0, body.offsetY * 39.3700787]
 * 这里做 CPU 蒙皮，结果按姿势缓存成 Float32Array。
 * ============================================================ */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function base64ToBytes(b64: string): Uint8Array {
    const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
    const len = Math.floor((clean.length * 3) / 4);
    const out = new Uint8Array(len);
    let p = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const c1 = B64.indexOf(clean[i]);
        const c2 = B64.indexOf(clean[i + 1]);
        const c3 = B64.indexOf(clean[i + 2]);
        const c4 = B64.indexOf(clean[i + 3]);
        if (p < len) out[p++] = (c1 << 2) | (c2 >> 4);
        if (p < len) out[p++] = ((c2 & 15) << 4) | (c3 >> 2);
        if (p < len) out[p++] = ((c3 & 3) << 6) | c4;
    }
    return out;
}

/* ---------------- mat4（列主序，同 glTF） ---------------- */
const I16 = () => {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
};

function mat4Mul(a: Float32Array | number[], b: Float32Array | number[]): Float32Array {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
            o[c * 4 + r] =
                a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
}

function composeTRS(
    t: readonly number[],
    q: readonly number[],
    s: readonly number[],
    out: Float32Array,
): Float32Array {
    const [x, y, z, w] = q;
    const x2 = x + x;
    const y2 = y + y;
    const z2 = z + z;
    const xx = x * x2;
    const xy = x * y2;
    const xz = x * z2;
    const yy = y * y2;
    const yz = y * z2;
    const zz = z * z2;
    const wx = w * x2;
    const wy = w * y2;
    const wz = w * z2;
    out[0] = (1 - (yy + zz)) * s[0];
    out[1] = (xy + wz) * s[0];
    out[2] = (xz - wy) * s[0];
    out[3] = 0;
    out[4] = (xy - wz) * s[1];
    out[5] = (1 - (xx + zz)) * s[1];
    out[6] = (yz + wx) * s[1];
    out[7] = 0;
    out[8] = (xz + wy) * s[2];
    out[9] = (yz - wx) * s[2];
    out[10] = (1 - (xx + yy)) * s[2];
    out[11] = 0;
    out[12] = t[0];
    out[13] = t[1];
    out[14] = t[2];
    out[15] = 1;
    return out;
}

/** three.js Euler(XYZ) → 四元数 */
function quatFromEulerXYZ(x: number, y: number, z: number): number[] {
    const c1 = Math.cos(x / 2);
    const c2 = Math.cos(y / 2);
    const c3 = Math.cos(z / 2);
    const s1 = Math.sin(x / 2);
    const s2 = Math.sin(y / 2);
    const s3 = Math.sin(z / 2);
    return [
        s1 * c2 * c3 + c1 * s2 * s3,
        c1 * s2 * c3 - s1 * c2 * s3,
        c1 * c2 * s3 + s1 * s2 * c3,
        c1 * c2 * c3 - s1 * s2 * s3,
    ];
}

/** a * b（右乘，同三种 three.js multiplyQuaternions） */
function quatMul(a: readonly number[], b: readonly number[]): number[] {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [
        ax * bw + aw * bx + ay * bz - az * by,
        ay * bw + aw * by + az * bx - ax * bz,
        az * bw + aw * bz + ax * by - ay * bx,
        aw * bw - ax * bx - ay * by - az * bz,
    ];
}

/* ---------------- 数据表 ---------------- */
const DEG = Math.PI / 180;
const INCH = 1 / 0.0254; // 39.3700787 —— body.offsetY 的换算系数

/** gU()：所有姿势共用的基础手臂偏移 */
const BASE_ROT: Record<string, number[]> = {
    Bip001_L_UpperArm_08: [0, 25 * DEG, 0],
    Bip001_R_UpperArm_032: [0, -25 * DEG, 0],
    Bip001_L_Forearm_09: [0, 0, 25 * DEG],
    Bip001_R_Forearm_033: [0, 0, 25 * DEG],
};

/** 角度上限：mannequin 90°，chibi 58°，child 72° */
const LIMIT = 90;
const LIMIT_BY_BODY: Record<string, number> = { chibi: 58, child: 72 };

function poseLimit(bodyType: string) {
    return LIMIT_BY_BODY[bodyType] ?? LIMIT;
}

function nr(v: number, lim = LIMIT) {
    return Math.min(lim, Math.max(-lim, v)) * DEG;
}

function bodyRot(c: Controls, p: string, lim = LIMIT): number[] {
    return [nr(c[`${p}.yaw`] ?? 0, lim), nr(c[`${p}.roll`] ?? 0, lim), -nr(c[`${p}.pitch`] ?? 0, lim)];
}
function headRot(c: Controls, lim = LIMIT): number[] {
    return [nr(c["head.yaw"] ?? 0, lim), nr(c["head.roll"] ?? 0, lim), nr(c["head.pitch"] ?? 0, lim)];
}
function shoulderRot(c: Controls, p: string, lim = LIMIT): number[] {
    return [nr(c[`${p}.twist`] ?? 0, lim), nr(c[`${p}.spread`] ?? 0, lim), -nr(c[`${p}.pitch`] ?? 0, lim)];
}
function hipRot(c: Controls, p: string, lim = LIMIT): number[] {
    return [nr(c[`${p}.twist`] ?? 0, lim), -nr(c[`${p}.spread`] ?? 0, lim), nr(c[`${p}.pitch`] ?? 0, lim)];
}
function handRot(c: Controls, p: string, lim = LIMIT): number[] {
    return [nr(c[`${p}.twist`] ?? 0, lim), nr(c[`${p}.roll`] ?? 0, lim), nr(c[`${p}.pitch`] ?? 0, lim)];
}
function bendRot(c: Controls, key: string, lim = LIMIT): number[] {
    return [0, 0, -nr(c[key] ?? 0, lim)];
}

export type Controls = Record<string, number>;

/** xU(controls)：控制项 → 骨骼欧拉角 */
function controlRotations(c: Controls, lim = LIMIT): Record<string, number[]> {
    return {
        Bip001_Pelvis_03: bodyRot(c, "body", lim),
        Bip001_Spine1_05: bodyRot(c, "torso", lim),
        Bip001_Head_055: headRot(c, lim),
        Bip001_L_UpperArm_08: shoulderRot(c, "leftShoulder", lim),
        Bip001_R_UpperArm_032: shoulderRot(c, "rightShoulder", lim),
        Bip001_L_Forearm_09: bendRot(c, "leftElbow.bend", lim),
        Bip001_R_Forearm_033: bendRot(c, "rightElbow.bend", lim),
        Bip001_L_Hand_010: handRot(c, "leftHand", lim),
        Bip001_R_Hand_034: handRot(c, "rightHand", lim),
        Bip001_L_Thigh_057: hipRot(c, "leftHip", lim),
        Bip001_R_Thigh_061: hipRot(c, "rightHip", lim),
        Bip001_L_Calf_058: bendRot(c, "leftKnee.bend", lim),
        Bip001_R_Calf_062: bendRot(c, "rightKnee.bend", lim),
        Bip001_L_Foot_059: handRot(c, "leftFoot", lim),
        Bip001_R_Foot_063: handRot(c, "rightFoot", lim),
    };
}


/** 体型 → 每根骨的缩放（照抄网页端 vU(bodyType)） */
export const BODY_TYPES = ["mannequin", "female", "broad", "muscular", "slim", "teen", "child", "chibi"] as const;
export type BodyType = (typeof BODY_TYPES)[number];

const BODY_SCALE: Record<string, Record<string, [number, number, number]>> = {
    mannequin: {},
    female: {
        Bip001_Pelvis_03: [1, 1.04, 1.04],
        Bip001_Spine_04: [0.98, 0.9, 0.94],
        Bip001_Spine1_05: [0.98, 1, 1],
        Bip001_L_Clavicle_07: [0.92, 1, 1],
        Bip001_R_Clavicle_031: [0.92, 1, 1],
        Bip001_L_UpperArm_08: [0.9, 0.9, 0.9],
        Bip001_R_UpperArm_032: [0.9, 0.9, 0.9],
        Bip001_L_Forearm_09: [1, 0.88, 0.9],
        Bip001_R_Forearm_033: [1, 0.88, 0.9],
        Bip001_L_Thigh_057: [1, 0.96, 0.96],
        Bip001_R_Thigh_061: [1, 0.96, 0.96],
    },
    broad: {
        Bip001_Pelvis_03: [1.02, 1.12, 1.08],
        Bip001_Spine1_05: [1.02, 1.22, 1.1],
        Bip001_L_Clavicle_07: [1.12, 1, 1],
        Bip001_R_Clavicle_031: [1.12, 1, 1],
        Bip001_L_UpperArm_08: [1, 1.12, 1.12],
        Bip001_R_UpperArm_032: [1, 1.12, 1.12],
        Bip001_L_Forearm_09: [1, 1.08, 1.08],
        Bip001_R_Forearm_033: [1, 1.08, 1.08],
        Bip001_L_Thigh_057: [1.02, 1.1, 1.08],
        Bip001_R_Thigh_061: [1.02, 1.1, 1.08],
    },
    muscular: {
        Bip001_Pelvis_03: [1, 1.04, 1.04],
        Bip001_Spine_04: [1.02, 1.1, 1.06],
        Bip001_Spine1_05: [1.02, 1.26, 1.1],
        Bip001_L_Clavicle_07: [1.16, 1, 1],
        Bip001_R_Clavicle_031: [1.16, 1, 1],
        Bip001_L_UpperArm_08: [1, 1.18, 1.18],
        Bip001_R_UpperArm_032: [1, 1.18, 1.18],
        Bip001_L_Forearm_09: [1, 1.12, 1.12],
        Bip001_R_Forearm_033: [1, 1.12, 1.12],
        Bip001_L_Thigh_057: [1, 1.12, 1.12],
        Bip001_R_Thigh_061: [1, 1.12, 1.12],
    },
    slim: {
        Bip001_Pelvis_03: [0.98, 0.75, 0.9],
        Bip001_Spine_04: [0.98, 1, 1],
        Bip001_Spine1_05: [0.98, 1, 1],
        Bip001_L_Clavicle_07: [0.9, 1, 0.9],
        Bip001_R_Clavicle_031: [0.9, 1, 0.9],
        Bip001_L_UpperArm_08: [0.96, 0.96, 0.96],
        Bip001_R_UpperArm_032: [0.96, 0.96, 0.96],
        Bip001_L_Forearm_09: [1, 1, 0.78],
        Bip001_R_Forearm_033: [1, 1, 0.78],
        Bip001_L_Thigh_057: [1, 0.84, 0.84],
        Bip001_R_Thigh_061: [1, 0.84, 0.84],
    },
    teen: {
        Bip001_Head_055: [1.12, 1.12, 1.12],
        Bip001_Pelvis_03: [0.96, 0.94, 0.94],
        Bip001_Spine1_05: [0.96, 0.94, 0.94],
        Bip001_L_UpperArm_08: [0.96, 0.9, 0.9],
        Bip001_R_UpperArm_032: [0.96, 0.9, 0.9],
        Bip001_L_Thigh_057: [0.96, 0.9, 0.9],
        Bip001_R_Thigh_061: [0.96, 0.9, 0.9],
    },
    child: {
        Bip001_Head_055: [1.34, 1.34, 1.34],
        Bip001_Pelvis_03: [0.88, 0.9, 0.9],
        Bip001_Spine_04: [1.2, 1.2, 1.2],
        Bip001_Spine1_05: [0.84, 0.86, 0.86],
        Bip001_L_UpperArm_08: [0.84, 1.1, 1.1],
        Bip001_R_UpperArm_032: [0.84, 1.1, 1.1],
        Bip001_L_Forearm_09: [1, 0.8, 0.8],
        Bip001_R_Forearm_033: [1, 0.8, 0.8],
        Bip001_L_Thigh_057: [0.7, 0.9, 0.9],
        Bip001_R_Thigh_061: [0.7, 0.9, 0.9],
    },
    /** Q 版：大头、短肢、宽骨盆，与网页端 chibi 体型一致（关节角度上限 58°） */
    chibi: {
        Bip001_Head_055: [1.62, 1.62, 1.62],
        Bip001_Pelvis_03: [1.06, 0.82, 0.96],
        Bip001_Spine_04: [1.1, 0.72, 0.94],
        Bip001_Spine1_05: [1.08, 0.7, 0.92],
        Bip001_L_Clavicle_07: [0.82, 1, 0.92],
        Bip001_R_Clavicle_031: [0.82, 1, 0.92],
        Bip001_L_UpperArm_08: [0.72, 0.8, 0.8],
        Bip001_R_UpperArm_032: [0.72, 0.8, 0.8],
        Bip001_L_Forearm_09: [0.9, 0.68, 0.68],
        Bip001_R_Forearm_033: [0.9, 0.68, 0.68],
        Bip001_L_Thigh_057: [0.66, 0.72, 0.72],
        Bip001_R_Thigh_061: [0.66, 0.72, 0.72],
    },
};

export function bodyScaleOf(bodyType: string) {
    return BODY_SCALE[bodyType] ?? BODY_SCALE.mannequin;
}

export type PoseDef = { id: string; label: string; controls: Controls };

/** 网页端 s1：20 套姿势预设，顺序与数值完全一致 */
export const POSES: PoseDef[] = [
    { id: "stand", label: "站立", controls: {} },
    {
        id: "t-pose",
        label: "T型",
        controls: {
            "leftShoulder.spread": -70,
            "rightShoulder.spread": 70,
            "leftShoulder.pitch": 15,
            "rightShoulder.pitch": 15,
            "leftElbow.bend": 10,
            "rightElbow.bend": 10,
        },
    },
    {
        id: "walk",
        label: "行走",
        controls: {
            "leftShoulder.pitch": 20,
            "rightShoulder.pitch": -20,
            "leftHip.pitch": -20,
            "rightHip.pitch": 20,
            "leftKnee.bend": 12,
            "rightKnee.bend": 4,
        },
    },
    {
        id: "run",
        label: "跑步",
        controls: {
            "leftShoulder.pitch": 42,
            "rightShoulder.pitch": -42,
            "leftHip.pitch": -35,
            "rightHip.pitch": 40,
            "leftKnee.bend": 28,
            "rightKnee.bend": 18,
        },
    },
    {
        id: "sit",
        label: "坐姿",
        controls: {
            "torso.pitch": -10,
            "leftHip.pitch": 80,
            "rightHip.pitch": 80,
            "leftKnee.bend": 90,
            "rightKnee.bend": 90,
        },
    },
    {
        id: "crouch",
        label: "蹲下",
        controls: {
            "body.offsetY": -0.43,
            "body.pitch": -26,
            "torso.pitch": -24,
            "head.pitch": 22,
            "leftHip.pitch": 92,
            "rightHip.pitch": 92,
            "leftKnee.bend": 112,
            "rightKnee.bend": 112,
            "leftShoulder.pitch": 52,
            "rightShoulder.pitch": 50,
            "leftShoulder.spread": -10,
            "rightShoulder.spread": 10,
            "leftElbow.bend": 80,
            "rightElbow.bend": 76,
        },
    },
    {
        id: "kneel-one",
        label: "单膝跪",
        controls: {
            "body.offsetY": -0.42,
            "body.pitch": -16,
            "torso.pitch": -10,
            "head.pitch": 12,
            "leftHip.pitch": 68,
            "leftKnee.bend": 86,
            "leftFoot.pitch": 20,
            "rightHip.pitch": -15,
            "rightKnee.bend": 80,
            "rightFoot.pitch": 60,
            "leftShoulder.pitch": 5,
            "leftShoulder.spread": 10,
            "leftShoulder.twist": -10,
            "leftElbow.bend": 30,
            "rightShoulder.pitch": -18,
            "rightShoulder.spread": 10,
            "rightElbow.bend": 18,
        },
    },
    {
        id: "kneel-two",
        label: "双膝跪",
        controls: {
            "body.offsetY": -0.4,
            "body.pitch": 2,
            "torso.pitch": 8,
            "head.pitch": -2,
            "leftShoulder.pitch": -10,
            "rightShoulder.pitch": -10,
            "leftShoulder.spread": -5,
            "rightShoulder.spread": 5,
            "leftElbow.bend": 8,
            "rightElbow.bend": 8,
            "leftHip.pitch": -8,
            "rightHip.pitch": -8,
            "leftKnee.bend": 126,
            "rightKnee.bend": 126,
            "leftFoot.pitch": -20,
            "rightFoot.pitch": -20,
        },
    },
    {
        id: "hands-on-hips",
        label: "叉腰",
        controls: {
            "leftShoulder.pitch": -36,
            "rightShoulder.pitch": -36,
            "leftShoulder.spread": 0,
            "rightShoulder.spread": 0,
            "leftShoulder.twist": 80,
            "rightShoulder.twist": -80,
            "leftElbow.bend": 86,
            "rightElbow.bend": 86,
            "leftHand.roll": -35,
            "rightHand.roll": 35,
        },
    },
    {
        id: "lean",
        label: "倚靠",
        controls: { "body.roll": -10, "leftHip.spread": -8, "rightHip.spread": 8, "head.roll": 6 },
    },
    {
        id: "bow",
        label: "鞠躬",
        controls: {
            "body.pitch": -46,
            "torso.pitch": -10,
            "head.pitch": 20,
            "leftHip.pitch": 49,
            "rightHip.pitch": 49,
            "leftShoulder.pitch": 5,
            "rightShoulder.pitch": 5,
            "leftShoulder.spread": 10,
            "rightShoulder.spread": -10,
            "leftElbow.bend": 12,
            "rightElbow.bend": 12,
        },
    },
    {
        id: "think",
        label: "思考",
        controls: {
            "rightShoulder.pitch": 8,
            "rightShoulder.spread": 0,
            "rightShoulder.twist": -40,
            "rightElbow.bend": 90,
            "rightHand.roll": -40,
            "rightHand.pitch": 15,
            "rightHand.twist": -10,
            "leftShoulder.pitch": 8,
            "leftShoulder.spread": 0,
            "leftShoulder.twist": 40,
            "leftElbow.bend": 90,
        },
    },
    {
        id: "fight",
        label: "格斗",
        controls: {
            "body.yaw": -10,
            "body.pitch": 5,
            "torso.yaw": 8,
            "head.yaw": 8,
            "leftShoulder.pitch": 48,
            "leftShoulder.spread": -16,
            "leftShoulder.twist": 22,
            "rightShoulder.pitch": 30,
            "rightShoulder.spread": 0,
            "rightShoulder.twist": -22,
            "leftElbow.bend": 86,
            "rightElbow.bend": 84,
            "leftHip.spread": -18,
            "rightHip.spread": 22,
            "leftHip.pitch": 4,
            "rightHip.pitch": -6,
            "leftKnee.bend": 12,
            "rightKnee.bend": 18,
        },
    },
    {
        id: "kick",
        label: "踢球",
        controls: {
            "leftHip.pitch": -8,
            "rightHip.pitch": 58,
            "rightKnee.bend": 35,
            "leftShoulder.pitch": 18,
            "rightShoulder.pitch": -24,
        },
    },
    {
        id: "throw",
        label: "投掷",
        controls: {
            "body.offsetY": -0.12,
            "body.pitch": 5,
            "body.yaw": 14,
            "torso.yaw": -10,
            "head.yaw": 8,
            "rightShoulder.pitch": 76,
            "rightShoulder.spread": -14,
            "rightShoulder.twist": 28,
            "rightElbow.bend": 86,
            "rightHand.roll": 18,
            "rightHand.pitch": -12,
            "leftShoulder.pitch": 34,
            "leftShoulder.spread": 10,
            "leftShoulder.twist": 8,
            "leftElbow.bend": 54,
            "leftHand.pitch": -10,
            "leftHip.spread": -12,
            "rightHip.spread": 18,
            "leftHip.pitch": 24,
            "rightHip.pitch": -10,
            "leftKnee.bend": 30,
            "rightKnee.bend": 14,
            "leftFoot.pitch": -8,
            "rightFoot.roll": 6,
        },
    },
    {
        id: "push",
        label: "推进",
        controls: {
            "body.offsetY": -0.16,
            "body.pitch": 5,
            "body.yaw": 38,
            "torso.pitch": -4,
            "head.pitch": 6,
            "leftShoulder.pitch": 92,
            "rightShoulder.pitch": 92,
            "leftShoulder.spread": -11,
            "rightShoulder.spread": 11,
            "leftShoulder.twist": 6,
            "rightShoulder.twist": -6,
            "leftElbow.bend": 6,
            "rightElbow.bend": 6,
            "leftHand.pitch": -14,
            "rightHand.pitch": -14,
            "leftHip.spread": -12,
            "rightHip.spread": 14,
            "leftHip.pitch": 38,
            "rightHip.pitch": -20,
            "leftKnee.bend": 42,
            "rightKnee.bend": 20,
            "leftFoot.pitch": -6,
            "rightFoot.roll": 8,
        },
    },
    {
        id: "wave",
        label: "招手",
        controls: {
            "rightShoulder.pitch": 60,
            "rightShoulder.spread": 0,
            "rightShoulder.twist": 30,
            "rightElbow.bend": 90,
            "rightHand.roll": -20,
            "rightHand.pitch": 12,
            "rightHand.twist": 10,
            "leftShoulder.pitch": -10,
            "leftShoulder.spread": 8,
            "leftElbow.bend": 18,
            "leftHand.pitch": -8,
        },
    },
    { id: "reach", label: "伸手", controls: { "rightShoulder.pitch": 50, "rightElbow.bend": 12, "body.pitch": 0 } },
    {
        id: "cross-arms",
        label: "抱臂",
        controls: {
            "leftShoulder.pitch": 50,
            "leftShoulder.spread": -55,
            "leftShoulder.twist": 75,
            "leftElbow.bend": 50,
            "leftHand.roll": 0,
            "leftHand.pitch": -10,
            "rightShoulder.pitch": 90,
            "rightShoulder.spread": 55,
            "rightShoulder.twist": -45,
            "rightElbow.bend": 50,
            "rightHand.roll": 18,
            "rightHand.pitch": -10,
        },
    },
    {
        id: "phone",
        label: "看手机",
        controls: {
            "head.pitch": 18,
            "rightShoulder.pitch": 20,
            "rightShoulder.spread": -4,
            "rightShoulder.twist": -30,
            "rightElbow.bend": 82,
            "rightHand.roll": -30,
            "rightHand.pitch": 14,
            "rightHand.twist": 60,
            "leftShoulder.pitch": -10,
            "leftShoulder.spread": 8,
            "leftElbow.bend": 16,
            "leftHand.pitch": -8,
        },
    },
];

export const POSE_BY_ID: Record<string, PoseDef> = Object.fromEntries(POSES.map((p) => [p.id, p]));

/** 姿势调节分组（网页端 11 组） */
export const POSE_GROUPS: { title: string; items: { key: string; label: string; min: number; max: number }[] }[] = [
    { title: "身体", items: [{ key: "body.pitch", label: "前倾", min: -90, max: 90 }, { key: "body.yaw", label: "转身", min: -90, max: 90 }, { key: "body.roll", label: "侧倾", min: -90, max: 90 }] },
    { title: "躯干", items: [{ key: "torso.pitch", label: "前倾", min: -90, max: 90 }, { key: "torso.yaw", label: "扭转", min: -90, max: 90 }, { key: "torso.roll", label: "侧倾", min: -90, max: 90 }] },
    { title: "头部", items: [{ key: "head.pitch", label: "点头", min: -90, max: 90 }, { key: "head.yaw", label: "转头", min: -90, max: 90 }, { key: "head.roll", label: "歪头", min: -90, max: 90 }] },
    { title: "左肩", items: [{ key: "leftShoulder.pitch", label: "前举", min: -90, max: 90 }, { key: "leftShoulder.spread", label: "外展", min: -90, max: 90 }, { key: "leftShoulder.twist", label: "扭转", min: -90, max: 90 }] },
    { title: "右肩", items: [{ key: "rightShoulder.pitch", label: "前举", min: -90, max: 90 }, { key: "rightShoulder.spread", label: "外展", min: -90, max: 90 }, { key: "rightShoulder.twist", label: "扭转", min: -90, max: 90 }] },
    { title: "左肘", items: [{ key: "leftElbow.bend", label: "弯曲", min: -90, max: 90 }] },
    { title: "右肘", items: [{ key: "rightElbow.bend", label: "弯曲", min: -90, max: 90 }] },
    { title: "左髋", items: [{ key: "leftHip.pitch", label: "前抬", min: -90, max: 90 }, { key: "leftHip.spread", label: "外展", min: -90, max: 90 }, { key: "leftHip.twist", label: "扭转", min: -90, max: 90 }] },
    { title: "右髋", items: [{ key: "rightHip.pitch", label: "前抬", min: -90, max: 90 }, { key: "rightHip.spread", label: "外展", min: -90, max: 90 }, { key: "rightHip.twist", label: "扭转", min: -90, max: 90 }] },
    { title: "左膝", items: [{ key: "leftKnee.bend", label: "弯曲", min: -90, max: 90 }] },
    { title: "右膝", items: [{ key: "rightKnee.bend", label: "弯曲", min: -90, max: 90 }] },
];

/* ---------------- GLB 解析 ---------------- */
type GltfNode = {
    name?: string;
    children?: number[];
    mesh?: number;
    skin?: number;
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    matrix?: number[];
};
type GltfAccessor = {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    normalized?: boolean;
};
type GltfJson = {
    nodes: GltfNode[];
    scenes: { nodes: number[] }[];
    scene?: number;
    accessors: GltfAccessor[];
    bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
    meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
    skins?: { joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
};

const COMP_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function sanitize(name: string) {
    return name.replace(/[^A-Za-z0-9_]/g, "_");
}

function readAccessor(dv: DataView, gltf: GltfJson, binStart: number, idx: number): Float32Array | Uint32Array | Uint16Array | Uint8Array {
    const acc = gltf.accessors[idx];
    const n = TYPE_N[acc.type] ?? 1;
    const cs = COMP_SIZE[acc.componentType] ?? 4;
    const bv = gltf.bufferViews[acc.bufferView ?? 0];
    const base = binStart + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : n * cs;
    const cnt = acc.count * n;

    const out =
        acc.componentType === 5126
            ? new Float32Array(cnt)
            : acc.componentType === 5125
              ? new Uint32Array(cnt)
              : acc.componentType === 5123
                ? new Uint16Array(cnt)
                : new Uint8Array(cnt);

    for (let i = 0; i < acc.count; i++) {
        const off = base + i * stride;
        for (let k = 0; k < n; k++) {
            const o = off + k * cs;
            let v = 0;
            if (acc.componentType === 5126) v = dv.getFloat32(o, true);
            else if (acc.componentType === 5125) v = dv.getUint32(o, true);
            else if (acc.componentType === 5123) v = dv.getUint16(o, true);
            else if (acc.componentType === 5121) v = dv.getUint8(o);
            (out as unknown as { [i: number]: number })[i * n + k] = v;
        }
    }
    return out;
}

export type Skeleton = {
    /** 每个节点的静止局部矩阵（16 列主序） */
    restLocal: Float32Array;
    parents: Int32Array;
    order: number[]; // 拓扑序，父在前
    nodeCount: number;
    /** 骨骼名 → 节点下标 */
    boneNode: Record<string, number>;
    /** 蒙皮 joints（节点下标），长度 = 骨骼数 */
    joints: number[];
    ibm: Float32Array;
    /** 绑定姿势顶点（原始单位） */
    bindPos: Float32Array;
    /** 绑定姿势法线（顶点法线），没有就 null */
    bindNormals: Float32Array | null;
    indices: Uint32Array;
    joints0: Uint16Array;
    weights0: Float32Array;
    vertexCount: number;
    /** 归一化矩阵：把蒙皮结果转到「米、Y 轴向上、脚在 0」 */
    norm: Float32Array;
    /** 静止姿势蒙皮结果（已归一化，米） */
    rest: Float32Array;
    height: number;
};

export function parseGlb(bytes: Uint8Array): Skeleton {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("不是 GLB 文件");

    const jsonLen = dv.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as GltfJson;
    const binStart = 20 + jsonLen + 8;

    const nodes = gltf.nodes;
    const nodeCount = nodes.length;

    // 父子
    const parents = new Int32Array(nodeCount).fill(-1);
    nodes.forEach((n, i) => (n.children ?? []).forEach((ch) => (parents[ch] = i)));

    // 拓扑序（父在前）
    const order: number[] = [];
    const seen = new Uint8Array(nodeCount);
    const visit = (i: number) => {
        if (seen[i]) return;
        const p = parents[i];
        if (p >= 0) visit(p);
        seen[i] = 1;
        order.push(i);
    };
    for (let i = 0; i < nodeCount; i++) visit(i);

    // 静止局部矩阵
    const restLocal = new Float32Array(16 * nodeCount);
    nodes.forEach((n, i) => {
        const o = i * 16;
        if (n.matrix) {
            for (let k = 0; k < 16; k++) restLocal[o + k] = n.matrix[k];
            return;
        }
        const t = n.translation ?? [0, 0, 0];
        const r = n.rotation ?? [0, 0, 0, 1];
        const s = n.scale ?? [1, 1, 1];
        const m = composeTRS(t, r, s, new Float32Array(16));
        for (let k = 0; k < 16; k++) restLocal[o + k] = m[k];
    });

    const skin = gltf.skins?.[0];
    if (!skin) throw new Error("GLB 没有蒙皮");
    const joints = skin.joints.slice();
    const ibm = readAccessor(dv, gltf, binStart, skin.inverseBindMatrices ?? 0) as Float32Array;

    const boneNode: Record<string, number> = {};
    joints.forEach((ni, k) => {
        const raw = nodes[ni].name ?? `bone_${k}`;
        boneNode[sanitize(raw)] = k;
    });

    const prim = gltf.meshes[0].primitives[0];
    const bindPos = readAccessor(dv, gltf, binStart, prim.attributes.POSITION) as Float32Array;
    const bindNormals =
        prim.attributes.NORMAL !== undefined ? (readAccessor(dv, gltf, binStart, prim.attributes.NORMAL) as Float32Array) : null;
    const indices = readAccessor(dv, gltf, binStart, prim.indices ?? 0) as Uint32Array;
    const joints0 = readAccessor(dv, gltf, binStart, prim.attributes.JOINTS_0) as Uint16Array;
    const weights0 = readAccessor(dv, gltf, binStart, prim.attributes.WEIGHTS_0) as Float32Array;
    const vertexCount = bindPos.length / 3;

    // 世界矩阵（静止）
    const world = new Float32Array(16 * nodeCount);
    for (const i of order) {
        const p = parents[i];
        const local = restLocal.subarray(i * 16, i * 16 + 16);
        if (p < 0) world.set(local, i * 16);
        else world.set(mat4Mul(world.subarray(p * 16, p * 16 + 16), local), i * 16);
    }

    // 静止关节矩阵
    const jointMat = new Float32Array(16 * joints.length);
    joints.forEach((ni, k) => {
        const w = world.subarray(ni * 16, ni * 16 + 16);
        const b = ibm.subarray(k * 16, k * 16 + 16);
        jointMat.set(mat4Mul(w, b), k * 16);
    });

    const rawRest = skinVertices(bindPos, joints0, weights0, jointMat, vertexCount);

    // 归一化：判轴 + 缩放到 1.82m + 脚落 0
    const box = bounds(rawRest);
    const extY = box.max[1] - box.min[1];
    const extZ = box.max[2] - box.min[2];
    const zUp = extZ > extY * 1.25;

    const rot = I16();
    if (zUp) {
        // Z-up → Y-up：绕 X 轴 -90°
        rot[5] = 0;
        rot[6] = -1;
        rot[9] = 1;
        rot[10] = 0;
    }
    // 目标身高：GLB 原始数值就是 1.8212 米（min/max Y），先取绝对尺度
    const targetH = 1.82;
    const s = extY > 1e-6 ? targetH / (zUp ? extZ : extY) : 0.01;

    // 旋转+缩放后的包围盒
    const tmp = new Float32Array(vertexCount * 3);
    for (let v = 0; v < vertexCount; v++) {
        const x = rawRest[v * 3];
        const y = rawRest[v * 3 + 1];
        const z = rawRest[v * 3 + 2];
        tmp[v * 3] = (rot[0] * x + rot[4] * y + rot[8] * z) * s;
        tmp[v * 3 + 1] = (rot[1] * x + rot[5] * y + rot[9] * z) * s;
        tmp[v * 3 + 2] = (rot[2] * x + rot[6] * y + rot[10] * z) * s;
    }
    const b2 = bounds(tmp);
    const dx = -((b2.min[0] + b2.max[0]) / 2);
    const dy = -b2.min[1];
    const dz = -((b2.min[2] + b2.max[2]) / 2);

    // norm = T * S * R
    const sc = I16();
    sc[0] = sc[5] = sc[10] = s;
    const tr = I16();
    tr[12] = dx;
    tr[13] = dy;
    tr[14] = dz;
    const norm = mat4Mul(tr, mat4Mul(sc, rot));

    // 归一化后的静止姿势
    const rest = new Float32Array(vertexCount * 3);
    for (let v = 0; v < vertexCount; v++) {
        const x = rawRest[v * 3];
        const y = rawRest[v * 3 + 1];
        const z = rawRest[v * 3 + 2];
        rest[v * 3] = norm[0] * x + norm[4] * y + norm[8] * z + norm[12];
        rest[v * 3 + 1] = norm[1] * x + norm[5] * y + norm[9] * z + norm[13];
        rest[v * 3 + 2] = norm[2] * x + norm[6] * y + norm[10] * z + norm[14];
    }
    const rb = bounds(rest);

    return {
        restLocal,
        parents,
        order,
        nodeCount,
        boneNode,
        joints,
        ibm,
        bindPos,
        bindNormals,
        indices,
        joints0,
        weights0,
        vertexCount,
        norm,
        rest,
        height: rb.max[1] - rb.min[1] || targetH,
    };
}

function bounds(arr: Float32Array) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < arr.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            const v = arr[i + k];
            if (v < min[k]) min[k] = v;
            if (v > max[k]) max[k] = v;
        }
    }
    return { min, max };
}

function skinVertices(
    pos: Float32Array,
    j0: Uint16Array,
    w0: Float32Array,
    jointMat: Float32Array,
    vertexCount: number,
): Float32Array {
    const out = new Float32Array(vertexCount * 3);
    for (let v = 0; v < vertexCount; v++) {
        const x = pos[v * 3];
        const y = pos[v * 3 + 1];
        const z = pos[v * 3 + 2];
        let ox = 0;
        let oy = 0;
        let oz = 0;
        let wsum = 0;
        for (let k = 0; k < 4; k++) {
            const w = w0[v * 4 + k];
            if (w <= 0) continue;
            const m = j0[v * 4 + k] * 16;
            ox += w * (jointMat[m] * x + jointMat[m + 4] * y + jointMat[m + 8] * z + jointMat[m + 12]);
            oy += w * (jointMat[m + 1] * x + jointMat[m + 5] * y + jointMat[m + 9] * z + jointMat[m + 13]);
            oz += w * (jointMat[m + 2] * x + jointMat[m + 6] * y + jointMat[m + 10] * z + jointMat[m + 14]);
            wsum += w;
        }
        if (wsum < 1e-5) {
            out[v * 3] = x;
            out[v * 3 + 1] = y;
            out[v * 3 + 2] = z;
        } else {
            out[v * 3] = ox / wsum;
            out[v * 3 + 1] = oy / wsum;
            out[v * 3 + 2] = oz / wsum;
        }
    }
    return out;
}

/* ---------------- 蒙皮执行 + 缓存 ---------------- */
const poseCache = new Map<string, Float32Array>();
const normalCache = new Map<string, Float32Array>();

export function controlsKey(poseId: string, overrides: Controls, bodyType = "mannequin"): string {
    const keys = Object.keys(overrides).sort();
    const body = bodyType === "mannequin" ? "" : "|" + bodyType;
    if (!keys.length) return poseId + body;
    return `${poseId}${body}|${keys.map((k) => `${k}=${Math.round(overrides[k] * 10) / 10}`).join(",")}`;
}

/**
 * 计算某个姿势下的顶点（米、Y 轴向上、脚在 0）。
 * 结果按 key 缓存，重复调用不重算。
 */
export function poseVertices(sk: Skeleton, poseId: string, overrides: Controls = {}, bodyType = "mannequin"): Float32Array {
    const key = controlsKey(poseId, overrides, bodyType);
    const hit = poseCache.get(key);
    if (hit) return hit;

    const merged: Controls = { ...(POSE_BY_ID[poseId]?.controls ?? {}), ...overrides };
    const rotations = controlRotations(merged, poseLimit(bodyType));
    const offsetY = (merged["body.offsetY"] ?? 0) * INCH;

    // 局部矩阵
    const local = new Float32Array(sk.restLocal);
    const applyBone = (name: string, euler: number[]) => {
        const k = sk.boneNode[name];
        if (k === undefined) return;
        const o = sk.joints[k] * 16;
        // 取现有四元数（从局部矩阵还原）
        const q0 = quatFromMatrix(local.subarray(o, o + 16));
        let q = q0;
        const base = BASE_ROT[name];
        if (base) q = quatMul(q, quatFromEulerXYZ(base[0], base[1], base[2]));
        if (euler[0] || euler[1] || euler[2]) q = quatMul(q, quatFromEulerXYZ(euler[0], euler[1], euler[2]));
        // 写回旋转（保留原缩放）
        const sx = Math.hypot(local[o], local[o + 1], local[o + 2]);
        const sy = Math.hypot(local[o + 4], local[o + 5], local[o + 6]);
        const sz = Math.hypot(local[o + 8], local[o + 9], local[o + 10]);
        composeTRS([local[o + 12], local[o + 13], local[o + 14]], q, [sx, sy, sz], local.subarray(o, o + 16) as Float32Array);
    };

    for (const name of Object.keys(BASE_ROT)) applyBone(name, [0, 0, 0]);
    for (const name of Object.keys(rotations)) applyBone(name, rotations[name]);

    // 体型：按骨缩放（网页端 vU 表）
    const bodyScale = bodyScaleOf(bodyType);
    if (Object.keys(bodyScale).length) {
        for (const [boneName, f] of Object.entries(bodyScale)) {
            const k = sk.boneNode[boneName];
            if (k === undefined) continue;
            const o = sk.joints[k] * 16;
            for (let col = 0; col < 3; col++) {
                local[o + col * 4] *= f[col];
                local[o + col * 4 + 1] *= f[col];
                local[o + col * 4 + 2] *= f[col];
            }
        }
    }

    // body.offsetY：加在 Pelvis 局部 Z
    if (offsetY !== 0) {
        const k = sk.boneNode["Bip001_Pelvis_03"];
        if (k !== undefined) local[sk.joints[k] * 16 + 14] += offsetY;
    }

    // 世界矩阵
    const world = new Float32Array(16 * sk.nodeCount);
    for (const i of sk.order) {
        const p = sk.parents[i];
        const lm = local.subarray(i * 16, i * 16 + 16);
        if (p < 0) world.set(lm, i * 16);
        else world.set(mat4Mul(world.subarray(p * 16, p * 16 + 16), lm), i * 16);
    }

    // 关节矩阵 = norm * world * ibm
    const jointMat = new Float32Array(16 * sk.joints.length);
    for (let k = 0; k < sk.joints.length; k++) {
        const w = world.subarray(sk.joints[k] * 16, sk.joints[k] * 16 + 16);
        const b = sk.ibm.subarray(k * 16, k * 16 + 16);
        jointMat.set(mat4Mul(sk.norm, mat4Mul(w, b)), k * 16);
    }

    const out = skinVertices(sk.bindPos, sk.joints0, sk.weights0, jointMat, sk.vertexCount);
    poseCache.set(key, out);

    // 顶点法线蒙皮（只取旋转部分，最后归一化）
    if (sk.bindNormals) {
        const n0 = sk.bindNormals;
        const outNormals = new Float32Array(sk.vertexCount * 3);
        for (let v = 0; v < sk.vertexCount; v++) {
            const nx = n0[v * 3];
            const ny = n0[v * 3 + 1];
            const nz = n0[v * 3 + 2];
            let ox = 0;
            let oy = 0;
            let oz = 0;
            for (let k = 0; k < 4; k++) {
                const w = sk.weights0[v * 4 + k];
                if (w <= 0) continue;
                const m = sk.joints0[v * 4 + k] * 16;
                ox += w * (jointMat[m] * nx + jointMat[m + 4] * ny + jointMat[m + 8] * nz);
                oy += w * (jointMat[m + 1] * nx + jointMat[m + 5] * ny + jointMat[m + 9] * nz);
                oz += w * (jointMat[m + 2] * nx + jointMat[m + 6] * ny + jointMat[m + 10] * nz);
            }
            const len = Math.hypot(ox, oy, oz) || 1;
            outNormals[v * 3] = ox / len;
            outNormals[v * 3 + 1] = oy / len;
            outNormals[v * 3 + 2] = oz / len;
        }
        normalCache.set(key, outNormals);
    } else {
        normalCache.delete(key);
    }
    return out;
}

/** 从旋转矩阵还原四元数 */
function quatFromMatrix(m: ArrayLike<number>): number[] {
    const m00 = m[0];
    const m01 = m[4];
    const m02 = m[8];
    const m10 = m[1];
    const m11 = m[5];
    const m12 = m[9];
    const m20 = m[2];
    const m21 = m[6];
    const m22 = m[10];
    const tr = m00 + m11 + m22;
    if (tr > 0) {
        const s = Math.sqrt(tr + 1) * 2;
        return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
    }
    if (m00 > m11 && m00 > m22) {
        const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
        return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
    }
    if (m11 > m22) {
        const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
        return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
    }
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
}

export function clearPoseCache() {
    poseCache.clear();
}

/** 取某个姿势的法线（需要先调用 poseVertices 生成缓存） */
export function poseNormals(key: string): Float32Array | null {
    return normalCache.get(key) ?? null;
}

/** 取某个姿势的顶点缓存键（外部复用） */
export function lastPoseKey(poseId: string, overrides: Controls, bodyType = "mannequin"): string {
    return controlsKey(poseId, overrides, bodyType);
}
