import AsyncStorage from "@react-native-async-storage/async-storage";
import * as DocumentPicker from "expo-document-picker";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library";
import { router, useLocalSearchParams } from "expo-router";
import {
    Square,
    LayoutList,
    Lock,
    Move,
    Move3d,
    Maximize2,
    Search,
    Share2,
    Unlock,
    UserRound,
    X,
    Box,
    Boxes,
    Camera as CameraIcon,
    ChevronLeft,
    Clock,
    Diamond,
    Eye,
    EyeOff,
    Film,
    Expand,
    Grid2x2,
    Grid3x3,
    ImagePlus,
    Layers,
    ListTree,
    Pause,
    PersonStanding,
    Package,
    Play,
    Ratio,
    Rotate3d,
    RotateCcw,
    RotateCw,
    Scale3d,
    Save,
    SlidersHorizontal,
    Tag,
    UserPlus,
    Video,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Alert,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
    type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CharacterPanel, ScenePanel, SceneTree, TimelinePanel } from "../components/director/panels";
import {
    CHANNELS,
    EASE_HANDLES,
    defaultScene,
    hexToRgb,
    makeCamera,
    makeCharacter,
    makeProp,
    pushObjKey,
    pushTrackKey,
    pushPoseKey,
    sampleChannel,
    sampleKeys,
    samplePose,
    DURATION,
    type DObject,
    type Channel,
    type Ease,
    type ObjKey,
    type SceneSettings,
} from "../components/director/types";
import { listCanvasProjects, saveCanvasProject, storageUrl } from "../lib/api";
import { loadGlbMesh, type GlbMesh } from "../lib/glb";
import { cropRatioFile, resizeToFile } from "../lib/image-ops";
import { MANNEQUIN_GLB_B64 } from "../lib/mannequin-b64";
import { controlsKey, POSES, poseNormals, poseVertices, skeletonFromBase64, type Skeleton } from "../lib/skeleton";
import { useHaptics } from "../lib/haptics";
import { useAppStore } from "../lib/store";
import { font, gap, makeStyles, radius, useColors, useIsDark } from "../lib/theme";

/* ---------------- mat4 ---------------- */
type M4 = Float32Array;

const I16 = (): M4 => {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
};

function mul(a: M4, b: M4): M4 {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
            o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
}

function perspective(fovDeg: number, aspect: number, near: number, far: number): M4 {
    const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
    const m = new Float32Array(16);
    m[0] = f / aspect;
    m[5] = f;
    m[10] = (far + near) / (near - far);
    m[11] = -1;
    m[14] = (2 * far * near) / (near - far);
    return m;
}

function lookAt(eye: number[], target: number[], up: number[] = [0, 1, 0]): M4 {
    const zx = eye[0] - target[0];
    const zy = eye[1] - target[1];
    const zz = eye[2] - target[2];
    let l = Math.hypot(zx, zy, zz) || 1;
    const z = [zx / l, zy / l, zz / l];
    let xx = up[1] * z[2] - up[2] * z[1];
    let xy = up[2] * z[0] - up[0] * z[2];
    let xz = up[0] * z[1] - up[1] * z[0];
    l = Math.hypot(xx, xy, xz) || 1;
    const x = [xx / l, xy / l, xz / l];
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const m = new Float32Array(16);
    m[0] = x[0];
    m[1] = y[0];
    m[2] = z[0];
    m[4] = x[1];
    m[5] = y[1];
    m[6] = z[1];
    m[8] = x[2];
    m[9] = y[2];
    m[10] = z[2];
    m[12] = -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]);
    m[13] = -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]);
    m[14] = -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]);
    m[15] = 1;
    return m;
}

/** 带横滚的视图矩阵：视线不变，绕视线把 up 转 roll 度 */
function lookAtRolled(eye: number[], target: number[], rollDeg: number): M4 {
    if (!rollDeg) return lookAt(eye, target);
    const base = lookAt(eye, target);
    const rad = (rollDeg * Math.PI) / 180;
    const cs = Math.cos(rad);
    const sn = Math.sin(rad);
    const x = [base[0], base[1], base[2]];
    const y = [base[4], base[5], base[6]];
    const z = [base[8], base[9], base[10]];
    const nx = [x[0] * cs + y[0] * sn, x[1] * cs + y[1] * sn, x[2] * cs + y[2] * sn];
    const ny = [-x[0] * sn + y[0] * cs, -x[1] * sn + y[1] * cs, -x[2] * sn + y[2] * cs];
    const m = new Float32Array(16);
    m[0] = nx[0];
    m[1] = ny[0];
    m[2] = z[0];
    m[4] = nx[1];
    m[5] = ny[1];
    m[6] = z[1];
    m[8] = nx[2];
    m[9] = ny[2];
    m[10] = z[2];
    m[12] = -(nx[0] * eye[0] + nx[1] * eye[1] + nx[2] * eye[2]);
    m[13] = -(ny[0] * eye[0] + ny[1] * eye[1] + ny[2] * eye[2]);
    m[14] = -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]);
    m[15] = 1;
    return m;
}

function TRS(pos: number[], eulerDeg: number[], scale: number | number[]): M4 {    const s = typeof scale === "number" ? [scale, scale, scale] : scale;
    const [ax, ay, az] = [(eulerDeg[0] * Math.PI) / 180, (eulerDeg[1] * Math.PI) / 180, (eulerDeg[2] * Math.PI) / 180];
    const cx = Math.cos(ax),
        sx = Math.sin(ax);
    const cy = Math.cos(ay),
        sy = Math.sin(ay);
    const cz = Math.cos(az),
        sz = Math.sin(az);
    // R = Ry * Rx * Rz (Y 为主旋转)
    const r00 = cy * cz + sy * sx * sz;
    const r01 = cx * sz;
    const r02 = -sy * cz + cy * sx * sz;
    const r10 = -cy * sz + sy * sx * cz;
    const r11 = cx * cz;
    const r12 = sy * sz + cy * sx * cz;
    const r20 = sy * cx;
    const r21 = -sx;
    const r22 = cy * cx;
    const m = new Float32Array(16);
    m[0] = r00 * s[0];
    m[1] = r10 * s[0];
    m[2] = r20 * s[0];
    m[4] = r01 * s[1];
    m[5] = r11 * s[1];
    m[6] = r21 * s[1];
    m[8] = r02 * s[2];
    m[9] = r12 * s[2];
    m[10] = r22 * s[2];
    m[12] = pos[0];
    m[13] = pos[1];
    m[14] = pos[2];
    m[15] = 1;
    return m;
}

/** 投影到屏幕（点） */
function project(mvp: M4, p: number[], width: number, height: number): { x: number; y: number; ok: boolean } {
    const x = mvp[0] * p[0] + mvp[4] * p[1] + mvp[8] * p[2] + mvp[12];
    const y = mvp[1] * p[0] + mvp[5] * p[1] + mvp[9] * p[2] + mvp[13];
    const w = mvp[3] * p[0] + mvp[7] * p[1] + mvp[11] * p[2] + mvp[15];
    if (w <= 0.0001) return { x: 0, y: 0, ok: false };
    return { x: (x / w / 2 + 0.5) * width, y: (1 - (y / w / 2 + 0.5)) * height, ok: true };
}

type Vec3 = [number, number, number];
/** 画幅比例对应的居中渲染矩形（网页端画幅遮罩） */
function aspectViewport(width: number, height: number, aspect: string) {
    const ar =
        aspect === "1:1"
            ? 1
            : aspect === "2:1"
              ? 2
              : aspect === "3:4"
                ? 3 / 4
                : aspect === "4:3"
                  ? 4 / 3
                  : aspect === "16:9"
                    ? 16 / 9
                    : aspect === "21:9"
                      ? 21 / 9
                      : aspect === "9:16"
                        ? 9 / 16
                        : width / Math.max(1, height);
    const vw = width / height > ar ? Math.round(height * ar) : width;
    const vh = width / height > ar ? height : Math.round(width / ar);
    return { x: Math.round((width - vw) / 2), y: Math.round((height - vh) / 2), width: Math.max(1, vw), height: Math.max(1, vh) };
}type Quaternion = [number, number, number, number];
type TransformAxis = "X" | "Y" | "Z" | "XY" | "YZ" | "XZ" | "XYZ" | "E" | "XYZE";
type DirectorViewState = {
    mode: "director" | "camera";
    activeCam: string | null;
    objects: DObject[];
    orbit: { yaw: number; pitch: number; dist: number; target: number[] };
    time: number;
};
type DirectorCameraView = {
    eye: Vec3;
    target: Vec3;
    right: Vec3;
    up: Vec3;
    forward: Vec3;
    fov: number;
    roll: number;
};
type TransformDrag = {
    axis: TransformAxis;
    toolMode: "移动" | "旋转" | "缩放";
    view: DirectorCameraView;
    frame: { x: number; y: number; width: number; height: number };
    width: number;
    height: number;
    planePoint: Vec3;
    planeNormal: Vec3;
    pointStart: Vec3;
    worldPosition: Vec3;
    positionStart: Vec3;
    rotationStart: Vec3;
    scaleStart: Vec3;
    worldQuaternionStart: Quaternion;
    parentQuaternion: Quaternion;
    eye: Vec3;
    distance: number;
};
type DragState = {
    mode: "orbit" | "pan" | "transform";
    lastX: number;
    lastY: number;
    lastDist: number;
    travel: number;
    grab: string | null;
    transform: TransformDrag | null;
};

const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize3 = (a: Vec3): Vec3 => {
    const length = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / length, a[1] / length, a[2] / length];
};

function quaternionMultiply(a: Quaternion, b: Quaternion): Quaternion {
    return [
        a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
        a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
        a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
}

function quaternionInverse(q: Quaternion): Quaternion {
    const norm = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3] || 1;
    return [-q[0] / norm, -q[1] / norm, -q[2] / norm, q[3] / norm];
}

function quaternionFromAxisAngle(axis: Vec3, angle: number): Quaternion {
    const half = angle / 2;
    const direction = normalize3(axis);
    const sine = Math.sin(half);
    return [direction[0] * sine, direction[1] * sine, direction[2] * sine, Math.cos(half)];
}

function quaternionRotate(q: Quaternion, point: Vec3): Vec3 {
    const p: Quaternion = [point[0], point[1], point[2], 0];
    const result = quaternionMultiply(quaternionMultiply(q, p), quaternionInverse(q));
    return [result[0], result[1], result[2]];
}

/** 从 TRS 的旋转矩阵取四元数，保证四元数运算与绘制矩阵完全同源 */
function quaternionFromMatrix(m: M4): Quaternion {
    const trace = m[0] + m[5] + m[10];
    if (trace > 0) {
        const s = 0.5 / Math.sqrt(trace + 1);
        return [(m[6] - m[9]) * s, (m[8] - m[2]) * s, (m[1] - m[4]) * s, 0.25 / s];
    }
    if (m[0] > m[5] && m[0] > m[10]) {
        const s = 2 * Math.sqrt(1 + m[0] - m[5] - m[10]);
        return [0.25 * s, (m[4] + m[1]) / s, (m[8] + m[2]) / s, (m[6] - m[9]) / s];
    }
    if (m[5] > m[10]) {
        const s = 2 * Math.sqrt(1 + m[5] - m[0] - m[10]);
        return [(m[4] + m[1]) / s, 0.25 * s, (m[9] + m[6]) / s, (m[8] - m[2]) / s];
    }
    const s = 2 * Math.sqrt(1 + m[10] - m[0] - m[5]);
    return [(m[8] + m[2]) / s, (m[9] + m[6]) / s, 0.25 * s, (m[1] - m[4]) / s];
}

function matrixFromQuaternion(q: Quaternion): M4 {
    const [x, y, z, w] = q;
    const m = I16();
    m[0] = 1 - 2 * (y * y + z * z);
    m[1] = 2 * (x * y + z * w);
    m[2] = 2 * (x * z - y * w);
    m[4] = 2 * (x * y - z * w);
    m[5] = 1 - 2 * (x * x + z * z);
    m[6] = 2 * (y * z + x * w);
    m[8] = 2 * (x * z + y * w);
    m[9] = 2 * (y * z - x * w);
    m[10] = 1 - 2 * (x * x + y * y);
    return m;
}

/** 反向取 TRS 使用的欧拉角（与 TRS 的 R = 转置(Ry·Rx·Rz) 一致） */
function eulerFromMatrix(m: M4): Vec3 {
    const pitch = Math.asin(Math.min(1, Math.max(-1, -m[6])));
    const cosPitch = Math.cos(pitch);
    if (Math.abs(cosPitch) < 1e-6) {
        return [(pitch * 180) / Math.PI, (Math.atan2(-m[8], m[0]) * 180) / Math.PI, 0];
    }
    return [(pitch * 180) / Math.PI, (Math.atan2(m[2], m[10]) * 180) / Math.PI, (Math.atan2(m[4], m[5]) * 180) / Math.PI];
}

function quaternionFromEuler(euler: Vec3): Quaternion {
    return quaternionFromMatrix(TRS([0, 0, 0], euler, 1));
}

function quaternionToEuler(q: Quaternion): Vec3 {
    return eulerFromMatrix(matrixFromQuaternion(q));
}

function objectEuler(object: DObject): Vec3 {
    const extra = object.rotation3 ?? [0, 0, 0];
    return [extra[0], object.ry + extra[1], extra[2]];
}

/** 与 TRS 同源的 3x3 旋转矩阵（列主序），用于法线光照 */
function rotationMat3(euler: Vec3): Float32Array {
    const m = TRS([0, 0, 0], euler, 1);
    return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);
}

function directorCameraView(state: DirectorViewState, width: number, height: number): DirectorCameraView {
    let eye: Vec3;
    let target: Vec3;
    let fov = 52;
    const camera = state.mode === "camera" ? state.objects.find((object) => object.id === state.activeCam && object.kind === "camera") : null;
    if (camera) {
        // 机位视角按时间轴采样自身轨道（x/y/z/ry/pitch），这样播放与导出时镜头会动
        const camX = sampleChannel(camera.tracks?.x, state.time, camera.pos[0]);
        const camY = sampleChannel(camera.tracks?.y, state.time, camera.pos[1]);
        const camZ = sampleChannel(camera.tracks?.z, state.time, camera.pos[2]);
        const camRy = sampleChannel(camera.tracks?.ry, state.time, camera.ry);
        const camPitch = sampleChannel(camera.tracks?.rx, state.time, camera.pitch ?? 0);
        const yaw = (camRy * Math.PI) / 180;
        const pitch = (camPitch * Math.PI) / 180;
        eye = [camX, camY, camZ];
        const followed = camera.targetId ? state.objects.find((object) => object.id === camera.targetId) : null;
        if (followed) {
            const fx = sampleChannel(followed.tracks?.x, state.time, followed.pos[0]);
            const fy = sampleChannel(followed.tracks?.y, state.time, followed.pos[1]);
            const fz = sampleChannel(followed.tracks?.z, state.time, followed.pos[2]);
            target = [fx, fy + 1, fz];
        } else {
            target = [eye[0] - Math.sin(yaw) * Math.cos(pitch) * 8, 1.05 - Math.sin(pitch) * 8, eye[2] - Math.cos(yaw) * Math.cos(pitch) * 8];
        }
        fov = camera.fov;
    } else {
        const orbit = state.orbit;
        eye = [
            orbit.target[0] + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
            orbit.target[1] + Math.sin(orbit.pitch) * orbit.dist,
            orbit.target[2] + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
        ];
        target = [orbit.target[0], orbit.target[1], orbit.target[2]];
    }
    const cameraMatrix = lookAtRolled(eye, target, camera?.roll ?? 0);
    const right: Vec3 = [cameraMatrix[0], cameraMatrix[1], cameraMatrix[2]];
    const up: Vec3 = [cameraMatrix[4], cameraMatrix[5], cameraMatrix[6]];
    const forward: Vec3 = normalize3(sub3(target, eye));
    return { eye, target, right, up, forward, fov, roll: camera?.roll ?? 0 };
}

function transformPoint(matrix: M4, point: Vec3): Vec3 {
    const w = matrix[3] * point[0] + matrix[7] * point[1] + matrix[11] * point[2] + matrix[15] || 1;
    return [
        (matrix[0] * point[0] + matrix[4] * point[1] + matrix[8] * point[2] + matrix[12]) / w,
        (matrix[1] * point[0] + matrix[5] * point[1] + matrix[9] * point[2] + matrix[13]) / w,
        (matrix[2] * point[0] + matrix[6] * point[1] + matrix[10] * point[2] + matrix[14]) / w,
    ];
}

function screenRay(view: DirectorCameraView, x: number, y: number, width: number, height: number): { origin: Vec3; direction: Vec3 } {
    const safeWidth = Math.max(1, width);
    const safeHeight = Math.max(1, height);
    const ndcX = (x / safeWidth) * 2 - 1;
    const ndcY = 1 - (y / safeHeight) * 2;
    const tanHalf = Math.tan((view.fov * Math.PI) / 360);
    const direction = normalize3(
        add3(
            view.forward,
            add3(scale3(view.right, ndcX * tanHalf * (safeWidth / safeHeight)), scale3(view.up, ndcY * tanHalf)),
        ),
    );
    return { origin: view.eye, direction };
}

function intersectRayPlane(ray: { origin: Vec3; direction: Vec3 }, point: Vec3, normal: Vec3): Vec3 | null {
    const denominator = dot3(ray.direction, normal);
    if (Math.abs(denominator) < 1e-6) return null;
    const distance = dot3(sub3(point, ray.origin), normal) / denominator;
    if (distance < 0) return null;
    return add3(ray.origin, scale3(ray.direction, distance));
}

function distanceToSegment(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const amount = lengthSquared > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared)) : 0;
    return Math.hypot(x - (a.x + dx * amount), y - (a.y + dy * amount));
}

type GizmoHitState = DirectorViewState & {
    scene: SceneSettings;
    selectedId: string | null;
    toolMode: "移动" | "旋转" | "缩放";
    aspect: string;
};

function hitTransformGizmo(state: GizmoHitState, x: number, y: number, width: number, height: number): TransformAxis | null {
    if (state.mode !== "director" || !state.selectedId) return null;
    const selected = state.objects.find((object) => object.id === state.selectedId);
    if (!selected) return null;
    const frame = aspectViewport(width, height, state.aspect);
    const lx = x - frame.x;
    const ly = y - frame.y;
    const view = directorCameraView(state, frame.width, frame.height);
    const root = TRS(state.scene.position, state.scene.rotation, state.scene.scale);
    const worldPosition = transformPoint(root, selected.pos);
    const distance = Math.hypot(view.eye[0] - worldPosition[0], view.eye[1] - worldPosition[1], view.eye[2] - worldPosition[2]);
    const size = (distance * Math.min(1.9 * Math.tan((view.fov * Math.PI) / 360), 7)) / 4;
    const sceneQuaternion = quaternionFromEuler(state.scene.rotation);
    const objectQuaternion = quaternionFromEuler(objectEuler(selected));
    const worldQuaternion = quaternionMultiply(sceneQuaternion, objectQuaternion);
    const localSpace = state.toolMode === "缩放";
    const axes: Record<"X" | "Y" | "Z", Vec3> = {
        X: localSpace ? quaternionRotate(worldQuaternion, [1, 0, 0]) : [1, 0, 0],
        Y: localSpace ? quaternionRotate(worldQuaternion, [0, 1, 0]) : [0, 1, 0],
        Z: localSpace ? quaternionRotate(worldQuaternion, [0, 0, 1]) : [0, 0, 1],
    };
    const viewProjection = mul(perspective(view.fov, width / Math.max(1, height), 0.05, 200), lookAtRolled(view.eye, view.target, view.roll));
    const projectWorld = (point: Vec3) => project(viewProjection, point, width, height);
    const center = projectWorld(worldPosition);
    if (!center.ok) return null;
    const hit: { axis: TransformAxis | null; score: number } = { axis: null, score: Infinity };
    const offer = (axis: TransformAxis, distancePx: number, tolerance: number) => {
        if (distancePx > tolerance) return;
        const score = distancePx / tolerance;
        if (score < hit.score) {
            hit.axis = axis;
            hit.score = score;
        }
    };
    if (state.toolMode !== "旋转") offer("XYZ", Math.hypot(lx - center.x, ly - center.y), 20);

    const axisSegments = (axisName: "X" | "Y" | "Z", direction: Vec3) => {
        for (const sign of [-1, 1]) {
            const start = projectWorld(add3(worldPosition, scale3(direction, sign * size * 0.15)));
            const end = projectWorld(add3(worldPosition, scale3(direction, sign * size * 0.65)));
            if (start.ok && end.ok) offer(axisName, distanceToSegment(lx, ly, start, end), 24);
            const handle = projectWorld(add3(worldPosition, scale3(direction, sign * size * 0.54)));
            if (state.toolMode === "缩放" && handle.ok) offer(axisName, Math.hypot(lx - handle.x, ly - handle.y), 18);
        }
    };

    if (state.toolMode === "旋转") {
        offer("XYZE", Math.hypot(lx - center.x, ly - center.y), 12);
        const ringAxes: Record<"X" | "Y" | "Z", [Vec3, Vec3]> = {
            X: [[0, 1, 0], [0, 0, 1]],
            Y: [[1, 0, 0], [0, 0, 1]],
            Z: [[1, 0, 0], [0, 1, 0]],
        };
        for (const name of ["X", "Y", "Z"] as const) {
            const [u, v] = ringAxes[name];
            let previous: { x: number; y: number } | null = null;
            for (let index = 0; index <= 64; index++) {
                const angle = (index / 64) * Math.PI * 2;
                const point = add3(worldPosition, add3(scale3(u, Math.cos(angle) * size * 0.5), scale3(v, Math.sin(angle) * size * 0.5)));
                const projected = projectWorld(point);
                if (projected.ok && previous) offer(name, distanceToSegment(lx, ly, previous, projected), 16);
                previous = projected.ok ? projected : null;
            }
        }
        let previous: { x: number; y: number } | null = null;
        for (let index = 0; index <= 64; index++) {
            const angle = (index / 64) * Math.PI * 2;
            const point = add3(worldPosition, add3(scale3(view.right, Math.cos(angle) * size * 0.75), scale3(view.up, Math.sin(angle) * size * 0.75)));
            const projected = projectWorld(point);
            if (projected.ok && previous) offer("E", distanceToSegment(lx, ly, previous, projected), 17);
            previous = projected.ok ? projected : null;
        }
        return hit.axis;
    }

    const xAxis = axes.X;
    const yAxis = axes.Y;
    const zAxis = axes.Z;
    const planes: Array<{ axis: TransformAxis; u: Vec3; v: Vec3 }> = [
        { axis: "XY", u: xAxis, v: yAxis },
        { axis: "YZ", u: yAxis, v: zAxis },
        { axis: "XZ", u: xAxis, v: zAxis },
    ];
    for (const plane of planes) {
        // 平面手柄按整块四边形命中（官方 TransformControls 的 plane 手柄是面积命中），不是只认一个角点
        const base = add3(worldPosition, add3(scale3(plane.u, size * 0.15), scale3(plane.v, size * 0.15)));
        const corners = [
            base,
            add3(base, scale3(plane.u, size * 0.3)),
            add3(add3(base, scale3(plane.u, size * 0.3)), scale3(plane.v, size * 0.3)),
            add3(base, scale3(plane.v, size * 0.3)),
        ].map(projectWorld);
        if (corners.every((corner) => corner.ok)) {
            let inside = true;
            for (let i = 0; i < 4; i += 1) {
                const a = corners[i];
                const b = corners[(i + 1) % 4];
                const side = (b.x - a.x) * (ly - a.y) - (b.y - a.y) * (lx - a.x);
                if (side < 0) {
                    inside = false;
                    break;
                }
            }
            const nearCorner = corners.some((corner) => Math.hypot(corner.x - lx, corner.y - ly) < 18);
            if (inside || nearCorner) offer(plane.axis, 0.9, 1);
        }
    }
    axisSegments("X", xAxis);
    axisSegments("Y", yAxis);
    axisSegments("Z", zAxis);
    return hit.axis;
}

function beginTransformDrag(state: GizmoHitState, x: number, y: number, width: number, height: number): TransformDrag | null {
    const axis = hitTransformGizmo(state, x, y, width, height);
    const selected = state.objects.find((object) => object.id === state.selectedId);
    if (!axis || !selected) return null;
    const frame = aspectViewport(width, height, state.aspect);
    const lx = x - frame.x;
    const ly = y - frame.y;
    const view = directorCameraView(state, frame.width, frame.height);
    const root = TRS(state.scene.position, state.scene.rotation, state.scene.scale);
    const worldPosition = transformPoint(root, selected.pos);
    const parentQuaternion = quaternionFromEuler(state.scene.rotation);
    const objectQuaternion = quaternionFromEuler(objectEuler(selected));
    const worldQuaternionStart = quaternionMultiply(parentQuaternion, objectQuaternion);
    const eye = normalize3(sub3(view.eye, worldPosition));
    const distance = Math.hypot(view.eye[0] - worldPosition[0], view.eye[1] - worldPosition[1], view.eye[2] - worldPosition[2]);
    const axes: Record<"X" | "Y" | "Z", Vec3> =
        state.toolMode === "缩放"
            ? {
                  X: quaternionRotate(worldQuaternionStart, [1, 0, 0]),
                  Y: quaternionRotate(worldQuaternionStart, [0, 1, 0]),
                  Z: quaternionRotate(worldQuaternionStart, [0, 0, 1]),
              }
            : { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
    let planeNormal: Vec3;
    if (state.toolMode === "旋转" || axis === "XYZ" || axis === "XYZE" || axis === "E") {
        planeNormal = eye;
    } else if (axis === "XY") {
        planeNormal = normalize3(cross3(axes.X, axes.Y));
    } else if (axis === "YZ") {
        planeNormal = normalize3(cross3(axes.Y, axes.Z));
    } else if (axis === "XZ") {
        planeNormal = normalize3(cross3(axes.X, axes.Z));
    } else {
        const direction = axes[axis as "X" | "Y" | "Z"];
        planeNormal = normalize3(cross3(direction, cross3(eye, direction)));
    }
    const intersection = intersectRayPlane(screenRay(view, lx, ly, frame.width, frame.height), worldPosition, planeNormal);
    if (!intersection) return null;
    const rotation = selected.rotation3 ?? [0, 0, 0];
    const startScale = selected.scale3 ?? [1, 1, 1];
    return {
        axis,
        toolMode: state.toolMode,
        view,
        frame,
        width: frame.width,
        height: frame.height,
        planePoint: worldPosition,
        planeNormal,
        pointStart: sub3(intersection, worldPosition),
        worldPosition,
        positionStart: [...selected.pos] as Vec3,
        rotationStart: [...rotation] as Vec3,
        scaleStart: [...startScale] as Vec3,
        worldQuaternionStart,
        parentQuaternion,
        eye,
        distance,
    };
}

function applyTransformDrag(object: DObject, drag: TransformDrag, scene: SceneSettings, x: number, y: number): DObject {
    if (object.locked) return object;
    const lx = x - drag.frame.x;
    const ly = y - drag.frame.y;
    const intersection = intersectRayPlane(screenRay(drag.view, lx, ly, drag.width, drag.height), drag.planePoint, drag.planeNormal);
    if (!intersection) return object;
    const pointEnd = sub3(intersection, drag.worldPosition);
    const offset = sub3(pointEnd, drag.pointStart);
    const axis = drag.axis;

    if (drag.toolMode === "移动") {
        if (axis !== "XYZ" && axis !== "E" && axis !== "XYZE") {
            if (!axis.includes("X")) offset[0] = 0;
            if (!axis.includes("Y")) offset[1] = 0;
            if (!axis.includes("Z")) offset[2] = 0;
        }
        const localOffset = scale3(quaternionRotate(quaternionInverse(drag.parentQuaternion), offset), 1 / Math.max(1e-6, scene.scale));
        return { ...object, pos: add3(drag.positionStart, localOffset) };
    }

    if (drag.toolMode === "缩放") {
        const inverseWorld = quaternionInverse(drag.worldQuaternionStart);
        const localStart = quaternionRotate(inverseWorld, drag.pointStart);
        const localEnd = quaternionRotate(inverseWorld, pointEnd);
        if (axis === "XYZ") {
            let factor = Math.hypot(...localEnd) / Math.max(1e-6, Math.hypot(...localStart));
            if (dot3(localEnd, localStart) < 0) factor *= -1;
            return { ...object, scale3: drag.scaleStart.map((value) => value * factor) as Vec3 };
        }
        const factors: Vec3 = [1, 1, 1];
        for (let index = 0; index < 3; index++) {
            const name = ("XYZ" as const)[index];
            if (axis.includes(name)) factors[index] = localEnd[index] / (Math.abs(localStart[index]) > 1e-6 ? localStart[index] : 1);
        }
        return { ...object, scale3: drag.scaleStart.map((value, index) => value * factors[index]) as Vec3 };
    }

    const rotationSpeed = 20 / Math.max(1e-6, drag.distance);
    let rotationAxis: Vec3;
    let angle: number;
    if (axis === "XYZE") {
        rotationAxis = normalize3(cross3(offset, drag.eye));
        angle = dot3(offset, cross3(rotationAxis, drag.eye)) * rotationSpeed;
    } else if (axis === "E") {
        rotationAxis = drag.eye;
        const startDirection = normalize3(drag.pointStart);
        const endDirection = normalize3(pointEnd);
        const cosine = Math.min(1, Math.max(-1, dot3(pointEnd, drag.pointStart) / Math.max(1e-8, Math.hypot(...pointEnd) * Math.hypot(...drag.pointStart))));
        angle = Math.acos(cosine) * (dot3(cross3(endDirection, startDirection), drag.eye) < 0 ? 1 : -1);
    } else {
        rotationAxis = axis === "X" ? [1, 0, 0] : axis === "Y" ? [0, 1, 0] : [0, 0, 1];
        const tangent = cross3(rotationAxis, drag.eye);
        if (Math.hypot(...tangent) < 1e-6) {
            const startDirection = normalize3(drag.pointStart);
            const endDirection = normalize3(pointEnd);
            const cosine = Math.min(1, Math.max(-1, dot3(pointEnd, drag.pointStart) / Math.max(1e-8, Math.hypot(...pointEnd) * Math.hypot(...drag.pointStart))));
            angle = Math.acos(cosine) * (dot3(cross3(endDirection, startDirection), drag.eye) < 0 ? 1 : -1);
        } else {
            angle = dot3(offset, normalize3(tangent)) * rotationSpeed;
        }
    }
    const worldDelta = quaternionFromAxisAngle(rotationAxis, angle);
    const localQuaternion = quaternionMultiply(
        quaternionInverse(drag.parentQuaternion),
        quaternionMultiply(worldDelta, drag.worldQuaternionStart),
    );
    const euler = quaternionToEuler(localQuaternion);
    return { ...object, rotation3: [euler[0], euler[1] - object.ry, euler[2]] };
}

function boxTriangles(width: number, height: number, depth: number): number[] {
    const x = width / 2;
    const y = height / 2;
    const z = depth / 2;
    const faces = [
        [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]],
        [[x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]],
        [[x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]],
        [[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]],
        [[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]],
        [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]],
    ];
    const vertices: number[] = [];
    for (const [a, b, c, d] of faces) {
        for (const point of [a, b, c, a, c, d]) vertices.push(point[0], point[1], point[2]);
    }
    return vertices;
}

function coneTriangles(radius: number, height: number, segments: number): number[] {
    const vertices: number[] = [];
    for (let index = 0; index < segments; index++) {
        const a0 = (index / segments) * Math.PI * 2;
        const a1 = ((index + 1) / segments) * Math.PI * 2;
        const p0: Vec3 = [Math.cos(a0) * radius, 0, Math.sin(a0) * radius];
        const p1: Vec3 = [Math.cos(a1) * radius, 0, Math.sin(a1) * radius];
        vertices.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0, height, 0);
        vertices.push(0, 0, 0, p1[0], p1[1], p1[2], p0[0], p0[1], p0[2]);
    }
    return vertices;
}

function cylinderTriangles(radius: number, height: number, segments: number): number[] {
    const vertices: number[] = [];
    for (let index = 0; index < segments; index++) {
        const a0 = (index / segments) * Math.PI * 2;
        const a1 = ((index + 1) / segments) * Math.PI * 2;
        const lower0: Vec3 = [Math.cos(a0) * radius, 0, Math.sin(a0) * radius];
        const lower1: Vec3 = [Math.cos(a1) * radius, 0, Math.sin(a1) * radius];
        const upper0: Vec3 = [lower0[0], height, lower0[2]];
        const upper1: Vec3 = [lower1[0], height, lower1[2]];
        vertices.push(...lower0, ...lower1, ...upper1, ...lower0, ...upper1, ...upper0);
        vertices.push(0, 0, 0, ...lower1, ...lower0);
        vertices.push(0, height, 0, ...upper0, ...upper1);
    }
    return vertices;
}

function octahedronTriangles(radius: number): number[] {
    const top: Vec3 = [0, radius, 0];
    const bottom: Vec3 = [0, -radius, 0];
    const points: Vec3[] = [[radius, 0, 0], [0, 0, radius], [-radius, 0, 0], [0, 0, -radius]];
    const vertices: number[] = [];
    for (let index = 0; index < 4; index++) {
        const a = points[index];
        const b = points[(index + 1) % 4];
        vertices.push(...top, ...a, ...b, ...bottom, ...b, ...a);
    }
    return vertices;
}

function torusTriangles(radius: number, tube: number, u: Vec3, v: Vec3, normal: Vec3, arc: number, segments = 64, sides = 3): number[] {
    const vertices: number[] = [];
    const point = (ring: number, side: number): Vec3 => {
        const a = (ring / segments) * arc;
        const b = (side / sides) * Math.PI * 2;
        const radial = add3(scale3(u, Math.cos(a)), scale3(v, Math.sin(a)));
        return add3(scale3(radial, radius + tube * Math.cos(b)), scale3(normal, tube * Math.sin(b)));
    };
    for (let ring = 0; ring < segments; ring++) {
        for (let side = 0; side < sides; side++) {
            const a = point(ring, side);
            const b = point(ring + 1, side);
            const c = point(ring + 1, side + 1);
            const d = point(ring, side + 1);
            vertices.push(...a, ...b, ...c, ...a, ...c, ...d);
        }
    }
    return vertices;
}

const GIZMO_ARROW = coneTriangles(0.055, 0.16, 14);
const GIZMO_SHAFT = cylinderTriangles(0.013, 0.5, 6);
const GIZMO_SCALE_HANDLE = boxTriangles(0.08, 0.08, 0.08);
const GIZMO_TRANSLATE_CENTER = octahedronTriangles(0.1);
const GIZMO_SCALE_CENTER = boxTriangles(0.1, 0.1, 0.1);
const GIZMO_PLANE = boxTriangles(0.15, 0.15, 0.01);
const GIZMO_RING_X = torusTriangles(0.5, 0.0075, [0, 1, 0], [0, 0, 1], [1, 0, 0], Math.PI);
const GIZMO_RING_Y = torusTriangles(0.5, 0.0075, [1, 0, 0], [0, 0, 1], [0, 1, 0], Math.PI);
const GIZMO_RING_Z = torusTriangles(0.5, 0.0075, [1, 0, 0], [0, 1, 0], [0, 0, 1], Math.PI);
const GIZMO_RING_XYZE = torusTriangles(0.5, 0.0075, [1, 0, 0], [0, 1, 0], [0, 0, 1], Math.PI * 2);
const GIZMO_RING_E = torusTriangles(0.75, 0.0075, [1, 0, 0], [0, 1, 0], [0, 0, 1], Math.PI * 2);

/** 几何体三角形汤：立方体 / 球 / 圆柱 / 环 / 圆锥 / 棱锥 */
function primitiveVerts(kind: string): number[] | null {
    const out: number[] = [];
    const r = 0.5;
    if (kind === "cube") {
        const p = [
            [-r, 0, -r], [r, 0, -r], [r, 0, r], [-r, 0, r],
            [-r, 1, -r], [r, 1, -r], [r, 1, r], [-r, 1, r],
        ];
        const f = [[0,1,2],[0,2,3],[4,6,5],[4,7,6],[0,4,5],[0,5,1],[3,2,6],[3,6,7],[1,5,6],[1,6,2],[0,3,7],[0,7,4]];
        f.forEach((t) => t.forEach((i) => out.push(p[i][0], p[i][1], p[i][2])));
        return out;
    }
    if (kind === "sphere") {
        const seg = 16, ring = 10;
        const at = (u: number, v: number) => {
            const phi = v * Math.PI, theta = u * Math.PI * 2;
            return [-Math.cos(theta) * Math.sin(phi) * r, 0.5 + Math.cos(phi) * r, Math.sin(theta) * Math.sin(phi) * r];
        };
        for (let y = 0; y < ring; y++) for (let x = 0; x < seg; x++) {
            const a = at(x/seg, y/ring), b = at((x+1)/seg, y/ring), c = at(x/seg, (y+1)/ring), e = at((x+1)/seg, (y+1)/ring);
            out.push(...a, ...c, ...b, ...b, ...c, ...e);
        }
        return out;
    }
    if (kind === "cylinder" || kind === "cone") {
        const seg = 16;
        for (let i = 0; i < seg; i++) {
            const t0 = (i/seg)*Math.PI*2, t1 = ((i+1)/seg)*Math.PI*2;
            const x0 = Math.cos(t0)*r, z0 = Math.sin(t0)*r, x1 = Math.cos(t1)*r, z1 = Math.sin(t1)*r;
            if (kind === "cone") {
                out.push(0, 1, 0, x0, 0, z0, x1, 0, z1);
            } else {
                out.push(x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 0, z0, x1, 1, z1, x0, 1, z0);
            }
            out.push(0, kind === "cone" ? 0 : 1, 0, x1, kind === "cone" ? 0 : 1, z1, x0, kind === "cone" ? 0 : 1, z0);
        }
        return out;
    }
    if (kind === "torus") {
        const seg = 20, tube = 8, R = 0.42, rr = 0.16;
        const at = (u: number, v: number) => {
            const a = u*Math.PI*2, b = v*Math.PI*2;
            return [(R + rr*Math.cos(b))*Math.cos(a), 0.5 + rr*Math.sin(b), (R + rr*Math.cos(b))*Math.sin(a)];
        };
        for (let i = 0; i < seg; i++) for (let j = 0; j < tube; j++) {
            const a = at(i/seg, j/tube), b = at((i+1)/seg, j/tube), c = at(i/seg, (j+1)/tube), e = at((i+1)/seg, (j+1)/tube);
            out.push(...a, ...b, ...c, ...b, ...e, ...c);
        }
        return out;
    }
    if (kind === "pyramid") {
        const b = [[-r,0,-r],[r,0,-r],[r,0,r],[-r,0,r]];
        const top = [0,1,0];
        for (let i = 0; i < 4; i++) {
            const p0 = b[i], p1 = b[(i+1)%4];
            out.push(...p0, ...p1, ...top);
            out.push(...b[0], ...b[2], ...b[1], ...b[0], ...b[3], ...b[2]);
        }
        return out;
    }
    return null;
}

const VERT = `attribute vec3 a_pos; attribute vec3 a_normal; uniform mat4 u_mvp; uniform mat3 u_rot; uniform vec3 u_light; uniform float u_flat; varying float v_shade;
void main(){
  vec3 n = normalize(u_rot * a_normal);
  float d = max(0.0, dot(n, normalize(u_light)));
  v_shade = mix(1.0, 0.32 + 0.78 * d, u_flat);
  gl_Position = u_mvp * vec4(a_pos, 1.0);
}`;
const SKY_VERT = `attribute vec3 a_pos; attribute vec2 a_uv; uniform mat4 u_mvp; varying vec2 v_uv; void main(){ v_uv = a_uv; gl_Position = u_mvp * vec4(a_pos,1.0); }`;
const SKY_FRAG = `precision mediump float; varying vec2 v_uv; uniform sampler2D u_tex; void main(){ gl_FragColor = texture2D(u_tex, v_uv); }`;

/** 等距圆柱天球：经度 2π 纬线 π，UV 直接对应全景图 */
function makeSkySphere(seg: number, rings: number, radius: number) {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let y = 0; y <= rings; y++) {
        const v = y / rings;
        const phi = v * Math.PI;
        for (let x = 0; x <= seg; x++) {
            const u = x / seg;
            const theta = u * Math.PI * 2;
            pos.push(-Math.cos(theta) * Math.sin(phi) * radius, Math.cos(phi) * radius, Math.sin(theta) * Math.sin(phi) * radius);
            uv.push(u, v);
        }
    }
    for (let y = 0; y < rings; y++) {
        for (let x = 0; x < seg; x++) {
            const a = y * (seg + 1) + x;
            const b = a + seg + 1;
            idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
    }
    return { positions: new Float32Array(pos), uvs: new Float32Array(uv), indices: new Uint16Array(idx) };
}

const FRAG = `precision mediump float; uniform vec3 u_color; uniform float u_alpha; varying float v_shade;
void main(){ gl_FragColor = vec4(u_color * v_shade, u_alpha); }`;

const STORE_KEY = "infinite-canvas-director-v1";
/** 官方导出规格 VB/HB = 1280×720，时间轴 ia = 30fps */
const EXPORT_W = 1280;
const EXPORT_H = 720;
const FPS = 30;
export default function DirectorScreen() {
    const styles = useStyles();
    const c = useColors();
    const dark = useIsDark();
    const h = useHaptics();
    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const params = useLocalSearchParams<{ id?: string; node?: string }>();
    const storeKey = params.id && params.node ? `${STORE_KEY}:${params.id}:${params.node}` : STORE_KEY;

    const [objects, setObjects] = useState<DObject[]>(() => [makeCharacter(0), makeCamera(0)]);
    const [scene, setScene] = useState<SceneSettings>(() => defaultScene(!dark));
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [time, setTime] = useState(0);
    const [durationSec, setDurationSec] = useState<number>(DURATION);
    const [playing, setPlaying] = useState(false);
    const [loop, setLoop] = useState(true);
    const loopRef2 = useRef(true);
    const [autoFrame, setAutoFrame] = useState(false);
    const autoFrameRef = useRef(false);
    const [mode, setMode] = useState<"director" | "camera">("director");
    const [activeCam, setActiveCam] = useState<string | null>(() => objects.find((o) => o.kind === "camera")?.id ?? null);
    const [leftOpen, setLeftOpen] = useState(true);
    const [viewSize, setViewSize] = useState({ w: 1, h: 1 });
    const [leftW, setLeftW] = useState<number | null>(null);
    const leftStart = useRef({ pageX: 0, base: 0 });
    const leftGrant = useCallback(
        (e: GestureResponderEvent) => {
            leftStart.current = {
                pageX: e.nativeEvent.pageX,
                base: leftW ?? Math.min(268, Math.round(viewSize.w * 0.72)),
            };
        },
        [leftW, viewSize.w],
    );
    const leftMove = useCallback(
        (e: GestureResponderEvent) => {
            const dx = e.nativeEvent.pageX - leftStart.current.pageX;
            setLeftW(Math.max(0, Math.min(viewSize.w * 0.9, leftStart.current.base + dx)));
        },
        [viewSize.w],
    );
    const leftRelease = useCallback(
        (e: GestureResponderEvent) => {
            const dx = e.nativeEvent.pageX - leftStart.current.pageX;
            const final = leftStart.current.base + dx;
            if (final < 120) {
                setLeftOpen(false);
                setLeftW(null);
            } else {
                setLeftW(Math.min(viewSize.w * 0.9, final));
            }
        },
        [viewSize.w],
    );
    const leftDrag = useMemo(
        () => ({
            onStartShouldSetResponder: () => true,
            onResponderGrant: leftGrant,
            onResponderMove: leftMove,
            onResponderRelease: leftRelease,
        }),
        [leftGrant, leftMove, leftRelease],
    );
    const [rightOpen, setRightOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [captures, setCaptures] = useState<{ uri: string; cameraId: string; t: number }[]>([]);
    const [timelineOpen, setTimelineOpen] = useState(false);
    const [panoramas, setPanoramas] = useState<{ id: string; label: string; uri: string }[]>([]);
    const [panoramaPath, setPanoramaPath] = useState<string | null>(null);
    const [propMeshes, setPropMeshes] = useState<Record<string, GlbMesh>>({});
    const [channel, setChannel] = useState<Channel>("x");
    const [toolMode, setToolMode] = useState<"移动" | "旋转" | "缩放">("移动");
    const [aspect, setAspect] = useState("自动");
    const [ratioOpen, setRatioOpen] = useState(false);
    const [addMenu, setAddMenu] = useState<null | "actor" | "library">(null);
    const [geomOpen, setGeomOpen] = useState(false);
    const insets = useSafeAreaInsets();
    const [tab, setTab] = useState<"props" | "pose" | "capture">("pose");
    const [labels, setLabels] = useState<{ id: string; name: string; x: number; y: number; color: string }[]>([]);
    const [mesh, setMesh] = useState<Skeleton | null>(null);
    const [busy, setBusy] = useState(false);
    const [meshError, setMeshError] = useState<string | null>(null);

    /* 相机 */
    const [orbit, setOrbit] = useState({ yaw: 0.62, pitch: 0.28, dist: 6.4, target: [0, 0.95, 0] as number[] });

    const glRef = useRef<ExpoWebGLRenderingContext | null>(null);
    const redrawRef = useRef<() => void>(() => undefined);
    const loopRef = useRef<number | null>(null);
    const dragRef = useRef<DragState>({ mode: "orbit", lastX: 0, lastY: 0, lastDist: 0, travel: 0, grab: null, transform: null });
    const lastLabelAt = useRef(0);
    const labelCountRef = useRef(labels.length);
    const stateRef = useRef({ objects, scene, time, orbit, mode, activeCam, mesh, selectedId, panoramaPath, propMeshes, toolMode, aspect, viewSize });

    useEffect(() => {
        loopRef2.current = loop;
        autoFrameRef.current = autoFrame;
        labelCountRef.current = labels.length;
        stateRef.current = { objects, scene, time, orbit, mode, activeCam, mesh, selectedId, panoramaPath, propMeshes, toolMode, aspect, viewSize };
    }, [activeCam, aspect, autoFrame, labels.length, loop, mesh, mode, objects, orbit, panoramaPath, propMeshes, scene, selectedId, time, toolMode, viewSize]);

    useEffect(() => {
        if (activeCam && objects.some((o) => o.id === activeCam)) return;
        const first = objects.find((o) => o.kind === "camera");
        if (!first) return;
        const timer = setTimeout(() => setActiveCam(first.id), 0);
        return () => clearTimeout(timer);
    }, [activeCam, objects]);

    const selected = useMemo(() => objects.find((o) => o.id === selectedId) ?? null, [objects, selectedId]);

    /* ---------------- 载入 GLB ---------------- */
    useEffect(() => {
        let alive = true;
        // 模型字节内嵌在包里，推迟到下一帧解析，避免挡住首屏
        const timer = setTimeout(() => {
            try {
                const sk = skeletonFromBase64(MANNEQUIN_GLB_B64);
                if (alive) setMesh(sk);
            } catch (e) {
                if (alive) setMeshError(e instanceof Error ? e.message : "模型解析失败");
            }
        }, 60);
        return () => {
            alive = false;
            clearTimeout(timer);
        };
    }, []);

    /* ---------------- 本地持久化 ---------------- */
    const loadedRef = useRef(false);
    useEffect(() => {
        (async () => {
            try {
                const raw = await AsyncStorage.getItem(storeKey);
                if (raw) {
                    const data = JSON.parse(raw) as { objects?: DObject[]; scene?: SceneSettings };
                    if (Array.isArray(data.objects)) setObjects(data.objects);
                    if (data.scene) setScene({ ...defaultScene(!dark), ...data.scene });
                }
            } catch {
                /* 忽略损坏的本地存档 */
            } finally {
                loadedRef.current = true;
            }
        })();
    }, [dark, storeKey]);

    useEffect(() => {
        if (!loadedRef.current) return;
        const id = setTimeout(() => {
            void AsyncStorage.setItem(storeKey, JSON.stringify({ objects, scene }));
        }, 400);
        return () => clearTimeout(id);
    }, [objects, scene, storeKey]);

    /* ---------------- 与画布节点同步 ---------------- */
    const syncReady = useRef(false);
    useEffect(() => {
        if (!token || !params.id || !params.node) {
            syncReady.current = true;
            return;
        }
        (async () => {
            try {
                const list = await listCanvasProjects(serverUrl, token);
                const proj = (list ?? []).find((p) => p.id === params.id);
                const node = proj?.nodes?.find((n) => n.id === params.node);
                const saved = node?.metadata?.directorProject as
                    | { version?: number; objects?: DObject[]; scene?: SceneSettings }
                    | undefined;
                const panos = ((proj?.nodes ?? []) as { id: string; type: string; title?: string; metadata?: Record<string, unknown> }[])
                    .filter((n) => n.type === "panorama")
                    .map((n) => {
                        const meta = (n.metadata ?? {}) as Record<string, unknown>;
                        const key = typeof meta.storageKey === "string" ? meta.storageKey : "";
                        const refs = Array.isArray(meta.references) ? meta.references : [];
                        // 与网页端 resolveMediaUrl 一致：先直链（content/url/publicUrl/references），再回落到存储键
                        const direct = [
                            typeof meta.content === "string" ? meta.content : "",
                            typeof meta.url === "string" ? meta.url : "",
                            typeof meta.publicUrl === "string" ? meta.publicUrl : "",
                            typeof refs[0] === "string" ? refs[0] : "",
                        ].find((v) => v && /^(https?:|data:)/.test(v));
                        const uri = direct || (key ? storageUrl(serverUrl, key) : "");
                        return { id: n.id, label: n.title || "全景图", uri };
                    })
                    .filter((n) => Boolean(n.uri));
                setPanoramas(panos);
                if (Array.isArray(saved?.objects)) setObjects(saved.objects);
                if (saved?.scene) setScene({ ...defaultScene(!dark), ...saved.scene });
                // 重新打开时把已保存的 GLB 模型重新解析回网格，否则道具会渲染成空
                const uris = Array.from(
                    new Set(
                        (Array.isArray(saved?.objects) ? saved!.objects! : [])
                            .map((o) => (typeof o?.modelUri === "string" ? o.modelUri : ""))
                            .filter((u): u is string => Boolean(u)),
                    ),
                );
                for (const uri of uris) {
                    try {
                        const mesh = await loadGlbMesh(uri, 1.8);
                        setPropMeshes((prev) => (prev[uri] ? prev : { ...prev, [uri]: mesh }));
                    } catch {
                        /* 单个模型失败不影响其它对象 */
                    }
                }
            } catch {
                /* 忽略读取失败 */
            } finally {
                syncReady.current = true;
            }
        })();
    }, [dark, params.id, params.node, serverUrl, token]);

    useEffect(() => {
        if (!syncReady.current || !token || !params.id || !params.node) return;
        const timer = setTimeout(() => {
            void (async () => {
                try {
                    const list = await listCanvasProjects(serverUrl, token);
                    const proj = (list ?? []).find((p) => p.id === params.id);
                    if (!proj) return;
                    await saveCanvasProject(serverUrl, token, {
                        ...proj,
                        nodes: (proj.nodes ?? []).map((n) =>
                            n.id === params.node
                                ? { ...n, metadata: { ...n.metadata, directorProject: { version: 1, objects, scene, captures: captures.length } } }
                                : n,
                        ),
                        updatedAt: new Date().toISOString(),
                    } as never);
                } catch {
                    /* 忽略写入失败 */
                }
            })();
        }, 1500);
        return () => clearTimeout(timer);
    }, [captures.length, objects, params.id, params.node, scene, serverUrl, token]);

    /* ---------------- 播放 ---------------- */
    const repaint = useCallback(() => {
        requestAnimationFrame(() => redrawRef.current());
    }, []);
    const selectObject = useCallback((id: string | null) => {
        setSelectedId(id);
        stateRef.current = { ...stateRef.current, selectedId: id };
    }, []);

    useEffect(() => {
        repaint();
    }, [objects, repaint, scene, selectedId, toolMode, aspect]);

    useEffect(() => {
        if (!playing) {
            if (loopRef.current) cancelAnimationFrame(loopRef.current);
            loopRef.current = null;
            return;
        }
        let last = Date.now();
        const tick = () => {
            const now = Date.now();
            const dt = (now - last) / 1000;
            last = now;
            setTime((t) => {
                const next = t + dt;
                if (next >= durationSec) return loopRef2.current ? 0 : durationSec;
                return next;
            });
            repaint();
            loopRef.current = requestAnimationFrame(tick);
        };
        loopRef.current = requestAnimationFrame(tick);
        return () => {
            if (loopRef.current) cancelAnimationFrame(loopRef.current);
        };
    }, [durationSec, playing, repaint]);

    /* ---------------- GL 初始化 ---------------- */
    const onContextCreate = useCallback((gl: ExpoWebGLRenderingContext) => {
        glRef.current = gl;
        const compile = (type: number, src: string) => {
            const sh = gl.createShader(type)!;
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            return sh;
        };
        const program = gl.createProgram()!;
        gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(program);
        gl.useProgram(program);
        gl.getExtension("OES_element_index_uint");

        // 全景天球程序
        const skyProg = gl.createProgram()!;
        gl.attachShader(skyProg, compile(gl.VERTEX_SHADER, SKY_VERT));
        gl.attachShader(skyProg, compile(gl.FRAGMENT_SHADER, SKY_FRAG));
        gl.linkProgram(skyProg);
        const skyPosAttr = gl.getAttribLocation(skyProg, "a_pos");
        const skyUvAttr = gl.getAttribLocation(skyProg, "a_uv");
        const skyMvp = gl.getUniformLocation(skyProg, "u_mvp");
        const skyTex = gl.getUniformLocation(skyProg, "u_tex");
        const sphere = makeSkySphere(32, 16, 1);
        const skyPosBuf = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, skyPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, sphere.positions, gl.STATIC_DRAW);
        const skyUvBuf = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, skyUvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, sphere.uvs, gl.STATIC_DRAW);
        const skyIdxBuf = gl.createBuffer()!;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, skyIdxBuf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sphere.indices, gl.STATIC_DRAW);
        let skyTexture: WebGLTexture | null = null;
        let skyLoadedPath = "";
        const ensureSkyTexture = (localUri: string) => {
            if (skyTexture && skyLoadedPath === localUri) return skyTexture;
            try {
                if (!skyTexture) skyTexture = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, skyTexture);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, { localUri } as unknown as TexImageSource);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                skyLoadedPath = localUri;
                return skyTexture;
            } catch {
                return null;
            }
        };

        const aPos = gl.getAttribLocation(program, "a_pos");
        const uMvp = gl.getUniformLocation(program, "u_mvp");
        const uColor = gl.getUniformLocation(program, "u_color");
        const uAlpha = gl.getUniformLocation(program, "u_alpha");
        const aNormal = gl.getAttribLocation(program, "a_normal");
        const uRot = gl.getUniformLocation(program, "u_rot");
        const uLight = gl.getUniformLocation(program, "u_light");
        const uFlat = gl.getUniformLocation(program, "u_flat");
        gl.uniform3f(uLight, 0.45, 0.82, 0.36);

        const lifts = new Map<string, number>();
        const floorLift = (sk: Skeleton, poseId: string, controls: Record<string, number>, key: string, bodyType = "mannequin") => {
            const hit = lifts.get(key);
            if (hit !== undefined) return hit;
            const v = poseVertices(sk, poseId, controls, bodyType);
            let min = Infinity;
            for (let i = 1; i < v.length; i += 3) if (v[i] < min) min = v[i];
            const lift = min < 0 ? -min : 0;
            lifts.set(key, lift);
            return lift;
        };

        const scratch = gl.createBuffer()!;
        const idxBuf = gl.createBuffer()!;
        const posBufs = new Map<string, WebGLBuffer>();
        const propIdx = new Map<string, WebGLBuffer>();
        const normalBufs = new Map<string, WebGLBuffer>();
        const uploaded = new Set<string>();

        const drawArray = (verts: number[], color: [number, number, number], mvp: M4, kind: number, alpha = 1) => {
            gl.bindBuffer(gl.ARRAY_BUFFER, scratch);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
            gl.uniformMatrix4fv(uMvp, false, mvp);
            gl.uniform3f(uColor, color[0], color[1], color[2]);
            gl.uniform1f(uAlpha, alpha);
            gl.drawArrays(kind, 0, verts.length / 3);
        };

        const redraw = () => {
            const sk = stateRef.current.mesh;
            const snap = stateRef.current;
            const w = gl.drawingBufferWidth || 1;
            const hh = gl.drawingBufferHeight || 1;
            gl.viewport(0, 0, w, hh);
            const sky = hexToRgb(snap.scene.skyColor);
            gl.clearColor(sky[0], sky[1], sky[2], 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);

            /* 相机 */
            let view: M4;
            let proj: M4;
            let eyePos: number[] = [0, 1.5, 5];
            const camObj = snap.objects.find((o) => o.id === snap.activeCam && o.kind === "camera") ?? null;
            if (snap.mode === "camera" && camObj) {
                const ry = (camObj.ry * Math.PI) / 180;
                const pt = ((camObj.pitch ?? 0) * Math.PI) / 180;
                const eye = [camObj.pos[0], camObj.pos[1], camObj.pos[2]];
                eyePos = eye;
                const tgt = camObj.targetId ? snap.objects.find((o) => o.id === camObj.targetId) : null;
                const focusY = 1.05;
                const target = tgt
                    ? [tgt.pos[0], tgt.pos[1] + 1.0, tgt.pos[2]]
                    : [
                          eye[0] - Math.sin(ry) * Math.cos(pt) * 8,
                          focusY - Math.sin(pt) * 8,
                          eye[2] - Math.cos(ry) * Math.cos(pt) * 8,
                      ];
                view = lookAtRolled(eye, target, camObj.roll ?? 0);
                proj = perspective(camObj.fov, w / hh, 0.05, 200);
            } else {
                const o = snap.orbit;
                const eye = [
                    o.target[0] + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist,
                    o.target[1] + Math.sin(o.pitch) * o.dist,
                    o.target[2] + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist,
                ];
                eyePos = eye;
                view = lookAt(eye, o.target);
                proj = perspective(52, w / hh, 0.05, 200);
            }
            const vp = mul(proj, view);
            // 画幅：按 aspect 在 GL 表面里取一块居中矩形
            const frame = aspectViewport(w, hh, stateRef.current.aspect);
            gl.viewport(frame.x, frame.y, frame.width, frame.height);

            /* 场景根 */
            const s = snap.scene;
            const root = TRS(s.position, s.rotation, s.scale);

            /* 全景天球 */
            if (snap.panoramaPath) {
                const tex = ensureSkyTexture(snap.panoramaPath);
                if (tex) {
                    gl.useProgram(skyProg);
                    gl.disable(gl.DEPTH_TEST);
                    gl.activeTexture(gl.TEXTURE0);
                    gl.bindTexture(gl.TEXTURE_2D, tex);
                    gl.uniform1i(skyTex, 0);
                    gl.uniformMatrix4fv(
                        skyMvp,
                        false,
                        mul(vp, TRS([eyePos[0], eyePos[1], eyePos[2]], [0, snap.scene.panoramaYaw, 0], snap.scene.panoramaRadius)),
                    );
                    gl.bindBuffer(gl.ARRAY_BUFFER, skyPosBuf);
                    gl.enableVertexAttribArray(skyPosAttr);
                    gl.vertexAttribPointer(skyPosAttr, 3, gl.FLOAT, false, 0, 0);
                    gl.bindBuffer(gl.ARRAY_BUFFER, skyUvBuf);
                    gl.enableVertexAttribArray(skyUvAttr);
                    gl.vertexAttribPointer(skyUvAttr, 2, gl.FLOAT, false, 0, 0);
                    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, skyIdxBuf);
                    gl.drawElements(gl.TRIANGLES, sphere.indices.length, gl.UNSIGNED_SHORT, 0);
                    gl.enable(gl.DEPTH_TEST);
                    gl.useProgram(program);
                }
            }

            /* 地面与网格（网页端 地面/网格显示/地面高度） */
            const gridColor = dark ? [0.24, 0.25, 0.28] : [0.78, 0.79, 0.82];
            const groundY = s.groundHeight;
            if (s.showGround) {
                const groundColor = dark ? [0.14, 0.15, 0.18] : [0.88, 0.89, 0.92];
                const r0 = -100;
                const r1 = 100;
                const quad = [r0, groundY, r0, r1, groundY, r0, r1, groundY, r1, r0, groundY, r0, r1, groundY, r1, r0, groundY, r1];
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
                drawArray(quad, groundColor as [number, number, number], mul(vp, root), gl.TRIANGLES, Math.max(0, Math.min(1, s.groundOpacity)));
                gl.depthMask(true);
                gl.disable(gl.BLEND);
            }
            if (s.showGrid) {
                // 网页端 GridHelper(200, 200)：200×200 范围、1m 一格
                const lines: number[] = [];
                for (let i = -100; i <= 100; i += 1) {
                    if (i === 0) continue;
                    lines.push(i, groundY, -100, i, groundY, 100);
                    lines.push(-100, groundY, i, 100, groundY, i);
                }
                drawArray(lines, gridColor as [number, number, number], mul(vp, root), gl.LINES);
                const axisColor = dark ? [0.4, 0.45, 0.55] : [0.6, 0.64, 0.72];
                drawArray([0, groundY, -100, 0, groundY, 100, -100, groundY, 0, 100, groundY, 0], axisColor as [number, number, number], mul(vp, root), gl.LINES);
            }

            /* 机位视锥（对齐 three.js CameraHelper）：白色线框，一眼看清每个机位的取景范围 */
            const frustumLines: number[] = [];
            snap.objects.forEach((o) => {
                if (o.kind !== "camera" || !o.visible) return;
                const yaw = (o.ry * Math.PI) / 180;
                const pitch = ((o.pitch ?? 0) * Math.PI) / 180;
                const dir: Vec3 = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
                const rightAxis = normalize3(cross3(dir, [0, 1, 0]));
                const upAxis = normalize3(cross3(rightAxis, dir));
                const near = 0.18;
                const far = 1.9;
                const halfH = Math.tan((o.fov * Math.PI) / 360);
                const halfW = halfH * 1.6;
                const corner = (d: number, sx: number, sy: number): Vec3 => {
                    const base = add3(o.pos, scale3(dir, d));
                    return add3(base, add3(scale3(rightAxis, sx * halfW * d), scale3(upAxis, sy * halfH * d)));
                };
                const nearCorners = [corner(near, -1, -1), corner(near, 1, -1), corner(near, 1, 1), corner(near, -1, 1)];
                const farCorners = [corner(far, -1, -1), corner(far, 1, -1), corner(far, 1, 1), corner(far, -1, 1)];
                for (let i = 0; i < 4; i += 1) {
                    const j = (i + 1) % 4;
                    frustumLines.push(
                        nearCorners[i][0], nearCorners[i][1], nearCorners[i][2], nearCorners[j][0], nearCorners[j][1], nearCorners[j][2],
                        farCorners[i][0], farCorners[i][1], farCorners[i][2], farCorners[j][0], farCorners[j][1], farCorners[j][2],
                        o.pos[0], o.pos[1], o.pos[2], farCorners[i][0], farCorners[i][1], farCorners[i][2],
                    );
                }
            });
            if (frustumLines.length) {
                drawArray(frustumLines, (dark ? [0.55, 0.58, 0.64] : [0.72, 0.74, 0.8]) as [number, number, number], mul(vp, root), gl.LINES);
            }

            /* 角色 */
            const charColorOf = (hex: string) => hexToRgb(hex);
            snap.objects.forEach((o) => {
                if (!o.visible) return;
                const legacy = sampleKeys(o.keys, snap.time, {
                    t: 0,
                    pos: o.pos,
                    ry: o.ry,
                    scale: o.scale,
                    ease: "linear" as Ease,
                });
                const px = sampleChannel(o.tracks?.x, snap.time, legacy.pos[0]);
                const py = sampleChannel(o.tracks?.y, snap.time, legacy.pos[1]);
                const pz = sampleChannel(o.tracks?.z, snap.time, legacy.pos[2]);
                const ry = sampleChannel(o.tracks?.ry, snap.time, legacy.ry);
                const sc = sampleChannel(o.tracks?.scale, snap.time, legacy.scale);
                const poseIdx = sampleChannel(o.tracks?.pose, snap.time, -1);
                const poseId =
                    poseIdx >= 0
                        ? POSES[Math.max(0, Math.min(POSES.length - 1, Math.round(poseIdx)))].id
                        : samplePose(o.poseKeys, snap.time, o.poseId);
                const poseRotation = o.rotation3 ?? [0, 0, 0];
                const poseScale = o.scale3 ?? [1, 1, 1];
                const rx = sampleChannel(o.tracks?.rx, snap.time, poseRotation[0]);
                const rz = sampleChannel(o.tracks?.rz, snap.time, poseRotation[2]);
                const sx = sampleChannel(o.tracks?.sx, snap.time, poseScale[0]);
                const sy = sampleChannel(o.tracks?.sy, snap.time, poseScale[1]);
                const sz = sampleChannel(o.tracks?.sz, snap.time, poseScale[2]);
                const objectRotation: Vec3 = [rx, ry + poseRotation[1], rz];
                const objectScale: Vec3 = [sc * sx, sc * sy, sc * sz];
                const pkey = controlsKey(poseId, o.controls, o.bodyType);
                const lift = o.kind === "character" && sk ? floorLift(sk, poseId, o.controls, pkey, o.bodyType) : 0;
                const model = mul(root, TRS([px, py + lift, pz], objectRotation, objectScale));

                if (o.kind === "prop") {
                    if (o.primitive) {
                        const verts = primitiveVerts(o.primitive);
                        if (verts) drawArray(verts, charColorOf(o.colorHex), mul(vp, model), gl.TRIANGLES);
                        return;
                    }
                    const glb = o.modelUri ? snap.propMeshes[o.modelUri] : null;
                    if (!glb) return;
                    const key2 = "prop:" + o.id;
                    let pb = posBufs.get(key2);
                    if (!pb) {
                        pb = gl.createBuffer()!;
                        posBufs.set(key2, pb);
                        gl.bindBuffer(gl.ARRAY_BUFFER, pb);
                        gl.bufferData(gl.ARRAY_BUFFER, glb.positions, gl.STATIC_DRAW);
                    }
                    let ib = propIdx.get(key2);
                    if (!ib) {
                        ib = gl.createBuffer()!;
                        propIdx.set(key2, ib);
                        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
                        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, glb.indices, gl.STATIC_DRAW);
                    }
                    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
                    gl.enableVertexAttribArray(aPos);
                    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
                    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
                    const prgb = charColorOf(o.colorHex);
                    gl.uniformMatrix4fv(uMvp, false, mul(vp, model));
                    gl.uniform3f(uColor, prgb[0], prgb[1], prgb[2]);
                    gl.drawElements(gl.TRIANGLES, glb.indices.length, gl.UNSIGNED_INT, 0);
                    return;
                }

                if (o.kind === "camera") {
                    // 机位线框
                    const giz = [
                        0, 0, 0, -0.45, 0.28, 0.7, 0, 0, 0, 0.45, 0.28, 0.7, 0, 0, 0, 0.45, -0.28, 0.7, 0, 0, 0, -0.45, -0.28, 0.7,
                        -0.45, 0.28, 0.7, 0.45, 0.28, 0.7, 0.45, 0.28, 0.7, 0.45, -0.28, 0.7, 0.45, -0.28, 0.7, -0.45, -0.28, 0.7,
                        -0.45, -0.28, 0.7, -0.45, 0.28, 0.7,
                    ];
                    drawArray(giz, charColorOf(o.colorHex), mul(vp, model), gl.LINES);
                    return;
                }
                if (!sk) {
                    drawArray(
                        [0, 0, 0, 0.4, 0, 0, 0, 0.4, 0, 0, 0, 0.4, 0.4, 0.4, 0, 0, 0.4, 0.4, 0.4, 0, 0, 0, 0.4, 0, 0.4, 0.4, 0.4],
                        charColorOf(o.colorHex),
                        mul(vp, model),
                        gl.TRIANGLES,
                    );
                    return;
                }
                const verts = poseVertices(sk, poseId, o.controls, o.bodyType);
                let buf = posBufs.get(pkey);
                if (!buf) {
                    buf = gl.createBuffer()!;
                    posBufs.set(pkey, buf);
                }
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                if (!uploaded.has(pkey)) {
                    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
                    uploaded.add(pkey);
                }
                gl.enableVertexAttribArray(aPos);
                gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sk.indices, gl.STATIC_DRAW);
                // 法线 + 光照
                const nrm = poseNormals(pkey);
                if (nrm && aNormal >= 0) {
                    let nb = normalBufs.get(pkey);
                    if (!nb) {
                        nb = gl.createBuffer()!;
                        normalBufs.set(pkey, nb);
                        gl.bindBuffer(gl.ARRAY_BUFFER, nb);
                        gl.bufferData(gl.ARRAY_BUFFER, nrm, gl.STATIC_DRAW);
                    }
                    gl.bindBuffer(gl.ARRAY_BUFFER, nb);
                    gl.enableVertexAttribArray(aNormal);
                    gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 0, 0);
                    gl.uniform1f(uFlat, 1);
                    gl.uniformMatrix3fv(uRot, false, rotationMat3(objectRotation));
                }
                const rgb = charColorOf(o.colorHex);
                const drawCopy = (m: M4, dim = 1) => {
                    gl.uniformMatrix4fv(uMvp, false, mul(vp, m));
                    gl.uniform3f(uColor, rgb[0] * dim, rgb[1] * dim, rgb[2] * dim);
                    gl.drawElements(gl.TRIANGLES, sk.indices.length, gl.UNSIGNED_INT, 0);
                };
                drawCopy(model);
                if (aNormal >= 0) gl.uniform1f(uFlat, 0);
                // 群众阵列：绕角色一圈复制
                if (o.crowd > 0) {
                    for (let c = 0; c < o.crowd; c++) {
                        const ang = (c / o.crowd) * Math.PI * 2;
                        const cx = px + Math.cos(ang) * o.crowdRadius;
                        const cz = pz + Math.sin(ang) * o.crowdRadius;
                        if (aNormal >= 0) {
                            gl.uniform1f(uFlat, 1);
                            gl.uniformMatrix3fv(
                                uRot,
                                false,
                                rotationMat3([poseRotation[0], ry + (ang * 180) / Math.PI + poseRotation[1], poseRotation[2]]),
                            );
                        }
                        drawCopy(
                            mul(
                                root,
                                TRS(
                                    [cx, py + lift, cz],
                                    [poseRotation[0], ry + (ang * 180) / Math.PI + poseRotation[1], poseRotation[2]],
                                    [sc * 0.92 * poseScale[0], sc * 0.92 * poseScale[1], sc * 0.92 * poseScale[2]],
                                ),
                            ),
                            0.82,
                        );
                        if (aNormal >= 0) gl.uniform1f(uFlat, 0);
                    }
                }
            });

            /* 操作柄几何与 TransformControls.js 的 gizmoTranslate/gizmoRotate/gizmoScale 对齐 */
            const selObj = snap.objects.find((o) => o.id === snap.selectedId);
            if (selObj && snap.mode === "director") {
                const worldPosition = transformPoint(root, selObj.pos);
                const cameraDistance = Math.hypot(eyePos[0] - worldPosition[0], eyePos[1] - worldPosition[1], eyePos[2] - worldPosition[2]);
                const gizmoScale = (cameraDistance * Math.min(1.9 * Math.tan((52 * Math.PI) / 360), 7)) / 4;
                const sceneQuaternion = quaternionFromEuler(snap.scene.rotation);
                const worldQuaternion = quaternionMultiply(sceneQuaternion, quaternionFromEuler(objectEuler(selObj)));
                const localSpace = snap.toolMode === "缩放";
                const gizmoEuler = localSpace ? quaternionToEuler(worldQuaternion) : [0, 0, 0];
                const baseMatrix = TRS(worldPosition, gizmoEuler, gizmoScale);
                const baseMvp = mul(vp, baseMatrix);
                const drag = dragRef.current.transform;
                const activeAxis = dragRef.current.grab === selObj.id ? drag?.axis : null;
                const red: [number, number, number] = [1, 0, 0];
                const green: [number, number, number] = [0, 1, 0];
                const blue: [number, number, number] = [0, 0, 1];
                const yellow: [number, number, number] = [1, 1, 0];
                const gray: [number, number, number] = [0.47, 0.47, 0.47];
                const white: [number, number, number] = [1, 1, 1];
                const axisColors: Record<"X" | "Y" | "Z", [number, number, number]> = { X: red, Y: green, Z: blue };
                const colorFor = (axis: "X" | "Y" | "Z") =>
                    activeAxis === axis || Boolean(activeAxis && activeAxis.split("").some((part) => part === axis)) ? yellow : axisColors[axis];
                const batches = new Map<string, { color: [number, number, number]; alpha: number; vertices: number[] }>();
                const append = (vertices: number[], localMatrix: M4, color: [number, number, number], alpha = 1) => {
                    const key = `${color.join(",")}:${alpha}`;
                    let batch = batches.get(key);
                    if (!batch) {
                        batch = { color, alpha, vertices: [] };
                        batches.set(key, batch);
                    }
                    for (let index = 0; index < vertices.length; index += 3) {
                        const point = transformPoint(localMatrix, [vertices[index], vertices[index + 1], vertices[index + 2]]);
                        batch.vertices.push(point[0], point[1], point[2]);
                    }
                };
                const orientation: Record<"X+" | "X-" | "Y+" | "Y-" | "Z+" | "Z-", Vec3> = {
                    "X+": [0, 0, -90],
                    "X-": [0, 0, 90],
                    "Y+": [0, 0, 0],
                    "Y-": [180, 0, 0],
                    "Z+": [90, 0, 0],
                    "Z-": [-90, 0, 0],
                };
                const axisPoint = (name: "X" | "Y" | "Z", value: number): Vec3 =>
                    name === "X" ? [value, 0, 0] : name === "Y" ? [0, value, 0] : [0, 0, value];
                const addAxis = (name: "X" | "Y" | "Z", scaleMode: boolean) => {
                    const axisColor = colorFor(name);
                    for (const sign of [-1, 1] as const) {
                        const suffix = `${name}${sign > 0 ? "+" : "-"}` as keyof typeof orientation;
                        const rotation = orientation[suffix];
                        const shaft = TRS([0, 0, 0], rotation, 1);
                        append(GIZMO_SHAFT, shaft, axisColor);
                        if (scaleMode) {
                            append(GIZMO_SCALE_HANDLE, TRS([0, 0.54, 0], rotation, 1), axisColor);
                        } else {
                            append(GIZMO_ARROW, TRS([0, 0.5, 0], rotation, 1), axisColor);
                        }
                    }
                };

                gl.disable(gl.DEPTH_TEST);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
                if (aNormal >= 0) gl.uniform1f(uFlat, 0);
                if (snap.toolMode === "移动") {
                    addAxis("X", false);
                    addAxis("Y", false);
                    addAxis("Z", false);
                    append(GIZMO_TRANSLATE_CENTER, I16(), activeAxis === "XYZ" ? yellow : white, activeAxis === "XYZ" ? 1 : 0.25);
                    append(GIZMO_PLANE, TRS([0.15, 0.15, 0], [0, 0, 0], 1), activeAxis?.includes("X") && activeAxis.includes("Y") ? yellow : blue, 0.5);
                    append(GIZMO_PLANE, TRS([0, 0.15, 0.15], [0, 90, 0], 1), activeAxis?.includes("Y") && activeAxis.includes("Z") ? yellow : red, 0.5);
                    append(GIZMO_PLANE, TRS([0.15, 0, 0.15], [-90, 0, 0], 1), activeAxis?.includes("X") && activeAxis.includes("Z") ? yellow : green, 0.5);
                } else if (snap.toolMode === "缩放") {
                    addAxis("X", true);
                    addAxis("Y", true);
                    addAxis("Z", true);
                    append(GIZMO_SCALE_CENTER, I16(), activeAxis === "XYZ" ? yellow : white, activeAxis === "XYZ" ? 1 : 0.25);
                    append(GIZMO_PLANE, TRS([0.15, 0.15, 0], [0, 0, 0], 1), activeAxis?.includes("X") && activeAxis.includes("Y") ? yellow : blue, 0.5);
                    append(GIZMO_PLANE, TRS([0, 0.15, 0.15], [0, 90, 0], 1), activeAxis?.includes("Y") && activeAxis.includes("Z") ? yellow : red, 0.5);
                    append(GIZMO_PLANE, TRS([0.15, 0, 0.15], [-90, 0, 0], 1), activeAxis?.includes("X") && activeAxis.includes("Z") ? yellow : green, 0.5);
                } else {
                    /* 半圆弧按官方 atan2 规则绕自身轴旋转，始终朝向相机 */
                    const gizmoView = directorCameraView(snap, w, hh);
                    const align = normalize3(sub3(gizmoView.eye, worldPosition));
                    const spinX = (Math.atan2(-align[1], align[2]) * 180) / Math.PI;
                    const spinY = (Math.atan2(align[0], align[2]) * 180) / Math.PI;
                    const spinZ = (Math.atan2(align[1], align[0]) * 180) / Math.PI;
                    append(GIZMO_RING_X, TRS([0, 0, 0], [spinX, 0, 0], 1), activeAxis === "X" ? yellow : red);
                    append(GIZMO_RING_Y, TRS([0, 0, 0], [0, spinY, 0], 1), activeAxis === "Y" ? yellow : green);
                    append(GIZMO_RING_Z, TRS([0, 0, 0], [0, 0, spinZ], 1), activeAxis === "Z" ? yellow : blue);
                }
                for (const batch of batches.values()) drawArray(batch.vertices, batch.color, baseMvp, gl.TRIANGLES, batch.alpha);
                if (snap.toolMode === "旋转") {
                    const gizmoView = directorCameraView(snap, w, hh);
                    const cameraRing = (geometry: number[]) => {
                        const worldVertices: number[] = [];
                        for (let index = 0; index < geometry.length; index += 3) {
                            const point = add3(
                                worldPosition,
                                scale3(
                                    add3(scale3(gizmoView.right, geometry[index]), add3(scale3(gizmoView.up, geometry[index + 1]), scale3(gizmoView.forward, geometry[index + 2]))),
                                    gizmoScale,
                                ),
                            );
                            worldVertices.push(point[0], point[1], point[2]);
                        }
                        return worldVertices;
                    };
                    drawArray(cameraRing(GIZMO_RING_XYZE), gray, vp, gl.TRIANGLES);
                    drawArray(cameraRing(GIZMO_RING_E), activeAxis === "E" ? yellow : yellow, vp, gl.TRIANGLES, activeAxis === "E" ? 1 : 0.25);
                }
                gl.depthMask(true);
                gl.disable(gl.BLEND);
                gl.enable(gl.DEPTH_TEST);
            }

            /* 选中环 */
            const sel = snap.objects.find((o) => o.id === snap.selectedId);
            if (sel) {
                const ring: number[] = [];
                for (let i = 0; i < 40; i++) {
                    const a0 = (i / 40) * Math.PI * 2;
                    const a1 = ((i + 1) / 40) * Math.PI * 2;
                    ring.push(Math.cos(a0) * 0.55, 0.012, Math.sin(a0) * 0.55, Math.cos(a1) * 0.55, 0.012, Math.sin(a1) * 0.55);
                }
                const accent = hexToRgb(c.accent);
                drawArray(ring, accent, mul(vp, mul(root, TRS(sel.pos, [0, 0, 0], sel.scale))), gl.LINES);
            }

            gl.endFrameEXP();

            /* 标签投影 */
            if (s.showLabels) {
                const now = Date.now();
                if (now - lastLabelAt.current > 140) {
                    lastLabelAt.current = now;
                    const vs = snap.viewSize;
                    const next = snap.objects
                        .filter((o) => o.visible)
                        .map((o) => {
                            const key = sampleKeys(o.keys, snap.time, {
                                t: 0,
                                pos: o.pos,
                                ry: o.ry,
                                scale: o.scale,
                                ease: "linear" as Ease,
                            });
                            const topY =
                                o.kind === "camera"
                                    ? key.pos[1] + 0.45
                                    : key.pos[1] + 1.92 * key.scale * Math.max(...(o.scale3 ?? [1, 1, 1]).map(Math.abs));
                            const p = project(
                                mul(vp, mul(root, TRS([key.pos[0], topY, key.pos[2]], [0, 0, 0], 1))),
                                [0, 0, 0],
                                frame.width,
                                frame.height,
                            );
                            return { id: o.id, name: o.name, x: p.x + frame.x, y: p.y + frame.y, color: o.colorHex, ok: p.ok };
                        })
                        .filter((x) => x.ok && x.x > -80 && x.x < snap.viewSize.w + 80 && x.y > -40 && x.y < snap.viewSize.h + 40)
                        .map(({ id, name, x, y, color }) => ({ id, name, x, y, color }));
                    setLabels(next);
                }
            } else if (labelCountRef.current > 0) {
                setLabels([]);
            }
        };

        redrawRef.current = redraw;
        redraw();
    }, [c.accent, dark]);

    /* 点选：先把包围盒 8 个角投到屏幕取 AABB，再做点是否在框内判断（手指比鼠标粗，这样好点） */
    const pick = useCallback((x: number, y: number) => {
        const snap = stateRef.current;
        const vs = snap.viewSize;
        const frame = aspectViewport(vs.w, vs.h, snap.aspect);
        const lx = x - frame.x;
        const ly = y - frame.y;
        const camera = directorCameraView(snap, frame.width, frame.height);
        const viewProjection = mul(
            perspective(camera.fov, frame.width / Math.max(1, frame.height), 0.05, 200),
            lookAtRolled(camera.eye, camera.target, camera.roll),
        );
        const root = TRS(snap.scene.position, snap.scene.rotation, snap.scene.scale);
        const projectPoint = (point: Vec3) =>
            project(mul(viewProjection, mul(root, TRS(point, [0, 0, 0], 1))), [0, 0, 0], frame.width, frame.height);
        const best = { id: "", area: Number.POSITIVE_INFINITY, distance: 64 };
        snap.objects.forEach((object) => {
            if (!object.visible) return;
            const key = sampleKeys(object.keys, snap.time, { t: 0, pos: object.pos, ry: object.ry, scale: object.scale, ease: "linear" });
            const heightScale = Math.max(...(object.scale3 ?? [1, 1, 1]).map(Math.abs));
            const halfW = object.kind === "camera" ? 0.4 : 0.6 * key.scale * heightScale;
            const bottom = key.pos[1];
            const top = object.kind === "camera" ? key.pos[1] + 0.9 : key.pos[1] + 1.9 * key.scale * heightScale;
            let minX = Number.POSITIVE_INFINITY;
            let maxX = Number.NEGATIVE_INFINITY;
            let minY = Number.POSITIVE_INFINITY;
            let maxY = Number.NEGATIVE_INFINITY;
            let resolvable = true;
            for (const sx of [-1, 1]) {
                for (const sy of [0, 1]) {
                    for (const sz of [-1, 1]) {
                        const p = projectPoint([key.pos[0] + sx * halfW, bottom + (top - bottom) * sy, key.pos[2] + sz * halfW]);
                        if (!p.ok) {
                            resolvable = false;
                            break;
                        }
                        minX = Math.min(minX, p.x);
                        maxX = Math.max(maxX, p.x);
                        minY = Math.min(minY, p.y);
                        maxY = Math.max(maxY, p.y);
                    }
                }
            }
            if (resolvable) {
                const pad = 14;
                if (lx >= minX - pad && lx <= maxX + pad && ly >= minY - pad && ly <= maxY + pad) {
                    const area = Math.max(1, (maxX - minX) * (maxY - minY));
                    if (area < best.area) {
                        best.id = object.id;
                        best.area = area;
                    }
                    return;
                }
            }
            const center = projectPoint([key.pos[0], (bottom + top) / 2, key.pos[2]]);
            if (!center.ok) return;
            const distance = Math.hypot(center.x - lx, center.y - ly);
            if (!best.id && distance < best.distance) {
                best.id = object.id;
                best.distance = distance;
            }
        });
        if (best.id) h.select();
        selectObject(best.id || null);
    }, [h, selectObject]);

    /* ---------------- 手势 ---------------- */
    const panGrant = useCallback((e: GestureResponderEvent) => {
                const touches = e.nativeEvent.touches;
                const snap = stateRef.current;
                const x = e.nativeEvent.locationX;
                const y = e.nativeEvent.locationY;
                const size = snap.viewSize;
                const transform = touches.length === 1 && snap.mode === "director"
                    ? beginTransformDrag(snap, x, y, size.w, size.h)
                    : null;
                dragRef.current = {
                    mode: touches.length > 1 ? "pan" : transform ? "transform" : "orbit",
                    grab: transform ? snap.selectedId : null,
                    transform,
                    lastX: x,
                    lastY: y,
                    lastDist: 0,
                    travel: 0,
                };
    }, [repaint]);

    const panMove = useCallback((e: GestureResponderEvent) => {
                const touches = e.nativeEvent.touches;
                const d = dragRef.current;
                if (touches.length > 1) {
                    const [a, b] = touches;
                    const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
                    if (d.lastDist > 0) {
                        const k = d.lastDist / Math.max(1, dist);
                        const snap = stateRef.current;
                        const camId = snap.mode === "camera" ? snap.activeCam : null;
                        const cam = camId ? snap.objects.find((o) => o.id === camId && o.kind === "camera") : null;
                        if (cam) {
                            setObjects((list) =>
                                list.map((o) =>
                                    o.id === cam.id ? { ...o, fov: Math.min(120, Math.max(10, o.fov / k)) } : o,
                                ),
                            );
                            repaint();
                        } else {
                            setOrbit((o) => ({ ...o, dist: Math.min(30, Math.max(1.2, o.dist * k)) }));
                        }
                    }
                    d.lastDist = dist;
                    const mx = (a.pageX + b.pageX) / 2;
                    const my = (a.pageY + b.pageY) / 2;
                    if (d.lastX && d.mode === "pan") {
                        const dx = mx - d.lastX;
                        const dy = my - d.lastY;
                        setOrbit((o) => {
                            const yaw = o.yaw;
                            const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
                            const fwd = [Math.sin(yaw), 0, Math.cos(yaw)];
                            const k2 = o.dist * 0.0016;
                            return {
                                ...o,
                                target: [
                                    o.target[0] - right[0] * dx * k2 - fwd[0] * dy * k2,
                                    o.target[1],
                                    o.target[2] - right[2] * dx * k2 - fwd[2] * dy * k2,
                                ],
                            };
                        });
                    }
                    d.mode = "pan";
                    d.grab = null;
                    d.transform = null;
                    d.lastX = mx;
                    d.lastY = my;
                    repaint();
                    return;
                }
                const x = e.nativeEvent.locationX;
                const y = e.nativeEvent.locationY;
                const dx = x - d.lastX;
                const dy = y - d.lastY;
                d.lastX = x;
                d.lastY = y;
                d.travel += Math.abs(dx) + Math.abs(dy);
                const snap = stateRef.current;
                if (d.mode === "transform" && d.grab && d.transform) {
                    const grabId = d.grab;
                    const transform = d.transform;
                    setObjects((list) => list.map((o) => o.id === grabId ? applyTransformDrag(o, transform, snap.scene, x, y) : o));
                    repaint();
                    return;
                }
                const camId = snap.mode === "camera" ? snap.activeCam : null;
                const cam = camId ? snap.objects.find((o) => o.id === camId && o.kind === "camera") : null;
                if (cam) {
                    // 机位视角：拖动直接转机位（水平朝向 + 俯仰），改完立刻重画
                    setObjects((list) =>
                        list.map((o) =>
                            o.id === cam.id
                                ? {
                                      ...o,
                                      ry: o.ry - dx * 0.35,
                                      pitch: Math.min(60, Math.max(-60, (o.pitch ?? 0) + dy * 0.25)),
                                  }
                                : o,
                        ),
                    );
                    repaint();
                    return;
                }
                setOrbit((o) => ({
                    ...o,
                    yaw: o.yaw - dx * 0.012,
                    pitch: Math.min(1.35, Math.max(-0.25, o.pitch + dy * 0.008)),
                }));
                repaint();
    }, [repaint]);

    const panRelease = useCallback((e: GestureResponderEvent) => {
                const d = dragRef.current;
                if (d.mode !== "transform" && d.travel < 14) pick(e.nativeEvent.locationX, e.nativeEvent.locationY);
                d.grab = null;
                d.transform = null;
                repaint();
    }, [pick, repaint]);

    const panTerminate = useCallback(() => {
                dragRef.current.grab = null;
                dragRef.current.transform = null;
                repaint();
    }, [repaint]);

    const pan = useMemo(
        () => ({
            onStartShouldSetResponder: () => true,
            onMoveShouldSetResponder: () => true,
            onResponderGrant: panGrant,
            onResponderMove: panMove,
            onResponderRelease: panRelease,
            onResponderTerminate: panTerminate,
        }),
        [panGrant, panMove, panRelease, panTerminate],
    );

    /* ---------------- 操作 ---------------- */
    const patchObject = useCallback((id: string, patch: Partial<DObject>) => {
        const touchesTransform =
            patch.pos !== undefined ||
            patch.ry !== undefined ||
            patch.rotation3 !== undefined ||
            patch.scale !== undefined ||
            patch.scale3 !== undefined;
        setObjects((list) =>
            list.map((o) => {
                if (o.id !== id) return o;
                const next = { ...o, ...patch };
                if (!autoFrameRef.current || !touchesTransform) return next;
                const t = stateRef.current.time;
                const hd = EASE_HANDLES.linear;
                const tracks = { ...next.tracks };
                const put = (ch: Channel, v: number) => {
                    tracks[ch] = pushTrackKey(tracks[ch], { t, v, h1: hd.h1, h2: hd.h2 });
                };
                put("x", next.pos[0]);
                put("y", next.pos[1]);
                put("z", next.pos[2]);
                put("rx", next.rotation3?.[0] ?? 0);
                put("ry", next.ry);
                put("rz", next.rotation3?.[2] ?? 0);
                put("scale", next.scale);
                put("sx", next.scale3?.[0] ?? 1);
                put("sy", next.scale3?.[1] ?? 1);
                put("sz", next.scale3?.[2] ?? 1);
                return { ...next, tracks };
            }),
        );
        repaint();
    }, [repaint]);

    const addCharacter = useCallback(() => {
        h.tap();
        const next = makeCharacter(objects.filter((o) => o.kind === "character").length);
        setObjects((list) => [...list, next]);
        selectObject(next.id);
    }, [h, objects, selectObject]);

    const addCamera = useCallback(() => {
        h.tap();
        const next = makeCamera(objects.filter((o) => o.kind === "camera").length);
        setObjects((list) => [...list, next]);
        setActiveCam(next.id);
        stateRef.current = { ...stateRef.current, activeCam: next.id };
        selectObject(next.id);
    }, [h, objects, selectObject]);

    const removeSelected = useCallback(() => {
        if (!selected) return;
        h.warn();
        setObjects((list) => list.filter((o) => o.id !== selected.id));
        selectObject(null);
    }, [h, selected, selectObject]);

    const addKey = useCallback(() => {
        if (!selected) return;
        h.tap();
        const ch = channel;
        setObjects((list) =>
            list.map((o) => {
                if (o.id !== selected.id) return o;
                const legacy = sampleKeys(o.keys, time, { t: 0, pos: o.pos, ry: o.ry, scale: o.scale, ease: "linear" as Ease });
                const rot3 = o.rotation3 ?? [0, 0, 0];
                const scl3 = o.scale3 ?? [1, 1, 1];
                const v =
                    ch === "x"
                        ? sampleChannel(o.tracks?.x, time, legacy.pos[0])
                        : ch === "y"
                          ? sampleChannel(o.tracks?.y, time, legacy.pos[1])
                          : ch === "z"
                            ? sampleChannel(o.tracks?.z, time, legacy.pos[2])
                            : ch === "rx"
                              ? sampleChannel(o.tracks?.rx, time, rot3[0])
                              : ch === "ry"
                                ? sampleChannel(o.tracks?.ry, time, legacy.ry)
                                : ch === "rz"
                                  ? sampleChannel(o.tracks?.rz, time, rot3[2])
                                  : ch === "scale"
                                    ? sampleChannel(o.tracks?.scale, time, legacy.scale)
                                    : ch === "sx"
                                      ? sampleChannel(o.tracks?.sx, time, scl3[0])
                                      : ch === "sy"
                                        ? sampleChannel(o.tracks?.sy, time, scl3[1])
                                        : ch === "sz"
                                          ? sampleChannel(o.tracks?.sz, time, scl3[2])
                                          : Math.max(0, POSES.findIndex((p) => p.id === samplePose(o.poseKeys, time, o.poseId)));
                const hd = EASE_HANDLES.linear;
                return {
                    ...o,
                    tracks: { ...o.tracks, [ch]: pushTrackKey(o.tracks?.[ch], { t: time, v, h1: hd.h1, h2: hd.h2 }) },
                };
            }),
        );
        repaint();
    }, [channel, h, repaint, selected, time]);

    const removeKey = useCallback(() => {
        if (!selected) return;
        h.warn();
        setObjects((list) =>
            list.map((o) =>
                o.id === selected.id
                    ? { ...o, tracks: { ...o.tracks, [channel]: (o.tracks?.[channel] ?? []).filter((k) => Math.abs(k.t - time) > 0.12) } }
                    : o,
            ),
        );
        repaint();
    }, [channel, h, repaint, selected, time]);

    const setEase = useCallback(
        (ease: Ease) => {
            if (!selected) return;
            const hd = EASE_HANDLES[ease];
            setObjects((list) =>
                list.map((o) =>
                    o.id === selected.id
                        ? {
                              ...o,
                              keys: o.keys.map((k) => ({ ...k, ease })),
                              tracks: {
                                  ...o.tracks,
                                  [channel]: (o.tracks?.[channel] ?? []).map((k) => ({ ...k, h1: hd.h1, h2: hd.h2 })),
                              },
                          }
                        : o,
                ),
            );
            repaint();
        },
        [channel, repaint, selected],
    );

    const setHandles = useCallback(
        (h1: [number, number], h2: [number, number]) => {
            if (!selected) return;
            setObjects((list) =>
                list.map((o) =>
                    o.id === selected.id
                        ? {
                              ...o,
                              tracks: {
                                  ...o.tracks,
                                  [channel]: (o.tracks?.[channel] ?? []).map((k) => ({ ...k, h1, h2 })),
                              },
                          }
                        : o,
                ),
            );
            repaint();
        },
        [channel, repaint, selected],
    );

    const snapshot = useCallback(async (): Promise<string | null> => {
        const gl = glRef.current;
        if (!gl) return null;
        const shot = await GLView.takeSnapshotAsync(gl, { format: "png", compress: 1 });
        const uri = typeof shot.uri === "string" ? shot.uri : null;
        if (!uri) return null;
        const aspect = stateRef.current.aspect;
        if (aspect === "自动") return uri;
        const w = gl.drawingBufferWidth || 1;
        const h = gl.drawingBufferHeight || 1;
        const frame = aspectViewport(w, h, aspect);
        try {
            return await cropRatioFile(uri, frame.width / Math.max(1, frame.height));
        } catch {
            return uri;
        }
    }, []);

    const saveShot = useCallback(async () => {
        const uri = await snapshot();
        if (!uri) {
            Alert.alert("先等场景渲染", "GL 视图还没就绪。");
            return;
        }
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm.granted) {
            Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
            return;
        }
        await MediaLibrary.createAssetAsync(uri);
        h.success();
        Alert.alert("已保存", "当前画面进了相册。");
    }, [h, snapshot]);

    const ensurePanorama = useCallback(async (uri: string | undefined) => {
        if (!uri) {
            setPanoramaPath(null);
            return;
        }
        try {
            const dir = FileSystem.cacheDirectory ?? "";
            const path = dir + "pano-" + Math.abs(uri.split("").reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) + ".img";
            const info = await FileSystem.getInfoAsync(path);
            if (!info.exists) {
                const res = await FileSystem.downloadAsync(uri, path);
                if (res.status !== 200) return;
            }
            setPanoramaPath(path);
            repaint();
        } catch {
            /* 下载失败就用天空颜色 */
        }
    }, [repaint]);

    useEffect(() => {
        const timer = setTimeout(() => void ensurePanorama(scene.panoramaUri), 0);
        return () => clearTimeout(timer);
    }, [ensurePanorama, scene.panoramaUri]);

    const addActorOfType = useCallback((bodyType: string) => {
        setAddMenu(null);
        setGeomOpen(false);
        const next = { ...makeCharacter(objects.filter((o) => o.kind === "character").length), bodyType };
        setObjects((list) => [...list, next]);
        selectObject(next.id);
        h.tap();
    }, [h, objects, selectObject]);

    const addCrowdGroup = useCallback(() => {
        setAddMenu(null);
        setGeomOpen(false);
        const firstIndex = objects.filter((o) => o.kind === "character").length;
        const crowdId = `crowd-${Date.now().toString(36)}`;
        const members = Array.from({ length: 9 }, (_, index) => {
            const row = Math.floor(index / 3) - 1;
            const column = (index % 3) - 1;
            const actor = makeCharacter(firstIndex + index);
            return {
                ...actor,
                name: `群众 ${index + 1}`,
                pos: [column * 1.2, 0, row * 1.2] as [number, number, number],
                ry: 0,
                crowd: 0,
                crowdId,
            };
        });
        setObjects((list) => [...list, ...members]);
        selectObject(members[4].id);
        h.tap();
    }, [h, objects, selectObject]);

    const addPrimitive = useCallback((prim: string) => {
        setAddMenu(null);
        setGeomOpen(false);
        const next = { ...makeProp(objects.filter((o) => o.kind === "prop").length, prim, ""), primitive: prim, modelUri: undefined };
        setObjects((list) => [...list, next]);
        selectObject(next.id);
        h.tap();
    }, [h, objects, selectObject]);

    const addLibraryModel = useCallback((uri: string) => {
        setAddMenu(null);
        const label = objects.find((o) => o.modelUri === uri)?.name ?? "本地模型";
        const next = makeProp(objects.filter((o) => o.kind === "prop").length, label, uri);
        setObjects((list) => [...list, next]);
        selectObject(next.id);
        h.tap();
    }, [h, objects, selectObject]);

    const importPanorama = useCallback(async () => {
        try {
            const res = await DocumentPicker.getDocumentAsync({ type: "image/*", copyToCacheDirectory: true });
            if (res.canceled || !res.assets?.[0]?.uri) return;
            setPanoramaPath(res.assets[0].uri);
            setScene((s) => ({ ...s, panoramaUri: res.assets[0].uri }));
            repaint();
            h.success();
        } catch (e) {
            Alert.alert("导入失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, repaint]);

    const importModel = useCallback(async () => {
        try {
            const res = await DocumentPicker.getDocumentAsync({
                type: ["model/gltf-binary", "application/octet-stream", "*/*"],
                copyToCacheDirectory: true,
            });
            if (res.canceled || !res.assets?.[0]?.uri) return;
            const asset = res.assets[0];
            if (!/\.(glb|gltf)$/i.test(asset.name ?? "")) {
                Alert.alert("只支持 GLB", "请选择 .glb 模型文件。");
                return;
            }
            const glb = await loadGlbMesh(asset.uri, 1.8);
            setPropMeshes((prev) => ({ ...prev, [asset.uri]: glb }));
            setObjects((list) => [...list, makeProp(list.filter((o) => o.kind === "prop").length, asset.name ?? "模型", asset.uri)]);
            setRightOpen(true);
            setLeftOpen(false);
            h.success();
            repaint();
        } catch (e) {
            Alert.alert("导入失败", e instanceof Error ? e.message : "未知错误");
        }
    }, [h, repaint]);

    const multiShot = useCallback(
        async (count: number) => {
            const saved: string[] = [];
            const base = { ...orbit };
            try {
                for (let i = 0; i < count; i++) {
                    setOrbit({ ...base, yaw: (i / count) * Math.PI * 2 });
                    repaint();
                    await new Promise((r) => setTimeout(r, 110));
                    const uri = await snapshot();
                    if (uri) {
                        await MediaLibrary.createAssetAsync(uri);
                        saved.push(uri);
                    }
                }
                h.success();
                Alert.alert("已完成", `${saved.length} 张截图已进相册`);
            } catch (e) {
                Alert.alert("截图失败", e instanceof Error ? e.message : "未知错误");
            } finally {
                setOrbit(base);
                repaint();
            }
        },
        [h, orbit, repaint, snapshot],
    );

    const captureCamera = useCallback(async () => {
        const camId = activeCam ?? selected?.id ?? "";
        const uri = await snapshot();
        if (!uri) {
            Alert.alert("先等场景渲染", "GL 视图还没就绪。");
            return;
        }
        h.success();
        setCaptures((prev) => [{ uri, cameraId: camId, t: time }, ...prev].slice(0, 24));
    }, [activeCam, h, selected?.id, snapshot, time]);

    /** 当前打开导演台的画布（带 id/node 参数时就是那张、那个节点） */
    const targetProject = useCallback(async () => {
        if (!token) throw new Error("先登录账号，才能写回画布");
        const list = await listCanvasProjects(serverUrl, token);
        const projects = (list ?? []) as { id: string; title?: string; nodes?: unknown[] }[];
        const target = params.id ? projects.find((p) => p.id === params.id) : projects[0];
        if (!target) throw new Error(params.id ? "找不到这张画布" : "还没有画布，先回首页建一张");
        return target;
    }, [params.id, serverUrl, token]);

    /** 新节点落在导演台节点右侧，与官方 getNextDirectorOutputY 的相对位置一致 */
    const spotNextToDirector = useCallback(
        (nodes: { id: string; position?: { x: number; y: number }; width?: number; height?: number }[]) => {
            const anchor = params.node ? nodes.find((n) => n.id === params.node) : undefined;
            if (anchor?.position) return { x: anchor.position.x + (anchor.width ?? 220) + 24, y: anchor.position.y };
            return { x: 32 + (nodes.length % 3) * 178, y: 56 + Math.floor(nodes.length / 3) * 190 };
        },
        [params.node],
    );

    const exportSequence = useCallback(async () => {
        if (busy) return;
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm.granted) {
            Alert.alert("没有相册权限", "去系统设置里打开照片权限。");
            return;
        }
        setBusy(true);
        h.grab();
        const backup = time;
        const saved: string[] = [];
        try {
            for (let t = 0; t < durationSec; t += 1 / FPS) {
                setTime(t);
                await new Promise((r) => setTimeout(r, 40));
                repaint();
                await new Promise((r) => setTimeout(r, 40));
                const shot = await snapshot();
                if (shot) {
                    const frame = await resizeToFile(shot, EXPORT_W, EXPORT_H);
                    await MediaLibrary.createAssetAsync(frame);
                    saved.push(frame);
                }
            }
            h.success();
            Alert.alert("帧序列导出完成", `${saved.length} 帧已进相册（${EXPORT_W}×${EXPORT_H} @ ${FPS}fps，共 ${durationSec}s）。`);
        } catch (e) {
            Alert.alert("导出中断", e instanceof Error ? e.message : "未知错误");
        } finally {
            setTime(backup);
            setBusy(false);
            repaint();
        }
    }, [busy, durationSec, h, repaint, snapshot, time]);

    const sendToCanvas = useCallback(async () => {
        if (!token) {
            Alert.alert("先登录", "写入画布需要登录账号。");
            return;
        }
        const uri = await snapshot();
        if (!uri) {
            Alert.alert("先等场景渲染", "GL 视图还没就绪。");
            return;
        }
        setBusy(true);
        try {
            const target = await targetProject();
            const nodes = (target.nodes ?? []) as { id: string; position?: { x: number; y: number }; width?: number; height?: number }[];
            const spot = spotNextToDirector(nodes);
            const frame = await resizeToFile(uri, EXPORT_W, EXPORT_H);
            await saveCanvasProject(serverUrl, token, {
                ...target,
                nodes: [
                    ...nodes,
                    {
                        id: `image-${Date.now().toString(36)}`,
                        type: "image",
                        title: `导演台截图 ${captures.length + 1}`,
                        position: spot,
                        width: Math.round(EXPORT_W / 8),
                        height: Math.round(EXPORT_H / 8),
                        metadata: {
                            status: "success",
                            content: frame,
                            references: [frame],
                            naturalWidth: EXPORT_W,
                            naturalHeight: EXPORT_H,
                            source: "director",
                            directorProject: {
                                version: 1,
                                time,
                                objects: objects.length,
                                cameras: objects.filter((o) => o.kind === "camera").length,
                                keys: objects.reduce((n, o) => n + o.keys.length + o.poseKeys.length, 0),
                            },
                        },
                    },
                ],
                updatedAt: new Date().toISOString(),
            } as never);
            h.success();
            Alert.alert("已写回画布", `截图进了「${target.title || "未命名画布"}」`);
        } catch (e) {
            Alert.alert("发送失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [captures.length, h, objects, serverUrl, snapshot, spotNextToDirector, targetProject, time, token]);

    /* ---------------- 底栏 ---------------- */
    const tool = useCallback(
        (icon: React.ReactNode, label: string, onPress: () => void, active = false) => (
            <Pressable
                key={label}
                onPress={onPress}
                style={({ pressed }) => [styles.tool, active ? { backgroundColor: c.accentSoft } : null, pressed ? { opacity: 0.6 } : null]}
            >
                <View style={styles.toolIcon}>{icon}</View>
                <Text style={[styles.toolLabel, active ? { color: c.accent } : null]} numberOfLines={1}>
                    {label}
                </Text>
            </Pressable>
        ),
        [c.accent, c.accentSoft, styles],
    );

    const ic = (Comp: typeof Play, size = 17) => <Comp size={size} color={c.text} strokeWidth={1.9} />;

    const activeCamObj = objects.find((o) => o.id === activeCam && o.kind === "camera") ?? null;

    /* 底栏：与网页端 lt 数组顺序一致（前三项工具 + 添加角色 + 其余项） */
    const setTool = (next: "移动" | "旋转" | "缩放") => {
        setToolMode(next);
        stateRef.current = { ...stateRef.current, toolMode: next };
        repaint();
    };
    const pill = useMemo(
        () =>
            [
                { key: "translate", icon: Move3d, label: "移动", active: toolMode === "移动", on: () => setTool("移动") },
                { key: "rotate", icon: Rotate3d, label: "旋转", active: toolMode === "旋转", on: () => setTool("旋转") },
                { key: "scale", icon: Scale3d, label: "缩放", active: toolMode === "缩放", on: () => setTool("缩放") },
                { key: "addActor", icon: UserPlus, label: "添加角色", active: addMenu === "actor", on: () => setAddMenu((v) => (v ? null : "actor")) },
                { key: "importPano", icon: ImagePlus, label: "导入全景图", on: () => void importPanorama() },
                { key: "importModel", icon: Box, label: "导入本地模型", on: () => void importModel() },
                { key: "library", icon: Boxes, label: "模型库", active: addMenu === "library", on: () => setAddMenu((v) => (v === "library" ? null : "library")) },
                { key: "addCamera", icon: Video, label: "添加机位", on: () => addCamera() },
                { key: "aspect", icon: Ratio, label: "选择画幅比例", active: ratioOpen, on: () => setRatioOpen((v) => !v) },
                { key: "shotCurrent", icon: CameraIcon, label: "当前视角截图", disabled: !selectedId, on: () => void saveShot() },
                { key: "shotFour", icon: Grid2x2, label: "四方位截图", disabled: !selectedId, on: () => void multiShot(4) },
                { key: "shotTwelve", icon: Grid3x3, label: "十二方位截图", disabled: !selectedId, on: () => void multiShot(12) },
                { key: "fullscreen", icon: Expand, label: "全屏", on: () => { setLeftOpen(false); setRightOpen(false); setTimelineOpen(false); } },
                { key: "timeline", icon: ListTree, label: "时间轴", active: timelineOpen, on: () => setTimelineOpen((v) => !v) },
            ] as { key: string; icon: typeof Play; label: string; active?: boolean; disabled?: boolean; on: () => void }[],
        [addCamera, addMenu, importModel, importPanorama, multiShot, ratioOpen, saveShot, selectedId, setTool, timelineOpen],
    );

    const libraryItems = useMemo(
        () =>
            Object.keys(propMeshes).map((uri) => ({
                uri,
                name: objects.find((o) => o.modelUri === uri)?.name ?? "本地模型",
                // eslint-disable-next-line react-hooks/refs -- 事件闭包在按下时才执行，编译器无法穿透 WebGL 重绘链路做静态判定
                onPress: () => addLibraryModel(uri),
            })),
        [addLibraryModel, objects, propMeshes],
    );

    return (
        <View style={styles.root}>
            <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
                <Text style={styles.topTitle}>3D导演台</Text>
                <View style={styles.seg}>
                    {(["director", "camera"] as const).map((m) => (
                        <Pressable
                            key={m}
                            onPress={() => {
                                h.select();
                                setMode(m);
                                repaint();
                            }}
                            style={[styles.segItem, mode === m ? styles.segItemOn : null]}
                        >
                            <Text style={[styles.segText, mode === m ? styles.segTextOn : null]}>
                                {m === "director" ? "导演视角" : "机位视角"}
                            </Text>
                        </Pressable>
                    ))}
                </View>
                <Pressable
                    onPress={() => {
                        h.tap();
                        setLeftW(null);
                        setLeftOpen((v) => !v);
                        setRightOpen(false);
                    }}
                    hitSlop={8}
                    style={styles.roundIcon}
                >
                    <LayoutList size={17} color={leftOpen ? c.accent : c.textDim} strokeWidth={1.9} />
                </Pressable>
                <Pressable
                    onPress={() => {
                        h.tap();
                        setRightOpen((v) => !v);
                    }}
                    hitSlop={8}
                    style={styles.roundIcon}
                >
                    <SlidersHorizontal size={17} color={rightOpen ? c.accent : c.textDim} strokeWidth={1.9} />
                </Pressable>
                <Pressable onPress={() => router.back()} hitSlop={10} style={styles.roundIcon}>
                    <X size={17} color={c.textDim} strokeWidth={2} />
                </Pressable>
            </View>

            <View style={{ flex: 1 }}>
                <View
                    style={styles.stage}
                    onLayout={(e) => {
                        const { width, height } = e.nativeEvent.layout;
                        setViewSize((v) => (v.w === width && v.h === height ? v : { w: width, h: height }));
                    }}
                    {...pan}
                >
                    <GLView style={{ flex: 1 }} onContextCreate={onContextCreate} />

                    {labels.map((l) => (
                        <Pressable
                            key={l.id}
                            onPress={() => {
                                h.select();
                                selectObject(l.id);
                            }}
                            hitSlop={10}
                            style={[styles.label, { left: l.x - 34, top: l.y - 16, borderColor: l.color }]}
                        >
                            <Text style={styles.labelText} numberOfLines={1}>
                                {l.name}
                            </Text>
                        </Pressable>
                    ))}

                    <View pointerEvents="none" style={[styles.axis, leftOpen ? { right: 18 } : null]}>
                        <View style={[styles.axisDot, { backgroundColor: "#22c55e", left: 30, top: 2 }]} />
                        <View style={[styles.axisDot, { backgroundColor: "#ef4444", left: 58, top: 14 }]} />
                        <View style={[styles.axisDot, { backgroundColor: "#3b82f6", left: 30, top: 26 }]} />
                        <View style={[styles.axisDot, { backgroundColor: "#94a3b8", left: 30, top: 14, width: 5, height: 5 }]} />
                        <View style={[styles.axisLine, { left: 32, top: 6, width: 26, transform: [{ rotate: "24deg" }] }]} />
                        <View style={[styles.axisLine, { left: 24, top: 13, width: 12, transform: [{ rotate: "-90deg" }] }]} />
                        <View style={[styles.axisLine, { left: 30, top: 20, width: 5, transform: [{ rotate: "90deg" }] }]} />
                    </View>

                    <View pointerEvents="none" style={styles.hud}>
                        <Text style={styles.hudText}>
                            t={time.toFixed(2)}s · 角色 {objects.filter((o) => o.kind === "character").length} · 机位 {objects.filter((o) => o.kind === "camera").length}
                            {mesh ? " · " + mesh.joints.length + " 骨" : " · 模型加载中"}
                        </Text>
                    </View>

                    {meshError ? (
                        <View pointerEvents="none" style={styles.hudWarn}>
                            <Text style={styles.hudText}>{meshError}</Text>
                        </View>
                    ) : null}

                    {selectedId ? (
                        <View pointerEvents="none" style={styles.modePill}>
                            <Text style={styles.modePillText}>
                                {toolMode} · 单指拖动调整 · 双指转视角
                            </Text>
                        </View>
                    ) : null}

                    {playing || time > 0 ? (
                        <View pointerEvents="none" style={styles.timelineStrip}>
                            <View style={[styles.timelineFill, { width: `${(time / durationSec) * 100}%` as `${number}%` }]} />
                        </View>
                    ) : null}


                </View>

                {timelineOpen ? (
                    <View style={styles.timelinePanel}>
                        <TimelinePanel
                            objects={objects}
                            selectedId={selectedId}
                            channel={channel}
                            onChannel={setChannel}
                            time={time}
                            duration={durationSec}
                            onSeek={(t) => {
                                setTime(t);
                                repaint();
                            }}
                            onSelect={(id) => selectObject(id)}
                            onAddKey={addKey}
                            onRemoveKey={removeKey}
                            onEase={setEase}
                            onHandles={setHandles}
                            playing={playing}
                            onTogglePlay={() => setPlaying((v) => !v)}
                            autoFrame={autoFrame}
                            onToggleAutoFrame={() => setAutoFrame((v) => !v)}
                            loop={loop}
                            onToggleLoop={() => setLoop((v) => !v)}
                            onExportVideo={() => void sendToCanvas()}
                            onExportFrames={() => void exportSequence()}
                            exporting={busy}
                            canExport={Boolean(activeCam)}
                            durationSec={durationSec}
                            onDurationChange={(value) => {
                                const next = Math.max(0.1, Math.min(300, Number.isFinite(value) ? value : durationSec));
                                setDurationSec(next);
                                setTime((current) => Math.min(current, next));
                            }}
                        />
                    </View>
                ) : null}

                {leftOpen ? (
                    <View style={[styles.leftPanel, { width: leftW !== null && leftW >= 160 ? leftW : Math.min(268, Math.round(viewSize.w * 0.72)) }]}>
                        <View style={styles.searchBox}>
                            <Search size={14} color={c.textFaint} strokeWidth={2} />
                            <TextInput
                                value={query}
                                onChangeText={setQuery}
                                placeholder="请输入搜索内容"
                                placeholderTextColor={c.textFaint}
                                style={styles.searchInput}
                            />
                        </View>
                        <View style={styles.leftGrip} {...leftDrag}>
                            <View style={styles.leftGripBar} />
                        </View>
                        <ScrollView contentContainerStyle={{ paddingBottom: 96 }}>
                            {(["character", "camera", "prop"] as const).map((kind) => {
                                const list = objects.filter((o) => o.kind === kind && (!query.trim() || o.name.includes(query.trim())));
                                return (
                                    <View key={kind}>
                                        <Text style={styles.groupLabel}>{kind === "character" ? "角色" : kind === "camera" ? "摄像机" : "模型"}</Text>
                                        {list.length === 0 ? <Text style={styles.groupEmpty}>暂无</Text> : null}
                                        {list.map((o) => (
                                            <Pressable
                                                key={o.id}
                                                onPress={() => {
                                                    h.select();
                                                    selectObject(o.id);
                                                    if (o.kind === "camera") setActiveCam(o.id);
                                                }}
                                                style={[styles.treeRow, selectedId === o.id ? styles.treeRowOn : null]}
                                            >
                                                {o.kind === "camera" ? (
                                                    <CameraIcon size={15} color={c.textDim} strokeWidth={1.9} />
                                                ) : (
                                                    <UserRound size={15} color={c.textDim} strokeWidth={1.9} />
                                                )}
                                                <Text style={styles.treeName} numberOfLines={1}>
                                                    {o.name}
                                                </Text>
                                                <Pressable onPress={() => patchObject(o.id, { visible: !o.visible })} hitSlop={8}>
                                                    {o.visible ? (
                                                        <Eye size={14} color={c.textDim} strokeWidth={1.9} />
                                                    ) : (
                                                        <EyeOff size={14} color={c.textFaint} strokeWidth={1.9} />
                                                    )}
                                                </Pressable>
                                                <Pressable onPress={() => patchObject(o.id, { locked: !o.locked })} hitSlop={8}>
                                                    {o.locked ? (
                                                        <Lock size={13} color={c.accent} strokeWidth={1.9} />
                                                    ) : (
                                                        <Unlock size={13} color={c.textFaint} strokeWidth={1.9} />
                                                    )}
                                                </Pressable>
                                            </Pressable>
                                        ))}
                                    </View>
                                );
                            })}
                        </ScrollView>
                    </View>
                ) : null}

                {rightOpen ? (
                    <View style={[styles.rightPanel, { width: Math.min(300, Math.round(viewSize.w * 0.82)) }]}>
                        {selected ? (
                            <CharacterPanel
                                obj={selected}
                                tab={tab}
                                onTab={setTab}
                                onPatch={(patch) => patchObject(selected.id, patch)}
                                onClose={() => setRightOpen(false)}
                                onDelete={removeSelected}
                                snapStep={scene.snapToGrid ? 0.5 : 0.05}
                                captures={captures.filter((x) => x.cameraId === selected.id).map((x) => ({ uri: x.uri }))}
                                onCapture={() => void captureCamera()}
                                objects={objects}
                                onSwitch={(id) => {
                                    selectObject(id);
                                    setActiveCam(id);
                                }}
                            />
                        ) : (
                            <ScenePanel
                                scene={scene}
                                panoramas={panoramas}
                                onChange={(patch) => {
                                    setScene((s) => ({ ...s, ...patch }));
                                    repaint();
                                }}
                                onClose={() => setRightOpen(false)}
                            />
                        )}
                    </View>
                ) : null}
                {ratioOpen ? (
                    <View style={styles.ratioWrap}>
                        <Text style={styles.ratioTitle}>比例</Text>
                        <View style={styles.ratioGrid}>
                            {["自动", "1:1", "2:1", "3:4", "4:3", "16:9", "21:9", "9:16"].map((r) => (
                                <Pressable
                                    key={r}
                                    onPress={() => {
                                        setAspect(r);
                                        stateRef.current = { ...stateRef.current, aspect: r };
                                        setRatioOpen(false);
                                        repaint();
                                    }}
                                    style={[styles.ratioCell, aspect === r ? { borderColor: c.accent, backgroundColor: c.accentSoft } : null]}
                                >
                                    <View style={[styles.ratioBox, aspect === r ? { backgroundColor: c.accent } : null]} />
                                    <Text style={[styles.ratioText, aspect === r ? { color: c.accent } : null]}>{r}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                ) : null}

                {addMenu === "actor" ? (
                    <View style={styles.addMenuWrap}>
                        <View style={styles.addMenu}>
                            {[
                                ["mannequin", "男性素体"],
                                ["female", "女性素体"],
                                ["broad", "宽厚素体"],
                                ["muscular", "健壮素体"],
                                ["slim", "纤细素体"],
                                ["teen", "少年素体"],
                                ["child", "儿童素体"],
                                ["chibi", "二头身"],
                            ].map(([key, label]) => (
                                <Pressable key={key} style={styles.addMenuItem} onPress={() => addActorOfType(key)}>
                                    <Text style={styles.addMenuText}>{label}</Text>
                                </Pressable>
                            ))}
                            <Pressable style={styles.addMenuItem} onPress={addCrowdGroup}>
                                <Text style={styles.addMenuText}>群众（3×3）</Text>
                            </Pressable>
                            <Pressable style={styles.addMenuItem} onPress={() => setGeomOpen((v) => !v)}>
                                <Text style={styles.addMenuText}>几何模型</Text>
                                <Text style={styles.addMenuChev}>›</Text>
                            </Pressable>
                        </View>
                        {geomOpen ? (
                            <View style={styles.addMenu}>
                                {[
                                    ["cube", "立方体"],
                                    ["sphere", "球体"],
                                    ["cylinder", "圆柱体"],
                                    ["torus", "环状体"],
                                    ["cone", "圆锥"],
                                    ["pyramid", "棱锥"],
                                ].map(([key, label]) => (
                                    <Pressable key={key} style={styles.addMenuItem} onPress={() => addPrimitive(key)}>
                                        <Text style={styles.addMenuText}>{label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        ) : null}
                    </View>
                ) : null}

                {addMenu === "library" ? (
                    <View style={styles.addMenuWrap}>
                        <View style={styles.addMenu}>
                            {libraryItems.length === 0 ? (
                                <Text style={styles.groupEmpty}>还没有导入模型，先点「导入本地模型」</Text>
                            ) : (
                                libraryItems.map((item) => (
                                    <Pressable key={item.uri} style={styles.addMenuItem} onPress={item.onPress}>
                                        <Text style={styles.addMenuText} numberOfLines={1}>
                                            {item.name}
                                        </Text>
                                    </Pressable>
                                ))
                            )}
                        </View>
                    </View>
                ) : null}

                <View style={[styles.pill, timelineOpen ? { bottom: 196 } : null]}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>
                        {/* eslint-disable-next-line react-hooks/refs -- 底栏按钮的 onPress 都是按下才执行的闭包，编译器无法静态判定其不触碰重绘引用 */}
                        {pill.map((t) => {
                            const Icon = t.icon;
                            const tint = t.disabled ? c.textFaint : t.active ? c.accent : c.text;
                            return (
                                <Pressable
                                    key={t.key}
                                    disabled={t.disabled}
                                    onPress={() => {
                                        h.tap();
                                        t.on();
                                    }}
                                    style={[styles.pillBtn, t.active ? styles.pillBtnOn : null, t.disabled ? { opacity: 0.4 } : null]}
                                    hitSlop={4}
                                >
                                    <Icon size={17} color={tint} strokeWidth={1.9} />
                                    <Text style={[styles.pillLabel, t.active ? { color: c.accent } : null]} numberOfLines={1}>
                                        {t.label}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                </View>
            </View>
        </View>
    );
}
const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    topTitle: { color: c.text, fontSize: font.lg, fontWeight: "700" },
    segItemOn: { backgroundColor: c.accent },
    segTextOn: { color: c.accentText },
    roundIcon: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
    axis: { position: "absolute", right: 52, top: 14, width: 64, height: 34 },
    axisDot: { position: "absolute", width: 7, height: 7, borderRadius: 4 },
    axisLine: { position: "absolute", height: 1, backgroundColor: c.border },
    leftPanel: {
        position: "absolute",
        left: 0,
        top: 0,
        bottom: 0,
        backgroundColor: c.surface,
        borderRightWidth: 1,
        borderRightColor: c.border,
        zIndex: 20,
        elevation: 20,
    },
    searchBox: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        margin: gap.md,
        paddingHorizontal: 10,
        height: 36,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    searchInput: { flex: 1, color: c.text, fontSize: font.sm, padding: 0 },
    groupLabel: { color: c.textDim, fontSize: font.xs, fontWeight: "600", paddingHorizontal: gap.md, paddingTop: gap.sm, paddingBottom: 4 },
    groupEmpty: { color: c.textFaint, fontSize: font.xs, paddingHorizontal: gap.md, paddingBottom: 6 },
    treeRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginHorizontal: 8,
        paddingHorizontal: 8,
        paddingVertical: 10,
        borderRadius: radius.sm,
    },
    treeRowOn: { backgroundColor: c.surfaceAlt },
    treeName: { flex: 1, color: c.text, fontSize: font.sm },
    rightPanel: {
        position: "absolute",
        right: 0,
        top: 0,
        bottom: 0,
        backgroundColor: c.surface,
        borderLeftWidth: 1,
        borderLeftColor: c.border,
        zIndex: 20,
        elevation: 20,
    },
    timelinePanel: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: c.border,
        paddingBottom: 6,
        zIndex: 10,
    },
    leftGrip: {
        position: "absolute",
        right: -6,
        top: 0,
        bottom: 0,
        width: 16,
        alignItems: "center",
        justifyContent: "center",
        zIndex: 30,
    },
    leftGripBar: { width: 3, height: 56, borderRadius: 2, backgroundColor: c.border },
    pillRow: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 6 },
    pillLabel: { color: c.textDim, fontSize: 9, marginTop: 1 },
    modePill: {
        position: "absolute",
        alignSelf: "center",
        top: 10,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: radius.pill,
        backgroundColor: "rgba(0,0,0,0.55)",
        zIndex: 25,
    },
    modePillText: { color: "#fff", fontSize: 11 },
    ratioWrap: {
        position: "absolute",
        alignSelf: "center",
        bottom: 78,
        width: 268,
        backgroundColor: c.surface,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        padding: 10,
        gap: 8,
        zIndex: 40,
        elevation: 12,
    },
    ratioTitle: { color: c.textDim, fontSize: font.xs },
    ratioGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    ratioCell: { width: 58, alignItems: "center", gap: 4, paddingVertical: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border },
    ratioBox: { width: 26, height: 18, borderRadius: 4, borderWidth: 1, borderColor: c.border },
    ratioText: { color: c.textDim, fontSize: 10 },
    addMenuWrap: { position: "absolute", left: 12, bottom: 78, flexDirection: "row", alignItems: "flex-end", gap: 8, zIndex: 40 },
    addMenu: {
        minWidth: 132,
        backgroundColor: c.surface,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        paddingVertical: 4,
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 8 },
        elevation: 12,
    },
    addMenuItem: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 9 },
    addMenuText: { color: c.text, fontSize: font.sm },
    addMenuChev: { color: c.textFaint, fontSize: font.md },
    pill: {
        position: "absolute",
        alignSelf: "center",
        bottom: 16,
        zIndex: 30,
        maxWidth: "94%",
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingHorizontal: 8,
        height: 52,
        borderRadius: radius.lg,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 8 },
        elevation: 8,
    },
    pillBtn: { width: 58, height: 44, alignItems: "center", justifyContent: "center", gap: 1, borderRadius: radius.sm },
    pillBtnOn: { backgroundColor: c.accentSoft },
    timelineStrip: {
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 3,
        backgroundColor: c.surfaceAlt,
    },
    timelineFill: { height: 3, backgroundColor: c.accent },
    top: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        paddingHorizontal: gap.sm,
        paddingVertical: 7,
        backgroundColor: c.surface,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
    },
    back: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
    title: { color: c.text, fontSize: font.md, fontWeight: "700" },
    seg: { flex: 1, flexDirection: "row", backgroundColor: c.surfaceAlt, borderRadius: radius.sm, padding: 2, gap: 2 },
    segItem: { flex: 1, paddingVertical: 5, borderRadius: radius.sm - 2, alignItems: "center" },
    segText: { color: c.textDim, fontSize: 11, fontWeight: "600" },
    stage: { flex: 1, backgroundColor: c.canvasBg, overflow: "hidden" },
    label: {
        position: "absolute",
        maxWidth: 68,
        paddingHorizontal: 5,
        paddingVertical: 2,
        borderRadius: 4,
        borderWidth: 1,
        backgroundColor: "rgba(0,0,0,0.55)",
    },
    labelText: { color: "#fff", fontSize: 10 },
    hud: {
        position: "absolute",
        left: gap.sm,
        top: gap.sm,
        backgroundColor: "rgba(0,0,0,0.45)",
        borderRadius: radius.sm,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    hudWarn: {
        position: "absolute",
        left: gap.sm,
        bottom: gap.sm,
        maxWidth: 220,
        backgroundColor: "rgba(180,40,40,0.75)",
        borderRadius: radius.sm,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    hudText: { color: "#fff", fontSize: 10 },
    hintPill: {
        position: "absolute",
        alignSelf: "center",
        top: 8,
        backgroundColor: "rgba(0,0,0,0.5)",
        borderRadius: radius.pill,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    hintText: { color: "#fff", fontSize: 10 },
    rightWrap: { position: "absolute", top: 0, bottom: 0, right: 0 },
    leftWrap: { position: "absolute", top: 0, bottom: 0, left: 0 },
    toolbar: {
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: c.border,
        maxHeight: 62,
    },
    toolbarContent: { paddingHorizontal: gap.xs, paddingVertical: 5, gap: 2, alignItems: "center" },
    tool: {
        minWidth: 52,
        paddingHorizontal: 6,
        paddingVertical: 4,
        borderRadius: radius.sm,
        alignItems: "center",
        gap: 2,
    },
    toolIcon: { height: 20, alignItems: "center", justifyContent: "center" },
    toolLabel: { color: c.text, fontSize: 9 },
    footer: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.sm,
        paddingHorizontal: gap.md,
        paddingVertical: 6,
        backgroundColor: c.surface,
        borderTopWidth: 1,
        borderTopColor: c.borderSoft,
    },
    footerItem: { flexDirection: "row", alignItems: "center", gap: 4 },
    footerText: { color: c.textDim, fontSize: font.xs },
    footerHint: { flex: 1, color: c.textFaint, fontSize: font.xs, textAlign: "right" },
}));
