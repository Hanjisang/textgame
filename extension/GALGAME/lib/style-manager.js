export const DEFAULT_STYLE_ID = 'immersive-interactive';

export const DEFAULT_STYLE_PROFILE = Object.freeze({
    name: '沉浸互动',
    perspective: '第二人称沉浸式',
    paragraphLength: 'short',
    dialogueDensity: 'medium-high',
    actionDensity: 'high',
    sensoryDetail: 'medium-high',
    psychologicalExplanation: 'low',
    narratorCommentary: 'low',
    metaphorDensity: 'low',
    sceneContinuity: 'very-high',
    interactionFocus: 'very-high',
    pacingAdaptation: true,
    repetitionTolerance: 'low',
});

const ENUMS = Object.freeze({
    name: ['沉浸互动', '自定义'],
    perspective: ['第一人称沉浸式', '第二人称沉浸式', '第三人称限知', '第三人称全知', '混合视角'],
    paragraphLength: ['very-short', 'short', 'medium', 'long', 'mixed'],
    dialogueDensity: ['low', 'medium-low', 'medium', 'medium-high', 'high'],
    actionDensity: ['low', 'medium-low', 'medium', 'medium-high', 'high'],
    sensoryDetail: ['low', 'medium-low', 'medium', 'medium-high', 'high'],
    psychologicalExplanation: ['very-low', 'low', 'medium-low', 'medium', 'high'],
    narratorCommentary: ['very-low', 'low', 'medium-low', 'medium', 'high'],
    metaphorDensity: ['very-low', 'low', 'medium-low', 'medium', 'high'],
    sceneContinuity: ['medium', 'high', 'very-high'],
    interactionFocus: ['medium', 'high', 'very-high'],
    repetitionTolerance: ['very-low', 'low', 'medium', 'high'],
    sentenceRhythm: ['compact', 'varied', 'measured', 'flowing'],
    pacing: ['slow', 'adaptive', 'steady', 'fast'],
});

const EXPRESSION_PATTERNS = Object.freeze([
    '微微一愣', '轻轻点头', '呼吸一滞', '眼神复杂', '身体微微一颤',
    '空气仿佛凝固', '嘴角勾起一抹', '眼底闪过一丝', '移开视线',
    '沉默片刻', '沉默了一会', '没有立刻回答', '微微', '轻轻', '缓缓',
    '似乎', '仿佛', '目光', '呼吸',
]);

export function normalizeStyleProfile(value) {
    const source = value && typeof value === 'object' ? value : {};
    const result = { ...DEFAULT_STYLE_PROFILE };
    for (const [key, allowed] of Object.entries(ENUMS)) {
        if (allowed.includes(source[key])) result[key] = source[key];
    }
    if (typeof source.pacingAdaptation === 'boolean') result.pacingAdaptation = source.pacingAdaptation;
    if (allowedValue('sensoryDetail', source.detailDensity)) result.sensoryDetail = source.detailDensity;
    return result;
}

export function normalizeStyleSettings(value) {
    const source = value && typeof value === 'object' ? value : {};
    const preset = source.preset === 'custom' ? 'custom' : DEFAULT_STYLE_ID;
    const profile = normalizeStyleProfile(source.profile);
    profile.name = preset === 'custom' ? '自定义' : '沉浸互动';
    return {
        enabled: source.enabled !== false,
        preset,
        profile,
        referenceSource: String(source.referenceSource ?? '').slice(0, 12000),
    };
}

export function emptyRecentStyleMemory() {
    return { recentlyOverused: [] };
}

export function normalizeRecentStyleMemory(value) {
    const items = Array.isArray(value?.recentlyOverused) ? value.recentlyOverused : [];
    const allowed = new Set(EXPRESSION_PATTERNS);
    return {
        recentlyOverused: [...new Set(items
            .map(item => String(item ?? '').trim())
            .filter(item => allowed.has(item)))]
            .slice(0, 6),
    };
}

export function analyzeStyleTendencies(assistantMessages, limit = 6) {
    const texts = (Array.isArray(assistantMessages) ? assistantMessages : [])
        .filter(message => typeof message === 'string' || (!message?.is_user && !message?.is_system))
        .map(message => typeof message === 'string' ? message : message?.mes)
        .filter(text => typeof text === 'string' && text.trim())
        .slice(-Math.min(6, Math.max(4, Number(limit) || 6)));
    const counts = EXPRESSION_PATTERNS.map(phrase => ({
        phrase,
        count: texts.reduce((total, text) => total + countOccurrences(text, phrase), 0),
    }));
    return {
        recentlyOverused: counts
            .filter(item => item.count >= 2)
            .sort((left, right) => right.count - left.count || right.phrase.length - left.phrase.length)
            .slice(0, 6)
            .map(item => item.phrase),
    };
}

export function buildStylePrompt(profile, enabled = true) {
    if (!enabled) return '';
    const current = normalizeStyleProfile(profile);
    const parameters = [
        `视角=${current.perspective}`,
        `段落=${current.paragraphLength}`,
        `对白密度=${current.dialogueDensity}`,
        `动作密度=${current.actionDensity}`,
        `感官细节=${current.sensoryDetail}`,
        `心理解释=${current.psychologicalExplanation}`,
        `旁白评论=${current.narratorCommentary}`,
        `比喻密度=${current.metaphorDensity}`,
        `场景连续性=${current.sceneContinuity}`,
        `互动聚焦=${current.interactionFocus}`,
        `节奏自适应=${current.pacingAdaptation}`,
        `重复容忍=${current.repetitionTolerance}`,
    ];
    if (current.sentenceRhythm) parameters.push(`句式节奏=${current.sentenceRhythm}`);
    if (current.pacing) parameters.push(`行文节奏=${current.pacing}`);
    return [
        `名称：${current.name}`,
        `抽象参数：${parameters.join('；')}`,
        '写作前仅在内部确认当前地点、在场人物、姿态、位置、进行中的动作、上一句话和玩家刚才明确做的事；不要输出检查过程。',
        '第一句先写玩家当前动作造成的直接、可观察结果，再写环境或 NPC 的即时反应。不要复述或续写玩家动作，不替玩家补充言语、感受、判断与决定。',
        '保持场景和空间连续，从上一刻自然继续。只聚焦当前真正重要的一件事；没有因果触发时，不用无关突发事件制造推进感。',
        '以具体行动、自然对白、姿态、距离、声音和物体互动展示情绪，少用心理解释、旁白总结和装饰性比喻。',
        '使用 1–3 句的短段落，对白可独立成段。普通对话约 80–250 字，普通互动约 150–450 字；重要场景才自然增加细节，不为字数填充光线、天气、眼神或空气。',
        '“微微、轻轻、缓缓、似乎、仿佛、目光、呼吸”等只在具体必要时使用，不作为默认情绪填充。避免连续多轮复用相同动作、表情、比喻和句式。',
        '完成一个完整且有意义的叙事 beat，并让环境或 NPC 产生具体可回应的状态变化后再停下；不要把同一状态拆成多轮近义的小反应。此文风只约束表达方式，不得改变事实、既有剧情、Runtime、因果或玩家控制边界。',
    ].join('\n');
}

export function buildStyleMemoryPrompt(memory) {
    const current = normalizeRecentStyleMemory(memory);
    if (!current.recentlyOverused.length) return '最近 4–6 次输出未检测到需要提示的高频表达。';
    return `近期较多使用：${current.recentlyOverused.join('、')}。本轮若有自然替代方式，优先不用这些表达；不要永久禁止，也不要重写已生成正文。`;
}

function allowedValue(key, value) {
    return ENUMS[key]?.includes(value);
}

function countOccurrences(text, phrase) {
    let count = 0;
    let offset = 0;
    while ((offset = text.indexOf(phrase, offset)) >= 0) {
        count += 1;
        offset += phrase.length;
    }
    return count;
}
