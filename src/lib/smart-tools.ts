export type SmartImagePreset = {
    id: string;
    /** 即梦客户端 image_presets 的官方 id；用于对应官方预设工作流 */
    officialId?: string;
    title: string;
    desc?: string;
    prompt: string;
    ratio?: string;
    resolution?: "1k" | "2k" | "4k";
};

/** 即梦风格工具：固定提示词 + 比例；走 jimeng-api 或现有图片编辑通道 */
export const SMART_ACTION_PROMPTS = {
    panorama:
        "基于参考图扩展为 360° 全景效果：保持主体、场景结构、材质、光线和色彩一致，画面横向连续，左右边缘自然衔接，适合全景浏览。",
    expand:
        "在保持原有主体和构图中心的前提下向四周扩展画面：自然补全画面边缘的环境、背景与透视，光线和色调和原图一致，不要改变主体。",
    cutout:
        "将主体从原图中完整抠出，边缘干净自然，保留毛发、布料和产品细节；背景改为纯白或透明电商主图背景，主体颜色、比例、质感保持一致。",
    layer:
        "把参考图分离成前景主体与背景两个图层并排展示：左侧前景主体（透明底或纯色底的干净抠图），右侧原始背景环境（移除主体后补全）；两侧保持原图的内容、色彩、光线一致。",
} as const;

export const SMART_PRESETS: SmartImagePreset[] = [
    {
        id: "scene-top",
        officialId: "scene_multi_view",
        title: "场景俯视图",
        desc: "鸟瞰视角，看清空间布局",
        resolution: "2k",
        prompt:
            "基于参考图重建同一场景的俯视图：接近 90 度的鸟瞰视角，保持建筑布局、家具、材质、光线和配色一致，只改变观察机位；输出干净的俯视构图，完整展示空间关系。",
    },
    {
        id: "storyboard",
        officialId: "multi_camera_grid",
        title: "连续分镜图",
        desc: "四格连续画面",
        resolution: "2k",
        prompt:
            "基于参考图生成四格连续分镜图：从左到右、从上到下展示同一场景或人物的连续动作过程；角色外观、服装、场景和光线保持一致，每格用留白分隔，无文字水印。",
    },
    {
        id: "multi-angle-nine",
        officialId: "multi_camera_nine_grid",
        title: "多机位九宫格",
        desc: "三乘三机位总览",
        ratio: "16:9",
        resolution: "2k",
        prompt:
            "基于参考图生成同一主体的多机位九宫格：3×3 九宫格，分别展示正面、左侧45度、右侧45度、背面、俯视、仰视、近景、中景、远景；主体、服装、颜色、材质、光线和风格一致，格子均匀分隔，无文字。",
    },
    {
        id: "person-three-view",
        officialId: "character_three_view",
        title: "人物三视图",
        desc: "正面、侧前、背面",
        ratio: "16:9",
        resolution: "2k",
        prompt:
            "同一人物的三视图：正面、左侧45度、背面全身站姿并排布局；面部、发型、服装、配饰、体型保持一致，纯浅灰背景，无文字水印。",
    },
    {
        id: "face-three-view",
        officialId: "face_three_view",
        title: "面部三视图",
        desc: "同一张脸的多角度",
        ratio: "16:9",
        resolution: "2k",
        prompt:
            "同一张脸的三视图：正面、左侧45度、右侧45度近景并排；保持五官、发型、肤色、表情和光线一致，纯浅灰背景，无文字。",
    },
    {
        id: "product-three-view",
        officialId: "product_three_view",
        title: "产品三视图",
        desc: "正面、侧面、背面",
        ratio: "16:9",
        resolution: "2k",
        prompt:
            "同一产品的三视图：正面、侧面、背面并排展示；产品结构、材质、颜色、标识和比例保持一致，干净棚拍白底，无文字水印。",
    },
];

export const SMART_MARKETING: SmartImagePreset[] = [
    {
        id: "ecommerce-main",
        title: "电商主图",
        desc: "白底/场景化商品主图",
        ratio: "1:1",
        resolution: "2k",
        prompt:
            "基于参考商品生成电商主图：完整保留产品外形、材质、颜色和标识，干净的电商构图，柔和棚拍光，适合商品详情页首图，无文字水印。",
    },
    {
        id: "promo-poster",
        title: "促销海报",
        desc: "竖版营销海报",
        ratio: "9:16",
        resolution: "2k",
        prompt:
            "基于参考商品生成竖版促销海报：突出产品主体，加入有层次的背景光影和留白文案区，现代商业广告质感；保持产品外观和颜色一致，不添加错误文字。",
    },
    {
        id: "social-cover",
        title: "社媒封面",
        desc: "横版内容封面",
        ratio: "16:9",
        resolution: "2k",
        prompt:
            "基于参考图生成横版社交媒体封面：主体居中偏一侧，留出标题文字空间，画面干净、色彩协调、有视觉焦点；保持参考主体的外观和风格一致。",
    },
    {
        id: "campaign",
        title: "活动宣传图",
        desc: "品牌活动主视觉",
        ratio: "16:9",
        resolution: "2k",
        prompt:
            "基于参考图生成品牌活动主视觉：保留主体和品牌调性，加入有层次的光影、材质与空间感，版式留白充足，适合活动宣传，不添加文字。",
    },
];
