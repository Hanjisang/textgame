import {
    buildStyleMemoryPrompt,
    buildStylePrompt,
    emptyRecentStyleMemory,
    normalizeRecentStyleMemory,
    normalizeStyleSettings,
} from './style-manager.js';

export const METADATA_KEY = 'galgameV2';
export const STATE_VERSION = 3;

export const PACING_LABELS = Object.freeze({
    1: '极慢',
    2: '慢热',
    3: '自然',
    4: '较快',
    5: '高密度',
});

export const SAMPLING_PRESETS = Object.freeze({
    stable: { label: '稳定', temperature: 0.75, topP: 0.88, topK: 40, minP: 0.05, repeatPenalty: 1.07 },
    balanced: { label: '平衡', temperature: 0.92, topP: 0.92, topK: 40, minP: 0.05, repeatPenalty: 1.06 },
    creative: { label: '创造', temperature: 1.03, topP: 0.95, topK: 40, minP: 0.05, repeatPenalty: 1.05 },
});

const SCENE_PHASES = new Set(['setup', 'development', 'turn', 'resolution', 'transition']);
const PROGRESS_KINDS = new Set(['result', 'information', 'npc_action', 'consequence', 'resolution', 'transition', 'none']);
const THREAD_STATUSES = new Set(['active', 'blocked', 'resolving']);

export function emptyBible() {
    return {
        facts: {
            world: { era: null, location: null, rules: [] },
            player: { identity: null },
            characters: [],
            relationships: [],
            explicitPlot: [],
            storyRules: [],
        },
        possibilities: { possibleDirections: [] },
    };
}

export function emptyRuntime() {
    return {
        time: null,
        location: null,
        presentCharacters: [],
        knownFacts: [],
        recentEvents: [],
        relationships: [],
        openThreads: [],
        resolvedThreads: [],
        scene: emptySceneState(),
        activeThreads: [],
        npcIntentions: [],
        constraintViolations: [],
        suggestions: [],
    };
}

export function createStoryState(input = {}) {
    return {
        version: STATE_VERSION,
        active: false,
        paused: false,
        status: 'idle',
        originalSetting: String(input.originalSetting ?? '').trim(),
        mode: ['free', 'outline', 'custom'].includes(input.mode) ? input.mode : 'free',
        pacing: clampPacing(input.pacing),
        samplingPreset: SAMPLING_PRESETS[input.samplingPreset] ? input.samplingPreset : 'balanced',
        assistSuggestions: Boolean(input.assistSuggestions),
        userStoryRules: normalizeStrings(input.userStoryRules),
        runtimeStoryRules: [],
        style: normalizeStyleSettings(input.style),
        recentStyleMemory: emptyRecentStyleMemory(),
        bible: emptyBible(),
        runtime: emptyRuntime(),
        summary: '',
        round: 0,
        lastRuntimeMessageId: -1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
}

export function normalizeState(value) {
    const base = createStoryState(value ?? {});
    if (!value || typeof value !== 'object') return base;
    return {
        ...base,
        ...value,
        version: STATE_VERSION,
        pacing: clampPacing(value.pacing),
        userStoryRules: normalizeStrings(value.userStoryRules),
        runtimeStoryRules: normalizeStrings(value.runtimeStoryRules),
        style: normalizeStyleSettings(value.style),
        recentStyleMemory: normalizeRecentStyleMemory(value.recentStyleMemory),
        bible: normalizeBible(value.bible),
        runtime: normalizeRuntime(value.runtime),
        summary: String(value.summary ?? ''),
    };
}

export function normalizeBible(value) {
    const facts = value?.facts && typeof value.facts === 'object' ? value.facts : {};
    const world = facts.world && typeof facts.world === 'object' ? facts.world : {};
    const player = facts.player && typeof facts.player === 'object' ? facts.player : {};
    const possibilities = value?.possibilities;
    return {
        facts: {
            world: {
                era: nullableString(world.era ?? facts.era),
                location: nullableString(world.location ?? facts.location),
                rules: normalizeStrings(world.rules ?? facts.worldRules),
            },
            player: { identity: nullableString(player.identity ?? facts.playerIdentity ?? facts.player_identity) },
            characters: normalizeRecords(facts.characters),
            relationships: normalizeRecords(facts.relationships),
            explicitPlot: normalizeRecords(facts.explicitPlot ?? facts.keyEvents ?? facts.key_events),
            storyRules: normalizeStrings(facts.storyRules ?? value?.storyRules),
        },
        possibilities: {
            possibleDirections: normalizeStrings(Array.isArray(possibilities) ? possibilities : possibilities?.possibleDirections),
        },
    };
}

export function sanitizeBibleAgainstSource(source, value) {
    const bible = normalizeBible(value);
    const normalizedSource = normalizeComparable(source);
    const supported = candidate => {
        const normalized = normalizeComparable(candidate);
        if (normalized.length < 2) return false;
        if (normalizedSource.includes(normalized)) return true;
        const bigrams = new Set(Array.from({ length: normalized.length - 1 }, (_, index) => normalized.slice(index, index + 2)));
        const matching = [...bigrams].filter(item => normalizedSource.includes(item)).length;
        return bigrams.size >= 2 && matching / bigrams.size >= 0.55;
    };
    const sanitizeRecord = record => {
        if (typeof record === 'string') return supported(record) ? record : undefined;
        if (Array.isArray(record)) {
            const items = record.map(sanitizeRecord).filter(item => item !== undefined);
            return items.length ? items : undefined;
        }
        if (!record || typeof record !== 'object') return undefined;
        const entries = Object.entries(record)
            .map(([key, item]) => [key, sanitizeRecord(item)])
            .filter(([, item]) => item !== undefined);
        return entries.length ? Object.fromEntries(entries) : undefined;
    };
    const sanitizeList = values => values.map(sanitizeRecord).filter(item => item !== undefined);

    bible.facts.world.era = supported(bible.facts.world.era) ? bible.facts.world.era : null;
    bible.facts.world.location = supported(bible.facts.world.location) ? bible.facts.world.location : null;
    bible.facts.world.rules = bible.facts.world.rules.filter(supported);
    bible.facts.player.identity = supported(bible.facts.player.identity) ? bible.facts.player.identity : null;
    bible.facts.characters = sanitizeList(bible.facts.characters);
    bible.facts.relationships = sanitizeList(bible.facts.relationships);
    bible.facts.explicitPlot = sanitizeList(bible.facts.explicitPlot);
    bible.facts.storyRules = bible.facts.storyRules.filter(supported);
    return bible;
}

export function sanitizeNarrative(text) {
    let cleaned = String(text ?? '')
        .replace(/^\s*Assistant\s*:\s*/i, '')
        .replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '')
        .replace(/<think\b[^>]*>[\s\S]*$/gi, '');
    cleaned = stripReliableOrphanedThinkPrefix(cleaned)
        .replace(/<\/think\s*>/gi, '')
        .replace(/```(?:json)?\s*[\s\S]*?```\s*/gi, '')
        .trim();
    if (!cleaned) throw new Error('模型未返回有效剧情文本');
    return cleaned;
}

export function sanitizeAssistantMessage(message) {
    if (!message || typeof message !== 'object' || message.is_user || message.is_system) return message;
    const mes = sanitizeNarrative(message.mes);
    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    const swipes = Array.isArray(message.swipes) ? [...message.swipes] : undefined;
    if (swipes?.length) swipes[swipeId] = mes;
    const swipeInfo = Array.isArray(message.swipe_info) ? message.swipe_info.map((item, index) => (
        index === swipeId ? { ...item, extra: { ...item?.extra, reasoning: '' } } : item
    )) : undefined;
    return {
        ...message,
        mes,
        extra: { ...message.extra, reasoning: '' },
        ...(swipes ? { swipes } : {}),
        ...(swipeInfo ? { swipe_info: swipeInfo } : {}),
    };
}

export function normalizeRuntime(value) {
    const base = emptyRuntime();
    if (!value || typeof value !== 'object') return base;
    return {
        time: nullableString(value.time),
        location: nullableString(value.location),
        presentCharacters: normalizeStrings(value.presentCharacters),
        knownFacts: normalizeRecords(value.knownFacts ?? value.newFacts),
        recentEvents: normalizeRecords(value.recentEvents ?? value.newEvents).slice(-12),
        relationships: normalizeRecords(value.relationships ?? value.relationshipChanges),
        openThreads: normalizeRecords(value.openThreads),
        resolvedThreads: normalizeRecords(value.resolvedThreads),
        scene: normalizeSceneState(value.scene),
        activeThreads: normalizeActiveThreads(value.activeThreads),
        npcIntentions: normalizeNpcIntentions(value.npcIntentions),
        constraintViolations: normalizeStrings(value.constraintViolations).slice(0, 6),
        suggestions: normalizeStrings(value.suggestions).slice(0, 3),
    };
}

export function mergeRuntime(current, update) {
    const previous = normalizeRuntime(current);
    const raw = update && typeof update === 'object' ? update : {};
    const next = normalizeRuntime(raw);
    const rawScene = raw.scene && typeof raw.scene === 'object' ? raw.scene : {};
    const progress = normalizeProgressSignal(raw.progress);
    const sceneChanged = rawScene.changed === true;
    const hasMomentumSignal = Boolean(
        (raw.scene && typeof raw.scene === 'object')
        || (raw.progress && typeof raw.progress === 'object'),
    );

    const sceneGoalCandidate = nullableString(rawScene.goal);
    const scenePhaseCandidate = SCENE_PHASES.has(rawScene.phase) ? rawScene.phase : null;
    const sceneProgressCandidate = nullableString(rawScene.progress) ?? progress.note;
    const turnCount = !hasMomentumSignal
        ? previous.scene.turnCount
        : sceneChanged
            ? 1
            : previous.scene.turnCount + 1;
    const stagnantTurns = !hasMomentumSignal
        ? previous.scene.stagnantTurns
        : sceneChanged || progress.advanced
            ? 0
            : previous.scene.stagnantTurns + 1;

    let sceneGoal = previous.scene.goal;
    if (sceneGoalCandidate) sceneGoal = sceneGoalCandidate;
    else if (sceneChanged) sceneGoal = null;

    let scenePhase = previous.scene.phase;
    if (scenePhaseCandidate) scenePhase = scenePhaseCandidate;
    else if (sceneChanged) scenePhase = 'setup';

    const lastProgress = progress.advanced
        ? (sceneProgressCandidate ?? previous.scene.lastProgress)
        : sceneChanged
            ? sceneProgressCandidate
            : previous.scene.lastProgress;

    return {
        time: next.time ?? previous.time,
        location: next.location ?? previous.location,
        presentCharacters: Array.isArray(raw.presentCharacters) ? next.presentCharacters : previous.presentCharacters,
        knownFacts: mergeUnique(previous.knownFacts, next.knownFacts),
        recentEvents: mergeUnique(previous.recentEvents, next.recentEvents).slice(-12),
        relationships: mergeUnique(previous.relationships, next.relationships),
        openThreads: Array.isArray(raw.openThreads) ? next.openThreads : previous.openThreads,
        resolvedThreads: mergeUnique(previous.resolvedThreads, next.resolvedThreads),
        scene: {
            goal: sceneGoal,
            phase: scenePhase,
            turnCount,
            stagnantTurns,
            lastProgress,
            mustAdvance: stagnantTurns >= 2,
        },
        activeThreads: Array.isArray(raw.activeThreads) ? next.activeThreads : previous.activeThreads,
        npcIntentions: Array.isArray(raw.npcIntentions) ? next.npcIntentions : previous.npcIntentions,
        constraintViolations: Array.isArray(raw.constraintViolations) ? next.constraintViolations : [],
        suggestions: Array.isArray(raw.suggestions) ? next.suggestions : previous.suggestions,
    };
}

export function parseModelJson(text) {
    if (text && typeof text === 'object') return text;
    let source = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    if (source.startsWith('"') && source.endsWith('}')) source = `{${source}`;
    const start = source.indexOf('{');
    const end = source.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('模型未返回有效 JSON');
    return JSON.parse(source.slice(start, end + 1));
}

export function applyDirectorCommand(state, rawCommand) {
    const command = String(rawCommand ?? '').trim();
    if (!command) throw new Error('请在 /导演 后输入要求');
    const next = normalizeState(state);
    next.runtimeStoryRules = mergeUnique(next.runtimeStoryRules, [command]).slice(-20);
    if (/(?:极慢|更慢|放慢)/.test(command)) next.pacing = 2;
    if (/(?:加快|更快|快节奏)/.test(command)) next.pacing = 4;
    if (/(?:恢复自然节奏|自然节奏)/.test(command)) next.pacing = 3;
    next.updatedAt = new Date().toISOString();
    return next;
}

export function buildDirectorContext(directorPrompt, state, recentHistory = '', recalledMemory = '') {
    const current = normalizeState(state);
    const sampling = SAMPLING_PRESETS[current.samplingPreset];
    const styleSections = current.style.enabled ? [
        section('STYLE PROFILE', buildStylePrompt(current.style.profile)),
        section('RECENT STYLE MEMORY', buildStyleMemoryPrompt(current.recentStyleMemory)),
    ] : [];
    return [
        directorPrompt.trim(),
        section('USER ORIGINAL SETTING', current.originalSetting || null),
        section('HARD CONSTRAINTS', buildHardConstraints(current)),
        section('STORY FACTS', current.bible.facts),
        section('STORY RULES', {
            mode: current.mode,
            pacing: current.pacing,
            pacingLabel: PACING_LABELS[current.pacing],
            userRules: current.userStoryRules,
            runtimeRules: current.runtimeStoryRules,
            assistSuggestions: current.assistSuggestions,
        }),
        ...styleSections,
        section('STORY MOMENTUM', buildStoryMomentum(current.runtime, current.pacing)),
        section('RUNTIME', current.runtime),
        section('SUMMARY', current.summary || null),
        section('RECALLED MEMORY', recalledMemory || null),
        section('RECENT HISTORY', recentHistory || null),
        section('SAMPLING PARAMS', sampling),
    ].join('\n\n');
}

export function buildStoryMomentum(runtime, pacing = 3) {
    const current = normalizeRuntime(runtime);
    const softLimit = sceneSoftLimit(pacing);
    let mode = 'normal';
    if (current.constraintViolations.length) mode = 'repair_constraints';
    else if (current.scene.mustAdvance || current.scene.stagnantTurns >= 2) mode = 'must_advance';
    else if (current.scene.turnCount >= softLimit) mode = 'advance';

    return {
        mode,
        sceneGoal: current.scene.goal,
        scenePhase: current.scene.phase,
        sceneTurnCount: current.scene.turnCount,
        stagnantTurns: current.scene.stagnantTurns,
        lastProgress: current.scene.lastProgress,
        activeThreads: current.activeThreads,
        npcIntentions: current.npcIntentions,
        constraintViolations: current.constraintViolations,
        directive: momentumDirective(mode),
    };
}

export function shouldSummarize(round, interval = 12) {
    return Number(round) > 0 && Number(round) % interval === 0;
}

export function formatRecentHistory(chat, limit = 24, { excludeTrailingUser = true } = {}) {
    if (!Array.isArray(chat)) return '';
    const messages = chat.filter(message => !message?.is_system && typeof message?.mes === 'string');
    if (excludeTrailingUser && messages.at(-1)?.is_user) messages.pop();
    return messages
        .slice(-limit)
        .map(message => {
            if (message.is_user) return `USER: ${message.mes}`;
            try {
                return `ASSISTANT: ${sanitizeAssistantMessage(message).mes}`;
            } catch {
                return '';
            }
        })
        .filter(Boolean)
        .join('\n\n');
}

function emptySceneState() {
    return {
        goal: null,
        phase: 'setup',
        turnCount: 0,
        stagnantTurns: 0,
        lastProgress: null,
        mustAdvance: false,
    };
}

function normalizeSceneState(value) {
    const base = emptySceneState();
    if (!value || typeof value !== 'object') return base;
    const turnCount = clampCounter(value.turnCount);
    const stagnantTurns = clampCounter(value.stagnantTurns);
    return {
        goal: nullableString(value.goal),
        phase: SCENE_PHASES.has(value.phase) ? value.phase : base.phase,
        turnCount,
        stagnantTurns,
        lastProgress: nullableString(value.lastProgress ?? value.progress),
        mustAdvance: typeof value.mustAdvance === 'boolean' ? value.mustAdvance : stagnantTurns >= 2,
    };
}

function normalizeProgressSignal(value) {
    if (!value || typeof value !== 'object') {
        return { advanced: false, kind: 'none', note: null };
    }
    return {
        advanced: value.advanced === true,
        kind: PROGRESS_KINDS.has(value.kind) ? value.kind : 'none',
        note: nullableString(value.note),
    };
}

function normalizeActiveThreads(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const result = [];
    for (const item of value) {
        const thread = typeof item === 'string'
            ? nullableString(item)
            : nullableString(item?.thread ?? item?.name ?? item?.topic);
        if (!thread || seen.has(thread)) continue;
        seen.add(thread);
        const status = typeof item === 'object' && THREAD_STATUSES.has(item?.status) ? item.status : 'active';
        const lastProgress = typeof item === 'object' ? nullableString(item?.lastProgress ?? item?.progress) : null;
        result.push({ thread, status, lastProgress });
        if (result.length >= 4) break;
    }
    return result;
}

function normalizeNpcIntentions(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const result = [];
    for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const character = nullableString(item.character ?? item.name);
        const goal = nullableString(item.goal ?? item.intent);
        if (!character || !goal) continue;
        const key = `${character}\u0000${goal}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ character, goal });
        if (result.length >= 4) break;
    }
    return result;
}

function buildHardConstraints(state) {
    return {
        originalSetting: state.originalSetting || null,
        playerIdentity: state.bible.facts.player.identity,
        worldRules: state.bible.facts.world.rules,
        storyRules: state.bible.facts.storyRules,
        userRules: state.userStoryRules,
        runtimeRules: state.runtimeStoryRules,
        rule: '以上明确事实与禁止不可被 RUNTIME、既往冲突文本、推断或新创造内容覆盖。',
    };
}

function momentumDirective(mode) {
    if (mode === 'repair_constraints') {
        return '上一轮检测到硬约束冲突。本轮不得继续强化冲突内容；回到与用户硬约束相容的现有因果线，并完成一个真实推进。';
    }
    if (mode === 'must_advance') {
        return '场景已连续缺少实质变化。本轮禁止重复同一线索、反应或气氛；必须从已有因果、activeThreads、NPC 目标或玩家已造成的后果中推进、解决或自然转场。';
    }
    if (mode === 'advance') {
        return '当前场景已持续较多回合。本轮应产生明显状态变化，优先推进或收束已有因果；不要仅增加描述密度。';
    }
    return '保持自然推进：完成一个有意义的叙事 beat，再把行动权交还玩家。';
}

function sceneSoftLimit(pacing) {
    const limits = { 1: 8, 2: 7, 3: 6, 4: 5, 5: 4 };
    return limits[clampPacing(pacing)] ?? 6;
}

function stripReliableOrphanedThinkPrefix(text) {
    const match = /<\/think\s*>/i.exec(text);
    if (!match || /<think\b[^>]*>/i.test(text.slice(0, match.index))) return text;
    const prefix = text.slice(0, match.index).trim();
    const reasoningLabel = /^(?:analysis|reasoning|internal reasoning|思考过程|内部推理|内部思考)(?:\s*[:：]|[\s，。…-])/i;
    if (!reasoningLabel.test(prefix)) return text;
    return text.slice(match.index + match[0].length);
}

function section(name, value) {
    return `${name}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`;
}

function clampPacing(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(5, Math.max(1, Math.round(number))) : 3;
}

function clampCounter(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(999, Math.max(0, Math.round(number))) : 0;
}

function nullableString(value) {
    if (value === null || value === undefined || value === '') return null;
    return String(value).trim() || null;
}

function normalizeStrings(value) {
    if (typeof value === 'string') return value.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    if (!Array.isArray(value)) return [];
    return value.map(item => String(item ?? '').trim()).filter(Boolean);
}

function normalizeRecords(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(item => item !== null && item !== undefined && item !== '').map(item => {
        if (typeof item === 'object') return structuredClone(item);
        return String(item).trim();
    }).filter(item => item !== '');
}

function mergeUnique(left, right) {
    const seen = new Set();
    return [...left, ...right].filter(item => {
        const key = typeof item === 'string' ? item : JSON.stringify(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function normalizeComparable(value) {
    return String(value ?? '').toLocaleLowerCase('zh-CN').replace(/[\s\p{P}\p{S}]/gu, '');
}
