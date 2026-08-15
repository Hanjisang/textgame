import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildDirectorContext,
    buildStoryMomentum,
    createStoryState,
    formatRecentHistory,
    mergeRuntime,
    normalizeRuntime,
} from '../extension/GALGAME/lib/story-state.js';

test('runtime can explicitly clear present characters and open threads', () => {
    const merged = mergeRuntime(
        {
            presentCharacters: ['甲'],
            openThreads: ['旧线'],
            scene: { turnCount: 2, stagnantTurns: 0 },
        },
        {
            presentCharacters: [],
            openThreads: [],
            scene: { goal: '等待结果', phase: 'development', changed: false, progress: null },
            progress: { advanced: false, kind: 'none', note: null },
            activeThreads: [],
            npcIntentions: [],
            constraintViolations: [],
            suggestions: [],
        },
    );
    assert.deepEqual(merged.presentCharacters, []);
    assert.deepEqual(merged.openThreads, []);
});

test('legacy runtime updates do not fabricate stagnation counters', () => {
    const merged = mergeRuntime(
        { scene: { goal: '旧场景', phase: 'development', turnCount: 4, stagnantTurns: 1, lastProgress: '已有推进' } },
        { time: '夜里', newEvents: ['旧格式事件'] },
    );
    assert.equal(merged.scene.turnCount, 4);
    assert.equal(merged.scene.stagnantTurns, 1);
    assert.equal(merged.scene.lastProgress, '已有推进');
});

test('stagnation increments and resets when the situation truly advances', () => {
    let runtime = normalizeRuntime({});

    runtime = mergeRuntime(runtime, {
        scene: { goal: '查明异常', phase: 'development', changed: false },
        progress: { advanced: false, kind: 'none', note: null },
        activeThreads: [{ thread: '设备异常', status: 'active', lastProgress: null }],
        npcIntentions: [],
        constraintViolations: [],
        suggestions: [],
    });
    assert.equal(runtime.scene.turnCount, 1);
    assert.equal(runtime.scene.stagnantTurns, 1);
    assert.equal(runtime.scene.mustAdvance, false);

    runtime = mergeRuntime(runtime, {
        scene: { goal: '查明异常', phase: 'development', changed: false },
        progress: { advanced: false, kind: 'none', note: null },
        activeThreads: [{ thread: '设备异常', status: 'active', lastProgress: null }],
        npcIntentions: [],
        constraintViolations: [],
        suggestions: [],
    });
    assert.equal(runtime.scene.stagnantTurns, 2);
    assert.equal(runtime.scene.mustAdvance, true);
    assert.equal(buildStoryMomentum(runtime, 3).mode, 'must_advance');

    runtime = mergeRuntime(runtime, {
        scene: { goal: '查明异常', phase: 'turn', changed: false, progress: '已定位故障来源' },
        progress: { advanced: true, kind: 'information', note: '已定位故障来源' },
        activeThreads: [{ thread: '设备异常', status: 'resolving', lastProgress: '已定位故障来源' }],
        npcIntentions: [],
        constraintViolations: [],
        suggestions: [],
    });
    assert.equal(runtime.scene.stagnantTurns, 0);
    assert.equal(runtime.scene.mustAdvance, false);
    assert.equal(runtime.scene.lastProgress, '已定位故障来源');
});

test('a mature scene receives advance pressure even when every turn had some progress', () => {
    let runtime = normalizeRuntime({});
    for (let index = 0; index < 6; index += 1) {
        runtime = mergeRuntime(runtime, {
            scene: { goal: '处理当前事件', phase: 'development', changed: false, progress: `推进${index}` },
            progress: { advanced: true, kind: 'result', note: `推进${index}` },
            activeThreads: [],
            npcIntentions: [],
            constraintViolations: [],
            suggestions: [],
        });
    }
    const momentum = buildStoryMomentum(runtime, 3);
    assert.equal(momentum.sceneTurnCount, 6);
    assert.equal(momentum.mode, 'advance');
});

test('constraint repair outranks ordinary momentum', () => {
    const runtime = mergeRuntime({}, {
        scene: { goal: '继续调查', phase: 'development', changed: false },
        progress: { advanced: true, kind: 'information', note: '发现新信息' },
        activeThreads: [],
        npcIntentions: [],
        constraintViolations: ['出现了被用户明确禁止的超自然现象'],
        suggestions: [],
    });
    assert.equal(buildStoryMomentum(runtime, 3).mode, 'repair_constraints');
});

test('recent history excludes the just-saved current player action', () => {
    const history = formatRecentHistory([
        { is_user: true, is_system: false, mes: '上一轮玩家行动' },
        { is_user: false, is_system: false, mes: '上一轮故事结果', extra: {} },
        { is_user: true, is_system: false, mes: '本轮玩家行动' },
    ]);
    assert.match(history, /上一轮玩家行动/);
    assert.match(history, /上一轮故事结果/);
    assert.doesNotMatch(history, /本轮玩家行动/);
});

test('director context exposes hard constraints and story momentum separately', () => {
    const state = createStoryState({
        originalSetting: '一个宇航员独自在木卫二基地值夜班，不存在超自然现象。',
        userStoryRules: ['不得出现超自然现象'],
    });
    state.runtime = mergeRuntime(state.runtime, {
        scene: { goal: '排查设备异常', phase: 'development', changed: false },
        progress: { advanced: false, kind: 'none', note: null },
        activeThreads: [{ thread: '设备异常', status: 'active', lastProgress: null }],
        npcIntentions: [],
        constraintViolations: [],
        suggestions: [],
    });

    const prompt = buildDirectorContext('DIRECTOR', state, 'RECENT', '');
    const hard = prompt.indexOf('HARD CONSTRAINTS');
    const momentum = prompt.indexOf('STORY MOMENTUM');
    const runtime = prompt.indexOf('\nRUNTIME\n');
    assert.ok(hard > 0);
    assert.ok(momentum > hard);
    assert.ok(runtime > momentum);
    assert.match(prompt, /不得出现超自然现象/);
});
