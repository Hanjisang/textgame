import {
    buildStyleMemoryPrompt,
    buildStylePrompt,
    emptyRecentStyleMemory,
    normalizeRecentStyleMemory,
    normalizeStyleSettings,
} from './style-manager.js';

export const METADATA_KEY = 'galgameV2';
export const STATE_VERSION = 2;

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
        suggestions: normalizeStrings(value.suggestions).slice(0, 3),
    };
}

export function mergeRuntime(current, update) {
    const previous = normalizeRuntime(current);
    const next = normalizeRuntime(update);
    return {
        time: next.time ?? previous.time,
        location: next.location ?? previous.location,
        presentCharacters: next.presentCharacters.length ? next.presentCharacters : previous.presentCharacters,
        knownFacts: mergeUnique(previous.knownFacts, next.knownFacts),
        recentEvents: mergeUnique(previous.recentEvents, next.recentEvents).slice(-12),
        relationships: mergeUnique(previous.relationships, next.relationships),
        openThreads: next.openThreads.length ? next.openThreads : previous.openThreads,
        resolvedThreads: mergeUnique(previous.resolvedThreads, next.resolvedThreads),
        suggestions: next.suggestions,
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
        section('RUNTIME', current.runtime),
        section('SUMMARY', current.summary || null),
        section('RECALLED MEMORY', recalledMemory || null),
        section('RECENT HISTORY', recentHistory || null),
        section('SAMPLING PARAMS', sampling),
    ].join('\n\n');
}

export function shouldSummarize(round, interval = 12) {
    return Number(round) > 0 && Number(round) % interval === 0;
}

export function formatRecentHistory(chat, limit = 24) {
    if (!Array.isArray(chat)) return '';
    return chat
        .filter(message => !message?.is_system && typeof message?.mes === 'string')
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
