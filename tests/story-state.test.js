import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    applyDirectorCommand,
    buildDirectorContext,
    createStoryState,
    formatRecentHistory,
    mergeRuntime,
    normalizeBible,
    parseModelJson,
    sanitizeBibleAgainstSource,
    sanitizeAssistantMessage,
    sanitizeNarrative,
    shouldSummarize,
} from '../extension/GALGAME/lib/story-state.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const acceptanceSettings = [
    '我是三国时期刘备军中的一名新兵。',
    '一个宇航员独自在木卫二科研基地值夜班。',
    '我搬进了一座陌生海港城市。',
    '世界已经爆发丧尸危机三个月。',
    '我是仙门中的一名普通外门弟子。',
    '现代职场恋爱。',
    '宫廷权力斗争。',
    '普通家庭日常。',
    '侦探收到一起失踪案委托。',
    '今天是一个普通的星期五。',
];

test('all acceptance settings remain raw input without invented player facts', () => {
    for (const setting of acceptanceSettings) {
        const state = createStoryState({ originalSetting: setting });
        assert.equal(state.originalSetting, setting);
        assert.equal(state.bible.facts.player.identity, null);
        assert.deepEqual(state.bible.facts.characters, []);
        assert.deepEqual(state.bible.facts.relationships, []);
    }
});

test('Story Bible normalization retains only the defined FACTS and POSSIBILITIES shape', () => {
    const bible = normalizeBible({
        facts: {
            world: { era: '三国', location: '', rules: ['尊重史实'] },
            player: { identity: '刘备军新兵', secretPower: '不应保留' },
            characters: [],
            relationships: [],
            explicitPlot: [],
            storyRules: [],
            invented: true,
        },
        possibilities: { possibleDirections: ['首次执行任务'], certainOutcome: '不应保留' },
        hiddenSecrets: ['不应保留'],
    });
    assert.deepEqual(Object.keys(bible), ['facts', 'possibilities']);
    assert.deepEqual(Object.keys(bible.facts.player), ['identity']);
    assert.equal(bible.facts.world.location, null);
    assert.deepEqual(bible.possibilities.possibleDirections, ['首次执行任务']);
});

test('Story Bible normalization accepts conservative flat model aliases', () => {
    const bible = normalizeBible({
        facts: {
            location: '木卫二科研基地',
            player_identity: '宇航员',
            key_events: ['值夜班'],
        },
        storyRules: ['保持现实'],
        possibilities: ['检查设备'],
    });
    assert.equal(bible.facts.world.location, '木卫二科研基地');
    assert.equal(bible.facts.player.identity, '宇航员');
    assert.deepEqual(bible.facts.explicitPlot, ['值夜班']);
    assert.deepEqual(bible.facts.storyRules, ['保持现实']);
    assert.deepEqual(bible.possibilities.possibleDirections, ['检查设备']);
});

test('unsupported model guesses cannot be promoted into FACTS', () => {
    const bible = sanitizeBibleAgainstSource('今天是一个普通的星期五。', {
        facts: {
            world: { era: '近未来', location: '第三维修站', rules: ['技术维护需双人确认'] },
            player: { identity: '维修员' },
            characters: [{ name: '林恩', role: '维修员' }],
            relationships: [],
            explicitPlot: ['排查线路故障'],
            storyRules: [],
        },
        possibilities: { possibleDirections: ['度过这个星期五'] },
    });
    assert.equal(bible.facts.world.era, null);
    assert.equal(bible.facts.world.location, null);
    assert.equal(bible.facts.player.identity, null);
    assert.deepEqual(bible.facts.characters, []);
    assert.deepEqual(bible.facts.explicitPlot, []);
    assert.deepEqual(bible.possibilities.possibleDirections, ['度过这个星期五']);
});

test('source-supported reordered identity details survive conservative filtering', () => {
    const bible = sanitizeBibleAgainstSource('一个宇航员独自在木卫二科研基地值夜班。', {
        facts: {
            world: { era: null, location: '木卫二科研基地', rules: [] },
            player: { identity: '独自在木卫二基地值夜班的宇航员' },
            characters: [], relationships: [], explicitPlot: [], storyRules: [],
        },
        possibilities: { possibleDirections: [] },
    });
    assert.equal(bible.facts.world.location, '木卫二科研基地');
    assert.equal(bible.facts.player.identity, '独自在木卫二基地值夜班的宇航员');
});

test('narrative sanitizer removes leaked JSON debug blocks', () => {
    const raw = 'Assistant:\n<think>内部思考</think>\n```json\n{"runtime":{}}\n```\n窗外的日光落在桌面上。';
    assert.equal(sanitizeNarrative(raw), '窗外的日光落在桌面上。');
    assert.equal(sanitizeNarrative('内部推理……\n</think>\n窗外的日光落在桌面上。'), '窗外的日光落在桌面上。');
    assert.equal(sanitizeNarrative('设备日志写着异常</think>标记。'), '设备日志写着异常标记。');
    assert.throws(() => sanitizeNarrative('```json\n{}\n```'), /剧情文本/);
    assert.throws(() => sanitizeNarrative('<think>只有内部思考'), /剧情文本/);
});

test('assistant reasoning is removed before runtime, summary, and style consumers', () => {
    const message = {
        is_user: false,
        is_system: false,
        mes: '<think>不应进入状态的推理</think>控制台亮起一盏红灯。',
        extra: { reasoning: '另一段隐藏推理' },
        swipe_id: 0,
        swipes: ['<think>不应进入状态的推理</think>控制台亮起一盏红灯。'],
        swipe_info: [{ extra: { reasoning: '另一段隐藏推理' } }],
    };
    const sanitized = sanitizeAssistantMessage(message);
    assert.equal(sanitized.mes, '控制台亮起一盏红灯。');
    assert.equal(sanitized.extra.reasoning, '');
    assert.equal(sanitized.swipes[0], '控制台亮起一盏红灯。');
    assert.equal(sanitized.swipe_info[0].extra.reasoning, '');

    const history = formatRecentHistory([
        { is_user: true, is_system: false, mes: '检查控制台' },
        message,
    ]);
    assert.match(history, /USER: 检查控制台/);
    assert.match(history, /ASSISTANT: 控制台亮起一盏红灯。/);
    assert.doesNotMatch(history, /think|推理/);
});

test('model JSON parser accepts fenced output and rejects prose-only output', () => {
    assert.deepEqual(parseModelJson('```json\n{"facts": {}}\n```'), { facts: {} });
    assert.deepEqual(parseModelJson('<think>\n\n</think>\n{"time":"深夜"}'), { time: '深夜' });
    assert.deepEqual(parseModelJson('"time":"深夜","location":"基地"}'), { time: '深夜', location: '基地' });
    assert.throws(() => parseModelJson('这是一段说明'), /有效 JSON/);
});

test('runtime updates preserve prior state and deduplicate facts', () => {
    const merged = mergeRuntime(
        { time: '早晨', location: '营地', knownFacts: ['营门已开'], recentEvents: ['起床'] },
        { time: null, location: '校场', newFacts: ['营门已开', '校场在集合'], newEvents: ['前往校场'] },
    );
    assert.equal(merged.time, '早晨');
    assert.equal(merged.location, '校场');
    assert.deepEqual(merged.knownFacts, ['营门已开', '校场在集合']);
    assert.deepEqual(merged.recentEvents, ['起床', '前往校场']);
});

test('director commands become high-priority runtime rules and may adjust pacing', () => {
    const state = createStoryState({ originalSetting: '测试' });
    const next = applyDirectorCommand(state, '把节奏放慢');
    assert.equal(next.pacing, 2);
    assert.deepEqual(next.runtimeStoryRules, ['把节奏放慢']);
    assert.throws(() => applyDirectorCommand(state, '   '), /\/导演/);
});

test('director context has the required ordered sections and sampling parameters', () => {
    const state = createStoryState({ originalSetting: '测试', samplingPreset: 'creative' });
    const prompt = buildDirectorContext('DIRECTOR', state, 'RECENT', 'RECALL');
    const headings = ['DIRECTOR', 'USER ORIGINAL SETTING', 'STORY FACTS', 'STORY RULES', 'STYLE PROFILE', 'RECENT STYLE MEMORY', 'RUNTIME', 'SUMMARY', 'RECALLED MEMORY', 'RECENT HISTORY', 'SAMPLING PARAMS'];
    let cursor = -1;
    for (const heading of headings) {
        const next = prompt.indexOf(heading);
        assert.ok(next > cursor, `${heading} must appear in order`);
        cursor = next;
    }
    assert.match(prompt, /"temperature": 1\.03/);
});

test('summary scheduling triggers every twelve rounds only', () => {
    assert.equal(shouldSummarize(0), false);
    assert.equal(shouldSummarize(11), false);
    assert.equal(shouldSummarize(12), true);
    assert.equal(shouldSummarize(24), true);
});

test('all model prompts are standalone non-empty files', async () => {
    for (const name of ['interpreter', 'director', 'runtime-update', 'summary', 'style-analyzer']) {
        const prompt = await readFile(path.join(root, 'prompts', `${name}.txt`), 'utf8');
        assert.ok(prompt.trim().length > 100, `${name} prompt should not be empty`);
    }
    const extensionCode = await readFile(path.join(root, 'extension', 'GALGAME', 'index.js'), 'utf8');
    assert.doesNotMatch(extensionCode, /你是 GALGAME Director/);
    assert.doesNotMatch(extensionCode, /你是 Story Interpreter/);
    assert.doesNotMatch(extensionCode, /jsonSchema:/, 'Kobold structured output must be parsed from generated text');
});

test('core Director prompt remains genre-neutral and within the requested size', async () => {
    const prompt = await readFile(path.join(root, 'prompts', 'director.txt'), 'utf8');
    const forbidden = ['合租', '办公室', '重逢', '初恋', '校园', '岳母', '妻子', '神秘邮件', '神秘信封', '三年前', '酒馆', '魔王', '末日'];
    for (const word of forbidden) assert.equal(prompt.includes(word), false, `Director prompt contains forbidden word: ${word}`);
    assert.ok(prompt.replace(/\s/g, '').length <= 2000, 'Director prompt exceeds 2000 Chinese characters');
});
