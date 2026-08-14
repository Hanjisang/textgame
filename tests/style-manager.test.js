import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildDirectorContext, createStoryState, normalizeState, SAMPLING_PRESETS } from '../extension/GALGAME/lib/story-state.js';
import {
    DEFAULT_STYLE_PROFILE,
    analyzeStyleTendencies,
    buildStylePrompt,
    normalizeRecentStyleMemory,
    normalizeStyleProfile,
} from '../extension/GALGAME/lib/style-manager.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('immersive-interactive preset is the normalized default profile', async () => {
    const preset = JSON.parse(await readFile(path.join(root, 'presets', 'styles', 'immersive-interactive.json'), 'utf8'));
    assert.deepEqual(preset, DEFAULT_STYLE_PROFILE);
    assert.deepEqual(normalizeStyleProfile(), DEFAULT_STYLE_PROFILE);
    assert.equal(createStoryState().style.preset, 'immersive-interactive');
});

test('custom style profile accepts only abstract allowlisted values', () => {
    const profile = normalizeStyleProfile({
        name: '自定义',
        perspective: '第三人称限知',
        dialogueDensity: 'high',
        sentenceRhythm: 'varied',
        location: '某座城市',
        characterName: '某人',
        pacing: 'explosive-with-a-secret',
        actionDensity: { value: 'high' },
    });
    assert.equal(profile.name, '自定义');
    assert.equal(profile.perspective, '第三人称限知');
    assert.equal(profile.dialogueDensity, 'high');
    assert.equal(profile.sentenceRhythm, 'varied');
    assert.equal(profile.pacing, undefined);
    assert.equal(profile.location, undefined);
    assert.equal(profile.characterName, undefined);
    assert.equal(profile.actionDensity, DEFAULT_STYLE_PROFILE.actionDensity);
});

test('old chat metadata gains style without changing Bible or Runtime shapes', () => {
    const state = normalizeState({
        originalSetting: '测试',
        bible: { facts: { player: { identity: '测试者' } } },
        runtime: { location: '测试地点' },
    });
    assert.equal(state.style.profile.name, '沉浸互动');
    assert.deepEqual(state.recentStyleMemory, { recentlyOverused: [] });
    assert.deepEqual(Object.keys(state.bible), ['facts', 'possibilities']);
    assert.equal(state.runtime.location, '测试地点');
});

test('style sections stay between story rules and runtime and can be disabled', () => {
    const enabled = buildDirectorContext('DIRECTOR', createStoryState({ originalSetting: '测试' }));
    assert.ok(enabled.indexOf('STORY RULES') < enabled.indexOf('STYLE PROFILE'));
    assert.ok(enabled.indexOf('RECENT STYLE MEMORY') < enabled.indexOf('RUNTIME'));
    const state = createStoryState({ originalSetting: '测试', style: { enabled: false } });
    const disabled = buildDirectorContext('DIRECTOR', state);
    assert.equal(disabled.includes('STYLE PROFILE'), false);
    assert.equal(disabled.includes('RECENT STYLE MEMORY'), false);
});

test('style prompt is genre neutral and affects expression only', () => {
    const prompt = buildStylePrompt(DEFAULT_STYLE_PROFILE);
    const forbidden = ['三国', '木卫二', '办公室', '恋爱', '侦探', '魔王', '酒馆', '电话', '邮件'];
    for (const word of forbidden) assert.equal(prompt.includes(word), false, `style prompt contains ${word}`);
    assert.match(prompt, /只约束表达/);
    assert.match(prompt, /不得改变事实/);
});

test('recent style memory scans only the latest six assistant outputs', () => {
    const messages = [
        { is_user: false, mes: '很早以前，目光目光。' },
        { is_user: true, mes: '轻轻轻轻' },
        ...Array.from({ length: 5 }, (_, index) => ({ is_user: false, mes: `普通输出 ${index}` })),
        { is_user: false, mes: '她轻轻放下杯子，又轻轻推开窗。' },
    ];
    assert.deepEqual(analyzeStyleTendencies(messages), { recentlyOverused: ['轻轻'] });
});

test('style memory rejects facts, locations, events, and unknown phrases', () => {
    const memory = normalizeRecentStyleMemory({
        recentlyOverused: ['轻轻', '某角色的秘密', '基地失火', '轻轻', '当前位置'],
    });
    assert.deepEqual(memory, { recentlyOverused: ['轻轻'] });
});

test('balanced sampling uses the V2.1 temperature', () => {
    assert.equal(SAMPLING_PRESETS.balanced.temperature, 0.92);
});

test('style analyzer prompt is standalone and forbids content extraction', async () => {
    const prompt = await readFile(path.join(root, 'prompts', 'style-analyzer.txt'), 'utf8');
    assert.ok(prompt.trim().length > 100);
    assert.match(prompt, /只输出一个 JSON 对象/);
    assert.match(prompt, /禁止输出参考文本中的人物姓名/);
    assert.doesNotMatch(prompt, /你是 GALGAME Director/);
});

test('implementation never rewrites generated prose for style', async () => {
    const files = ['extension/GALGAME/index.js', 'extension/GALGAME/lib/style-manager.js'];
    for (const file of files) {
        const source = await readFile(path.join(root, file), 'utf8');
        assert.doesNotMatch(source, /\.replace\(\s*["'`](?:微微|轻轻|空气仿佛凝固)/);
    }
});
