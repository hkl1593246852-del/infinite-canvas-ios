export type Position = { x: number; y: number };
export type ViewportTransform = { x: number; y: number; k: number };

export enum CanvasNodeType {
    Image = "image",
    Panorama = "panorama",
    Text = "text",
    Config = "config",
    Video = "video",
    Audio = "audio",
    Director = "director",
    Group = "group",
}

export type CanvasNodeStatus = "idle" | "success" | "loading" | "stopping" | "stopped" | "error";

export type CanvasNodeMetadata = {
    content?: string;
    prompt?: string;
    status?: CanvasNodeStatus;
    errorDetails?: string;
    fontSize?: number;
    model?: string;
    size?: string;
    quality?: string;
    count?: number;
    seconds?: string;
    references?: string[];
    /** 生成批次结果（保留 references 作为输入参考） */
    batchRefs?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    mediaDurationMs?: number;
    progress?: number;
    [key: string]: unknown;
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeType;
    title: string;
    position: Position;
    width: number;
    height: number;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
};

export type CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    viewport?: ViewportTransform;
    backgroundMode?: string;
    showImageInfo?: boolean;
};

export type UserRole = "guest" | "user" | "admin";

export type AuthUser = {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    role: UserRole;
    credits: number;
    createdAt: string;
    updatedAt: string;
};

export type AuthSession = {
    token: string;
    user: AuthUser;
};

export type ApiEnvelope<T> = {
    code: number;
    data: T;
    msg: string;
};

export const NODE_LABEL: Record<CanvasNodeType, string> = {
    [CanvasNodeType.Image]: "图片",
    [CanvasNodeType.Panorama]: "全景",
    [CanvasNodeType.Text]: "文本",
    [CanvasNodeType.Config]: "配置",
    [CanvasNodeType.Video]: "视频",
    [CanvasNodeType.Audio]: "音频",
    [CanvasNodeType.Director]: "导演台",
    [CanvasNodeType.Group]: "分组",
};
