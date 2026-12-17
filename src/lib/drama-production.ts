import type { ChatMessage } from "./api-extra";
import type { DramaStyle } from "./drama";

export type DramaAsset = {
    name: string;
    description: string;
    visualPrompt: string;
};

export type DramaAssets = {
    title: string;
    characters: DramaAsset[];
    scenes: DramaAsset[];
    props: DramaAsset[];
};

export type DramaShot = {
    index: number;
    title: string;
    durationSeconds: number;
    summary: string;
    videoPrompt: string;
    references: string[];
};

export type DramaStoryboard = {
    title: string;
    shots: DramaShot[];
};

export type DramaNodeSink = {
    addText?: (title: string, content: string) => Promise<void>;
    addImage?: (title: string, uri: string, prompt: string, assetKey?: string) => Promise<void>;
    addVideo?: (title: string, uri: string, prompt: string) => Promise<void>;
};

export function parseDramaJson<T>(text: string): T | null {
    const clean = text.replace(/```(?:json)?/gi, "").trim();
    const start = clean.indexOf("{");
    const end = clean.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
        return JSON.parse(clean.slice(start, end + 1)) as T;
    } catch {
        return null;
    }
}

function cleanText(value: unknown, max = 600) {
    return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function normalizeAssets(items: unknown, max: number): DramaAsset[] {
    if (!Array.isArray(items)) return [];
    return items
        .slice(0, max)
        .map((raw) => {
            const it = (raw ?? {}) as Record<string, unknown>;
            const name = cleanText(it.name, 60);
            const description = cleanText(it.description, 240);
            const visualPrompt = cleanText(it.visualPrompt, 420);
            if (!name && !visualPrompt) return null;
            return { name: name || "未命名", description, visualPrompt: visualPrompt || description };
        })
        .filter((x): x is DramaAsset => Boolean(x));
}

export function normalizeDramaAssets(raw: unknown): DramaAssets {
    const data = (raw ?? {}) as Record<string, unknown>;
    return {
        title: cleanText(data.title, 80),
        characters: normalizeAssets(data.characters, 6),
        scenes: normalizeAssets(data.scenes, 8),
        props: normalizeAssets(data.props, 6),
    };
}

export function normalizeStoryboard(raw: unknown, clipSeconds?: number): DramaStoryboard {
    const data = (raw ?? {}) as Record<string, unknown>;
    const shots = Array.isArray(data.shots) ? data.shots.slice(0, 10) : [];
    const fixed = clipSeconds === 5 || clipSeconds === 10 || clipSeconds === 15 ? clipSeconds : undefined;
    const normalized: DramaShot[] = shots
        .map((rawShot, i) => {
            const shot = (rawShot ?? {}) as Record<string, unknown>;
            const duration = Number(shot.durationSeconds);
            const refs = Array.isArray(shot.references)
                ? shot.references.map((x) => cleanText(x, 40)).filter(Boolean)
                : [];
            return {
                index: i + 1,
                title: cleanText(shot.title, 80) || `镜头 ${i + 1}`,
                durationSeconds: fixed ?? (duration === 10 || duration === 15 ? duration : 5),
                summary: cleanText(shot.summary, 400),
                videoPrompt: cleanText(shot.videoPrompt, 1200),
                references: refs,
            };
        })
        .filter((shot) => Boolean(shot.videoPrompt || shot.summary));
    return {
        title: cleanText(data.title, 80) || "故事板",
        shots: normalized,
    };
}

export function buildAssetExtractionMessages(style: DramaStyle, transcript: string): ChatMessage[] {
    return [
        {
            role: "system",
            content: `你是短剧资产拆解器。读取对话记录里已经出现的角色、场景和道具，为后续角色图、场景图准备可执行的视觉描述。
只输出一个 JSON 对象，字段如下：
{
  "title": "剧名",
  "characters": [{"name": "角色名", "description": "身份与性格", "visualPrompt": "外形描述"}],
  "scenes": [{"name": "场景名", "description": "用途与氛围", "visualPrompt": "环境描述"}],
  "props": [{"name": "道具名", "description": "用途", "visualPrompt": "外观描述"}]
}
约束：
- 最多 6 个角色、8 个场景、6 个道具，优先主要角色、主要场景和关键道具。
- 对话里缺少剧本设定或正文时，对应数组留空。
- visualPrompt 用中文写外形、服装、场景、光线和关键陈设的直接描绘，供生图模型使用。
- 角色 visualPrompt 写明年龄、性别、发型、服装、体态和识别特征；场景 visualPrompt 写明地点、时代、时间、天气、光线和关键陈设。
- 输出 JSON 对象本身，去掉 Markdown 代码围栏。`,
        },
        {
            role: "user",
            content: `画面风格：${style.label}（${style.category}）
${style.instruction}

对话记录：
${transcript}`,
        },
    ];
}

export function buildStoryboardMessages(
    style: DramaStyle,
    transcript: string,
    assets: DramaAssets | null,
    episodeIndex = 1,
    clipSeconds = 5,
): ChatMessage[] {
    const assetSummary = assets
        ? `已拆解资产：
角色：${assets.characters.map((x) => x.name).join("、") || "（空）"}
场景：${assets.scenes.map((x) => x.name).join("、") || "（空）"}
道具：${assets.props.map((x) => x.name).join("、") || "（空）"}`
        : "资产尚未拆解。";
    return [
        {
            role: "system",
            content: `你是短剧分镜设计器。把第 ${episodeIndex} 集正文拆成分镜，并为每个镜头写视频生成提示词。
对话记录里缺少第 ${episodeIndex} 集正文时，依据对话里的故事设定、分集大纲和人物关系补写这一集的主要情节，再设计分镜。
只输出一个 JSON 对象，字段如下：
{
  "title": "第 ${episodeIndex} 集故事板",
  "shots": [{
    "index": 1,
    "title": "镜头标题",
    "durationSeconds": ${clipSeconds},
    "summary": "画面和动作摘要",
    "videoPrompt": "主体、场景、动作、构图、镜头运动、光线与声音的完整描述",
    "references": ["角色名或场景名"]
  }]
}
约束：
- 最多 10 个镜头，覆盖第 ${episodeIndex} 集的主要情节。
- durationSeconds 固定为 ${clipSeconds}。
- references 填角色和场景名，便于后续引用已生成的形象图。
- 只输出 JSON 对象本身，去掉 Markdown 代码围栏。`,
        },
        {
            role: "user",
            content: `画面风格：${style.label}（${style.category}）
${style.instruction}
${assetSummary}

当前设计：第 ${episodeIndex} 集；单段时长 ${clipSeconds} 秒。

对话记录：
${transcript}`,
        },
    ];
}
