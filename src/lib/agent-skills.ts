import type { AgentSkill } from "./api-extra";

/** 即梦官方 Canvas Agent 技能的中文触发词；用户话里命中任意一个就自动加载该技能 */
const AUTO_SKILL_TRIGGERS: Record<string, string[]> = {
    视频反解: ["视频反解", "反解", "拉片", "拆解", "复刻", "镜头语言"],
    创作分镜: ["分镜", "运镜", "镜头脚本", "storyboard", "分镜头"],
    一站式营销视频创作: ["营销视频", "广告", "brief", "tvc", "带货", "宣传片", "推广"],
    故事短片: ["故事短片", "短片", "微电影", "剧情片", "故事"],
    短剧自由创作: ["短剧", "剧本", "写故事", "小说", "改编", "分集", "大纲", "台词", "编剧", "剧集"],
    电商套图: ["电商", "套图", "主图", "商品图", "详情页", "卖点图"],
    海报设计: ["海报", "poster", "节日海报", "活动图"],
    品牌设计: ["logo", "品牌", "vi", "标志", "商标"],
    科普视频制作: ["科普", "知识视频", "原理", "讲解", "为什么", "解释"],
};

function normalizeSkillName(name: string) {
    return name.replace(/\s+/g, "").toLowerCase();
}

/** 像即梦的 load_skill 一样按用户输入自动挑技能（用户手动选了技能时以手选为准，调用方自行判断） */
export function matchSkillsForInput(text: string, list: AgentSkill[], limit = 1): AgentSkill[] {
    const q = text.toLowerCase();
    if (!q.trim()) return [];
    const scored: { skill: AgentSkill; score: number }[] = [];
    for (const skill of list ?? []) {
        if (!skill || skill.enabled === false) continue;
        const name = normalizeSkillName(skill.name);
        let score = 0;
        if (name && q.includes(name)) score += 8;
        const triggers = AUTO_SKILL_TRIGGERS[skill.name] ?? [];
        for (const word of triggers) {
            if (word && q.includes(word.toLowerCase())) score += 3;
        }
        if (!triggers.length && name.length >= 4) {
            for (let i = 0; i + 4 <= name.length; i += 1) {
                if (q.includes(name.slice(i, i + 4))) score += 2;
            }
        }
        if (score > 0) scored.push({ skill, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((item) => item.skill);
}
