/** 生成与网页端结构一致的空白画布项目，后端只校验 id / createdAt / updatedAt 三个字段。 */
export type NewCanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    nodes: unknown[];
    connections: unknown[];
    chatSessions: unknown[];
    activeChatId: string | null;
    agentConfig: null;
    autoTitlePending: boolean;
    backgroundMode: string;
    showImageInfo: boolean;
    viewport: { x: number; y: number; k: number };
    sidePanel: { open: boolean; width: number };
    agentPanel: { open: boolean; width: number };
};

function makeId(prefix: string) {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function createEmptyProject(title: string): NewCanvasProject {
    const now = new Date().toISOString();
    return {
        id: makeId("canvas"),
        title: title.trim() || "未命名画布",
        createdAt: now,
        updatedAt: now,
        nodes: [],
        connections: [],
        chatSessions: [],
        activeChatId: null,
        agentConfig: null,
        autoTitlePending: false,
        backgroundMode: "dots",
        showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 },
        sidePanel: { open: true, width: 280 },
        agentPanel: { open: false, width: 464 },
    };
}

export function nextCanvasTitle(existing: number): string {
    return existing > 0 ? `画布 ${existing + 1}` : "画布 1";
}
