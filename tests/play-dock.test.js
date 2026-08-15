import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    getPlayDockViewState,
    isMobileGameMode,
    normalizePlayInput,
    shouldDefaultAssistSuggestions,
    shouldSubmitSuggestionDirectly,
} from '../extension/GALGAME/lib/play-dock.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('active stories enter game mode only at the mobile breakpoint', () => {
    assert.equal(isMobileGameMode(true, 375), true);
    assert.equal(isMobileGameMode(true, 600), true);
    assert.equal(isMobileGameMode(true, 601), false);
    assert.equal(isMobileGameMode(false, 375), false);
});

test('mobile suggestions default on and execute directly', () => {
    assert.equal(shouldDefaultAssistSuggestions(375), true);
    assert.equal(shouldDefaultAssistSuggestions(375, true), false);
    assert.equal(shouldDefaultAssistSuggestions(1024), false);
    assert.equal(shouldSubmitSuggestionDirectly(375), true);
    assert.equal(shouldSubmitSuggestionDirectly(1024), false);
});

test('play dock exposes ready, generating, and offline states', () => {
    const ready = getPlayDockViewState({ active: true, connected: true, generating: false, paused: false });
    assert.equal(ready.status, '轮到你了');
    assert.equal(ready.controlsDisabled, false);

    const generating = getPlayDockViewState({ active: true, connected: true, generating: true, paused: false });
    assert.equal(generating.status, '故事正在继续…');
    assert.equal(generating.controlsDisabled, true);

    const offline = getPlayDockViewState({ active: true, connected: false, generating: false, paused: false });
    assert.equal(offline.status, '本地模型已断开，故事暂停');
    assert.equal(offline.offline, true);

    assert.equal(getPlayDockViewState({ active: false }).visible, false);
    assert.equal(normalizePlayInput('  打开门\n'), '打开门');
});

test('play dock markup and styling preserve the mobile interaction contract', async () => {
    const panel = await readFile(path.join(root, 'extension', 'GALGAME', 'panel.html'), 'utf8');
    const style = await readFile(path.join(root, 'extension', 'GALGAME', 'style.css'), 'utf8');
    for (const id of ['galgame-play-dock', 'galgame-play-status', 'galgame-play-suggestions', 'galgame-play-input', 'galgame-play-send', 'galgame-director-dialog', 'galgame-reconnect']) {
        assert.match(panel, new RegExp(`id="${id}"`));
    }
    assert.match(panel, /输入你要说的话、行动或想做的事…/);
    assert.match(style, /body\.galgame-game-mode > #sheld #send_form/);
    assert.match(style, /env\(safe-area-inset-bottom\)/);
    assert.match(style, /#galgame-play-input[\s\S]*font-size:\s*16px/);
    assert.match(style, /\.galgame-play-send[\s\S]*width:\s*44px[\s\S]*height:\s*44px/);
    assert.match(style, /#chat[\s\S]*padding-bottom:[^;]*--gal-play-dock-height/);
});

test('native continuation uses the unified no-think narrative pipeline', async () => {
    const source = await readFile(path.join(root, 'extension', 'GALGAME', 'index.js'), 'utf8');
    const start = source.indexOf('function submitPlayInput');
    const end = source.indexOf('\nfunction openDirectorSheet', start);
    const implementation = source.slice(start, end);
    assert.match(implementation, /await sendMessageAsUser\(text, '', null, false\)/);
    assert.match(implementation, /await generateNarrativeTurn\(text\)/);
    assert.match(implementation, /await appendDirectorMessage\(narrative\)/);
    assert.match(implementation, /normalizeDirectorCardFields\(\)/);
    assert.doesNotMatch(implementation, /sendTextareaMessage|#send_textarea|fetch\(/);

    const pipelineStart = source.indexOf('async function generateNarrativeTurn');
    const pipelineEnd = source.indexOf('\nasync function onAssistantMessage', pipelineStart);
    const pipeline = source.slice(pipelineStart, pipelineEnd);
    assert.match(pipeline, /formatRecentHistory\(context\.chat, 16\)/);
    assert.match(pipeline, /buildDirectorContext/);
    assert.match(pipeline, /prefill: NO_THINK_PREFILL/);
    assert.match(pipeline, /return sanitizeNarrative\(raw\)/);
    assert.match(source, /generateNarrativeTurn\(setting, \{ isOpening: true \}\)/);
    assert.doesNotMatch(source, /sendTextareaMessage/);
});

test('runtime and summary consumers receive sanitized assistant narrative', async () => {
    const source = await readFile(path.join(root, 'extension', 'GALGAME', 'index.js'), 'utf8');
    const runtimeStart = source.indexOf('async function updateRuntimeFromMessage');
    const runtimeEnd = source.indexOf('\nasync function refreshSummary', runtimeStart);
    const runtime = source.slice(runtimeStart, runtimeEnd);
    assert.match(runtime, /sanitizeAssistantMessage\(context\.chat\?\.\[messageId\]\)/);
    assert.match(runtime, /latestScene: message\.mes/);
    assert.match(runtime, /sanitizeAssistantMessage\(item\)\.mes/);

    const summaryStart = source.indexOf('async function refreshSummary');
    const summaryEnd = source.indexOf('\nfunction markModelUnavailable', summaryStart);
    const summary = source.slice(summaryStart, summaryEnd);
    assert.match(summary, /formatRecentHistory\(getContext\(\)\.chat, 30\)/);
    assert.match(summary, /sanitizeNarrative\(await generateRaw/);
});

test('native SillyTavern controls exclude the duplicate Backgrounds preview DOM', async () => {
    const source = await readFile(path.join(root, 'extension', 'GALGAME', 'index.js'), 'utf8');
    assert.match(source, /function getSillyTavernElement/);
    assert.match(source, /!element\.closest\('#Backgrounds'\)/);
    assert.match(source, /getSillyTavernElement\('#main_api'\)/);
    assert.match(source, /getSillyTavernElement\('#send_form'\)/);
    assert.match(source, /eventSource\.once\(event_types\.APP_READY, autoConnectLocalRuntime\)/);
    assert.match(source, /window\.setTimeout\(autoConnectLocalRuntime, 500\)/);
    assert.match(source, /power_user\.tokenizer = tokenizers\.NONE/);
});

test('native generation compatibility is scoped to scalar fields on the GALGAME Director card', async () => {
    const source = await readFile(path.join(root, 'extension', 'GALGAME', 'index.js'), 'utf8');
    const start = source.indexOf('function normalizeDirectorCardFields');
    const end = source.indexOf('\nasync function waitForChatReady', start);
    const implementation = source.slice(start, end);
    assert.match(implementation, /character\?\.name !== 'GALGAME Director'/);
    assert.match(implementation, /'mes_example'/);
    assert.match(implementation, /'system_prompt'/);
    assert.match(implementation, /topLevelFields/);
    assert.match(implementation, /depth_prompt/);
    assert.match(implementation, /Array\.isArray\(value\)/);
});
