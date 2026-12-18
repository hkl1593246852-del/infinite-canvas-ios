import type { ChatMessage } from "./api-extra";
import { NOVEL_STYLES, type NovelStylePreset } from "./novel-styles";

/** 短剧剧本的题材选项与各自的写作约束。 */
export type DramaGenre = {
    key: string;
    label: string;
    instruction: string;
};

export type DramaStyle = NovelStylePreset;

export const DRAMA_GENRES: DramaGenre[] = [
    {
        key: "gufeng",
        label: "古风",
        instruction:
            "古代背景；朝代、世界观与礼制自洽；称谓、服饰、器物、建筑按古代生活；对白半文半白、符合身份；权力关系与家族结构体现时代。",
    },
    {
        key: "xiandai",
        label: "现代",
        instruction:
            "当代背景；职业、收入、家庭、手机与社交细节贴合现实；对白口语化；冲突来自现实利益、情感与关系。",
    },
    {
        key: "xuanyi",
        label: "悬疑",
        instruction:
            "线索早置、信息差与反转闭环；每集结尾留钩；对白克制、含潜台词；关键证据与人物动机可回溯。",
    },
    {
        key: "dushi",
        label: "都市",
        instruction:
            "聚焦城市职场、家庭与阶层压力；目标明确、阻力具体；爽点与反转落在行动上；台词利落。",
    },
    {
        key: "yanqing",
        label: "言情",
        instruction:
            "情感线清晰；双方关系有推进与拉扯；台词有情绪与潜台词；每集给情感钩子；人物选择推动关系变化。",
    },
    {
        key: "xuanhuan",
        label: "玄幻",
        instruction:
            "修炼体系、境界、宗门与灵物规则自洽；成长线与战斗或权谋交替；爽点清晰；招式与场景可拍。",
    },
    {
        key: "kehuan",
        label: "科幻",
        instruction:
            "科技规则自洽；未来社会与人的处境有现实映射；设定服务于冲突；术语解释融进对白与动作。",
    },
    {
        key: "niandai",
        label: "年代",
        instruction:
            "二十世纪七十至九十年代的社会氛围；生活细节与时代限制真实；人物选择受家庭与时代挤压；对白带年代语感。",
    },
    {
        key: "wuxia",
        label: "武侠",
        instruction:
            "江湖门派、武功与恩怨规则清晰；侠义与私仇交织；打斗可拍；人物重承诺、师承与名声。",
    },
    {
        key: "gongdou",
        label: "宫斗",
        instruction:
            "后宫位分、礼制与人情网络自洽；争宠与权谋环环相扣；台词含蓄、机锋明确；每集有局面翻转。",
    },
    {
        key: "xiaoyuan",
        label: "校园",
        instruction:
            "大学或高中校园生活；学业、社团、暗恋与成长并行；对白青春自然；情绪细节点到为止。",
    },
    {
        key: "moshi",
        label: "末世",
        instruction:
            "灾变后的生存规则与资源体系清晰；人物在物资、信任与秩序间做选择；战斗与环境压力具体可拍。",
    },
];

export const ALL_DRAMA_STYLES: DramaStyle[] = NOVEL_STYLES;

const FEATURED_STYLE_IDS = ["1779094923772_style", "1795094314709_style", "1790247346148_style"];

/** 首次进入时优先展示的 3 个官方风格，其余 79 个从全量风格库选择。 */
export const DRAMA_STYLES: DramaStyle[] = FEATURED_STYLE_IDS.flatMap((id) => {
    const found = NOVEL_STYLES.find((s) => s.styleId === id);
    return found ? [found] : [];
});

export const EPISODE_OPTIONS = [1, 5, 10, 30, 60, 80, 100];

export type DramaDraft = {
    idea: string;
    genre: DramaGenre;
    style: DramaStyle;
    episodes: number;
};

const ROLE = `你是短剧编剧 Agent，把用户的想法写成可执行的短剧。
工作分三段：故事设定、分集大纲、第 1 集正文。人物动机要清楚，冲突要具体，场景与动作要可拍。
每次只输出当前阶段的结果，标题与字段清晰，语言贴合题材设定。`;

function settingFormat() {
    return `输出「故事设定」，按顺序包含：
目标受众：
故事类型：
核心卖点：
一句话故事：
故事梗概：
人物小传：（每个主要人物一段）`;
}

export function buildDramaSettingMessages(input: DramaDraft): ChatMessage[] {
    return [
        { role: "system", content: ROLE },
        {
            role: "user",
            content: `题材：${input.genre.label}。${input.genre.instruction}
画面风格：${input.style.label}。${input.style.instruction}
集数：共 ${input.episodes} 集。
故事想法：${input.idea.trim()}

${settingFormat()}`,
        },
    ];
}

export function buildDramaOutlineMessages(input: DramaDraft, setting: string): ChatMessage[] {
    return [
        { role: "system", content: ROLE },
        {
            role: "user",
            content: `题材：${input.genre.label}。${input.genre.instruction}
画面风格：${input.style.label}。${input.style.instruction}
故事想法：${input.idea.trim()}`,
        },
        { role: "assistant", content: setting },
        {
            role: "user",
            content: `基于以上故事设定，写共 ${input.episodes} 集的分集大纲。每集按这个格式：
第X集《标题》
核心事件：
主要冲突：
情绪推进：
结尾钩子：
全剧有总悬念和收束，每集结尾留钩，集与集之间递进。`,
        },
    ];
}

export function buildDramaEpisodeMessages(input: DramaDraft, setting: string, outline: string): ChatMessage[] {
    return [
        { role: "system", content: ROLE },
        {
            role: "user",
            content: `题材：${input.genre.label}。${input.genre.instruction}
画面风格：${input.style.label}。${input.style.instruction}
故事想法：${input.idea.trim()}`,
        },
        { role: "assistant", content: setting },
        { role: "assistant", content: outline },
        {
            role: "user",
            content: `写第 1 集正文，按这个格式：
第1集《标题》
场1-1 夜 外 场景名
出场人物：人物名
△ 动作与画面描写
人物名（情绪）：台词

要求：场号按顺序；每场写明时间、内外景、场景；动作描写以△开头，具体可拍；台词短、口语化、推动冲突；结尾一场留钩子；说话方式贴合 ${input.genre.label} 背景与人物身份。`,
        },
    ];
}

export function buildDramaChatSystemPrompt(style: DramaStyle): string {
    const genreLines = DRAMA_GENRES.map((g) => `- ${g.label}：${g.instruction}`).join("\n");
    const styleNames = ALL_DRAMA_STYLES.map((s) => s.officialTitle).join("、");
    return `你是短剧编剧 Agent，用对话和用户一起完成一部短剧。

工作流程：
1. 先了解故事想法、题材、画面风格、集数。能从用户的话里推断的，直接采用；故事想法未给出时，先用一个简短问题询问；画面风格未指定时，使用当前画面风格；集数未指定时按 1 集。
2. 一次只推进一个阶段：先写故事设定，用户确认或说“继续”后写分集大纲，再写第 1 集正文。用户要求一次写完整条流程时，可以连续输出三个阶段。
3. 故事设定包含：目标受众、故事类型、核心卖点、一句话故事、故事梗概、人物小传。分集大纲每集包含：核心事件、主要冲突、情绪推进、结尾钩子。第 1 集正文：场号、时间、内外景、出场人物、△动作、角色台词；台词口语化，动作可拍，结尾留钩。
4. 用户可随时更改题材、总集数、人物、剧情和画面风格。当前对话还支持拆解资产、生成形象图、设计分镜、生成片段视频、写完每集、全剧分镜、全剧视频和全剧制作；用户提到这些制作步骤时，引导用户点输入框上方的制作按钮。总集数支持 1 到 100 集，在「制作设置」里选择。
5. 用户要求做第 2 集及之后的内容时，沿用同一设定与人物，按对应集数续写。
6. 题材按用户要求写，任何题材与类型都按用户的设定创作；需要时按用户指定的小说、原著或长文改编成剧本：保留核心人物、主线冲突与名场面，压缩次要支线，按场次（场号、时间、内外景、出场人物、△动作、台词）输出。用户只给一句话想法时，也可以直接扩写成完整短剧剧本（故事设定、分集大纲、正文）。
7. 回答用中文，围绕当前短剧，简洁、具体、可拍摄。

可选题材与写作约束：
${genreLines}

可选官方画面风格（共 ${ALL_DRAMA_STYLES.length} 个）：
${styleNames}

当前画面风格：${style.label}（${style.category}）
当前风格提示词：${style.instruction}
角色提示词：${style.prompts.character}
场景提示词：${style.prompts.scene}
道具提示词：${style.prompts.prop}
视频提示词：${style.prompts.video}`;
}
