import {
    eventSource,
    event_types,
    extension_prompt_roles,
    extension_prompt_types,
    generateRaw,
    online_status,
    sendMessageAsUser,
} from '../../../../script.js';
import { getContext, saveMetadataDebounced } from '../../../extensions.js';
import { getStatusKobold, kai_settings } from '../../../kai-settings.js';
import { selectContextPreset, selectInstructPreset } from '../../../instruct-mode.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { ARGUMENT_TYPE, SlashCommandArgument } from '../../../slash-commands/SlashCommandArgument.js';
import {
    METADATA_KEY,
    PACING_LABELS,
    SAMPLING_PRESETS,
    applyDirectorCommand,
    buildDirectorContext,
    createStoryState,
    formatRecentHistory,
    mergeRuntime,
    normalizeBible,
    normalizeState,
    parseModelJson,
    sanitizeBibleAgainstSource,
    sanitizeNarrative,
    shouldSummarize,
} from './lib/story-state.js';
import { loadAllPrompts } from './lib/prompt-loader.js';
import {
    DEFAULT_STYLE_PROFILE,
    analyzeStyleTendencies,
    normalizeStyleProfile,
} from './lib/style-manager.js';

const PROMPT_KEY = 'GALGAME_V2_DIRECTOR';
const SUMMARY_INTERVAL = 12;
const NO_THINK_PREFILL = '<think>\n\n</think>\n\n';
const JSON_PREFILL = `${NO_THINK_PREFILL}{`;
let prompts = null;
let runtimeBusy = false;
let developerMode = false;
let debugSnapshot = '';
let lastFocusedElement = null;
let draftStyleProfile = normalizeStyleProfile(DEFAULT_STYLE_PROFILE);

function currentState() {
    return normalizeState(getContext().chatMetadata?.[METADATA_KEY]);
}

function hasStory() {
    return Boolean(getContext().chatMetadata?.[METADATA_KEY]?.active);
}

function saveState(state) {
    const context = getContext();
    state.updatedAt = new Date().toISOString();
    context.chatMetadata[METADATA_KEY] = state;
    saveMetadataDebounced();
    refreshUi(state);
    injectDirectorContext();
}

function injectDirectorContext() {
    const context = getContext();
    const state = currentState();
    if (!prompts || !state.active) {
        context.setExtensionPrompt(PROMPT_KEY, '', extension_prompt_types.IN_PROMPT, 0);
        debugSnapshot = '';
        renderDebugger();
        return;
    }

    const prompt = buildDirectorContext(
        prompts.director,
        state,
        'SillyTavern 将在此 System 块之后提供最近聊天。',
        'SillyTavern Vectorization 在启用时自动提供。',
    );
    context.setExtensionPrompt(
        PROMPT_KEY,
        prompt,
        extension_prompt_types.IN_PROMPT,
        0,
        false,
        extension_prompt_roles.SYSTEM,
    );
    debugSnapshot = buildDebugSnapshot(prompt, state, context.chat);
    renderDebugger();
}

async function startStory(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const settingInput = form.querySelector('#galgame-setting');
    const setting = settingInput.value.trim();
    const error = form.querySelector('#galgame-setting-error');

    if (!setting) {
        error.textContent = '请先输入故事设定或大纲。';
        error.hidden = false;
        settingInput.setAttribute('aria-invalid', 'true');
        settingInput.focus();
        return;
    }

    error.hidden = true;
    settingInput.removeAttribute('aria-invalid');
    if (hasStory() && !window.confirm('当前聊天已有运行中的故事。要新建聊天并开始新故事吗？')) return;

    setStartBusy(true, '正在理解设定');
    try {
        await ensureChatReady();
        assertModelAvailable();
        await getContext().executeSlashCommandsWithOptions('/newchat');
        await waitForChatReady();

        const data = new FormData(form);
        const state = createStoryState({
            originalSetting: setting,
            mode: data.get('mode'),
            pacing: data.get('pacing'),
            samplingPreset: data.get('sampling'),
            assistSuggestions: data.get('assist') === 'on',
            userStoryRules: data.get('rules'),
            style: {
                enabled: true,
                preset: data.get('style') === 'custom' ? 'custom' : 'immersive-interactive',
                profile: draftStyleProfile,
                referenceSource: data.get('styleReference'),
            },
        });
        applySamplingPreset(state.samplingPreset);
        state.status = 'interpreting';
        saveState(state);

        const interpreted = await generateRaw({
            prompt: `${setting}\n\n/no_think`,
            systemPrompt: prompts.interpreter,
            responseLength: 1100,
            trimNames: false,
            prefill: JSON_PREFILL,
        });
        state.bible = sanitizeBibleAgainstSource(setting, parseModelJson(interpreted));
        state.status = 'opening';
        saveState(state);
        setStartBusy(true, '正在生成第一幕');

        await sendMessageAsUser(setting, '', null, true);
        const directorSystem = buildDirectorContext(prompts.director, state);
        const opening = sanitizeNarrative(await generateRaw({
            prompt: '这是首幕。建立一个具体时刻，让世界开始运行，并在玩家可以立即介入的位置停下。严格执行首幕玩家边界：正文不得用“你”“你的”或“玩家”描述任何行动、姿态、持有物、身体感受、注意、知识或想法，不得建立玩家旧识；用户说独自时不得引入现场人物、来电者或求助者。只呈现环境、设备、公开信息和非玩家角色主动发生的变化。\n\n/no_think',
            systemPrompt: directorSystem,
            responseLength: 900,
            trimNames: false,
            prefill: NO_THINK_PREFILL,
        }));

        await appendDirectorMessage(opening);
        state.active = true;
        state.paused = false;
        state.status = 'active';
        state.lastRuntimeMessageId = getContext().chat.length - 1;
        saveState(state);
        await updateRuntimeFromMessage(state.lastRuntimeMessageId, true);
        setFormStatus('故事已开始。');
        closeDialog('galgame-dialog');
    } catch (errorObject) {
        console.error('[GALGAME] 创建故事失败', errorObject);
        markModelUnavailable(errorObject);
    } finally {
        setStartBusy(false);
    }
}

async function ensureChatReady() {
    let context = getContext();
    if (!context.characters?.length) throw new Error('没有可用的 SillyTavern Character');
    const directorIndex = context.characters.findIndex(character => character?.name === 'GALGAME Director');
    const hasCurrentCharacter = context.characterId !== undefined && context.characterId !== null;
    if (directorIndex < 0 && hasCurrentCharacter) return;
    const targetIndex = directorIndex >= 0 ? directorIndex : 0;
    if (Number(context.characterId) !== targetIndex) await context.selectCharacterById(targetIndex);
    await waitForChatReady();
    context = getContext();
    if (context.characterId === undefined || context.characterId === null) throw new Error('无法打开 SillyTavern 聊天');
}

async function waitForChatReady(timeoutMs = 5000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const context = getContext();
        if (Array.isArray(context.chat) && context.chatId) return;
        await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw new Error('等待 SillyTavern 聊天超时');
}

function assertModelAvailable() {
    if (!online_status || online_status === 'no_connection' || online_status === 'offline') {
        throw new Error('本地模型不可用');
    }
}

async function appendDirectorMessage(text) {
    const context = getContext();
    const timestamp = new Date().toISOString();
    const message = {
        name: 'GALGAME Director',
        is_user: false,
        is_system: false,
        send_date: timestamp,
        mes: String(text).trim(),
        extra: { api: 'galgame', model: 'local', reasoning: '' },
        swipe_id: 0,
        swipes: [String(text).trim()],
        swipe_info: [{ send_date: timestamp, extra: { api: 'galgame', model: 'local', reasoning: '' } }],
    };
    context.chat.push(message);
    const messageId = context.chat.length - 1;
    await eventSource.emit(event_types.MESSAGE_RECEIVED, messageId, 'galgame');
    context.addOneMessage(message);
    await eventSource.emit(event_types.CHARACTER_MESSAGE_RENDERED, messageId, 'galgame');
    await context.saveChat();
}

async function onAssistantMessage(messageId) {
    if (runtimeBusy || !hasStory()) return;
    const context = getContext();
    const message = context.chat?.[messageId];
    const state = currentState();
    if (!message || message.is_user || message.is_system || Number(messageId) <= state.lastRuntimeMessageId) return;
    await updateRuntimeFromMessage(Number(messageId));
}

async function updateRuntimeFromMessage(messageId, isOpening = false) {
    if (runtimeBusy) return;
    runtimeBusy = true;
    let state = currentState();
    try {
        assertModelAvailable();
        applySamplingPreset(state.samplingPreset);
        const context = getContext();
        const message = context.chat?.[messageId];
        if (!message?.mes) return;
        const prompt = `${JSON.stringify({
            originalSetting: state.originalSetting,
            facts: state.bible.facts,
            currentRuntime: state.runtime,
            latestScene: message.mes,
            assistSuggestions: state.assistSuggestions,
        }, null, 2)}\n\n/no_think`;
        const rawUpdate = await generateRaw({
            prompt,
            systemPrompt: prompts['runtime-update'],
            responseLength: 650,
            trimNames: false,
            prefill: JSON_PREFILL,
        });
        state = currentState();
        state.runtime = mergeRuntime(state.runtime, parseModelJson(rawUpdate));
        state.recentStyleMemory = analyzeStyleTendencies(context.chat, 6);
        state.lastRuntimeMessageId = messageId;
        state.round += 1;
        state.paused = false;
        state.status = 'active';
        saveState(state);
        renderSuggestions(state.runtime.suggestions, state.assistSuggestions);

        if (!isOpening && shouldSummarize(state.round, SUMMARY_INTERVAL)) await refreshSummary();
    } catch (errorObject) {
        console.error('[GALGAME] Runtime Update 失败', errorObject);
        markModelUnavailable(errorObject);
    } finally {
        runtimeBusy = false;
    }
}

async function refreshSummary() {
    let state = currentState();
    applySamplingPreset(state.samplingPreset);
    const history = formatRecentHistory(getContext().chat, 30);
    const summary = await generateRaw({
        prompt: `${JSON.stringify({
            originalSetting: state.originalSetting,
            facts: state.bible.facts,
            runtime: state.runtime,
            previousSummary: state.summary,
            recentHistory: history,
        }, null, 2)}\n\n/no_think`,
        systemPrompt: prompts.summary,
        responseLength: 850,
        trimNames: false,
        prefill: NO_THINK_PREFILL,
    });
    state = currentState();
    state.summary = String(summary).trim();
    saveState(state);
}

function markModelUnavailable(errorObject) {
    const state = currentState();
    state.paused = true;
    state.status = 'paused';
    saveState(state);
    setFormStatus('本地模型不可用，故事已暂停。', true);
    if (window.toastr) toastr.error('本地模型不可用', '故事已暂停');
    if (errorObject) console.debug('[GALGAME] model error', errorObject);
}

function handleDirectorCommand(_args, rawText) {
    try {
        if (!hasStory()) throw new Error('当前聊天没有运行中的故事');
        const command = Array.isArray(rawText) ? rawText.join(' ') : String(rawText ?? '');
        const next = applyDirectorCommand(currentState(), command);
        saveState(next);
        if (window.toastr) toastr.success(command, '导演要求已更新');
        return '';
    } catch (errorObject) {
        if (window.toastr) toastr.error(errorObject.message, '/导演');
        return '';
    }
}

function registerDirectorCommand() {
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: '导演',
        aliases: ['director'],
        callback: handleDirectorCommand,
        helpString: '修改当前故事的运行要求，例如 <code>/导演 把节奏放慢</code>',
        unnamedArgumentList: [new SlashCommandArgument('导演要求', [ARGUMENT_TYPE.STRING], true, false, '')],
        returns: ARGUMENT_TYPE.STRING,
    }));
}

async function mountUi() {
    const response = await fetch(new URL('./panel.html', import.meta.url));
    if (!response.ok) throw new Error('GALGAME UI 加载失败');
    document.body.insertAdjacentHTML('beforeend', await response.text());

    document.querySelector('#galgame-launcher').addEventListener('click', () => openDialog('galgame-dialog'));
    document.querySelectorAll('[data-action="close"]').forEach(button => button.addEventListener('click', () => closeDialog('galgame-dialog')));
    document.querySelectorAll('[data-action="close-bible"]').forEach(button => button.addEventListener('click', () => closeDialog('galgame-bible-dialog')));
    document.querySelector('#galgame-create-form').addEventListener('submit', startStory);
    document.querySelector('#galgame-setting').addEventListener('input', onSettingInput);
    document.querySelector('#galgame-pacing').addEventListener('input', onPacingInput);
    document.querySelector('#galgame-style').addEventListener('change', onStylePresetChange);
    document.querySelector('[data-action="analyze-style"]').addEventListener('click', analyzeStyleReference);
    document.querySelectorAll('.galgame-tabs [data-tab]').forEach(button => button.addEventListener('click', () => selectTab(button.dataset.tab)));
    document.querySelector('[data-action="edit-bible"]').addEventListener('click', openBibleEditor);
    document.querySelector('[data-action="save-bible"]').addEventListener('click', saveBibleEditor);
    document.querySelector('[data-action="copy-debug"]').addEventListener('click', copyDebugger);
    document.querySelector('#galgame-developer-mode').addEventListener('change', event => {
        developerMode = event.currentTarget.checked;
        renderDebugger();
    });
    document.addEventListener('keydown', onGlobalKeydown);
    refreshUi(currentState());
    renderStyleProfilePreview();
}

function openDialog(id) {
    const dialog = document.getElementById(id);
    if (!dialog) return;
    lastFocusedElement = document.activeElement;
    dialog.hidden = false;
    document.body.classList.add('galgame-modal-open');
    requestAnimationFrame(() => dialog.querySelector('.galgame-sheet')?.focus());
}

function closeDialog(id) {
    const dialog = document.getElementById(id);
    if (!dialog) return;
    dialog.hidden = true;
    if (!document.querySelector('.galgame-dialog:not([hidden])')) document.body.classList.remove('galgame-modal-open');
    if (lastFocusedElement instanceof HTMLElement) lastFocusedElement.focus();
}

function onGlobalKeydown(event) {
    if (event.key !== 'Escape') return;
    if (!document.querySelector('#galgame-bible-dialog')?.hidden) closeDialog('galgame-bible-dialog');
    else if (!document.querySelector('#galgame-dialog')?.hidden) closeDialog('galgame-dialog');
}

function selectTab(tabName) {
    document.querySelectorAll('.galgame-tabs [data-tab]').forEach(button => {
        const active = button.dataset.tab === tabName;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.galgame-view[data-view]').forEach(view => {
        const active = view.dataset.view === tabName;
        view.classList.toggle('is-active', active);
        view.hidden = !active;
    });
    if (tabName === 'inspector') renderInspector(currentState());
    if (tabName === 'debugger') renderDebugger();
}

function onSettingInput(event) {
    const value = event.currentTarget.value;
    document.querySelector('#galgame-setting-count').textContent = new Intl.NumberFormat('zh-CN').format(value.length);
    if (value.trim()) {
        document.querySelector('#galgame-setting-error').hidden = true;
        event.currentTarget.removeAttribute('aria-invalid');
    }
}

function onPacingInput(event) {
    document.querySelector('#galgame-pacing-output').textContent = PACING_LABELS[event.currentTarget.value];
}

function onStylePresetChange(event) {
    if (event.currentTarget.value === 'immersive-interactive') {
        draftStyleProfile = normalizeStyleProfile(DEFAULT_STYLE_PROFILE);
        setStyleAnalysisStatus('');
    } else {
        draftStyleProfile = { ...draftStyleProfile, name: '自定义' };
    }
    renderStyleProfilePreview();
}

async function analyzeStyleReference() {
    const input = document.querySelector('#galgame-style-reference');
    const reference = input.value.trim();
    if (!reference) {
        setStyleAnalysisStatus('请先粘贴参考文本。', true);
        input.focus();
        return;
    }

    const button = document.querySelector('[data-action="analyze-style"]');
    const previousTemperature = kai_settings.temp;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.querySelector('.galgame-button-content').hidden = true;
    button.querySelector('.galgame-button-loading').hidden = false;
    setStyleAnalysisStatus('正在分析抽象写作特征…');
    try {
        assertModelAvailable();
        kai_settings.temp = 0.3;
        const raw = await generateRaw({
            prompt: `${reference}\n\n/no_think`,
            systemPrompt: prompts['style-analyzer'],
            responseLength: 420,
            trimNames: false,
            prefill: JSON_PREFILL,
        });
        draftStyleProfile = normalizeStyleProfile({ ...parseModelJson(raw), name: '自定义' });
        document.querySelector('#galgame-style').value = 'custom';
        renderStyleProfilePreview();
        setStyleAnalysisStatus('分析完成，已使用自定义文风。');
    } catch (errorObject) {
        console.error('[GALGAME] 文风分析失败', errorObject);
        setStyleAnalysisStatus(`分析失败：${errorObject.message}`, true);
    } finally {
        kai_settings.temp = previousTemperature;
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.querySelector('.galgame-button-content').hidden = false;
        button.querySelector('.galgame-button-loading').hidden = true;
    }
}

function renderStyleProfilePreview() {
    const preview = document.querySelector('#galgame-style-profile-preview');
    if (preview) preview.textContent = JSON.stringify(draftStyleProfile, null, 2);
}

function setStyleAnalysisStatus(message, isError = false) {
    const status = document.querySelector('#galgame-style-analysis-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('is-error', isError);
}

function setStartBusy(isBusy, message = '') {
    const button = document.querySelector('#galgame-start');
    if (!button) return;
    button.disabled = isBusy;
    button.querySelector('.galgame-button-content').hidden = isBusy;
    button.querySelector('.galgame-button-loading').hidden = !isBusy;
    if (message) {
        button.querySelector('.galgame-button-loading span').textContent = message;
        setFormStatus(message);
    }
}

function setFormStatus(message, isError = false) {
    const element = document.querySelector('#galgame-form-status');
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('is-error', isError);
}

function refreshUi(state) {
    renderStatus(state);
    renderInspector(state);
    renderSuggestions(state.runtime.suggestions, state.active && state.assistSuggestions);
    renderDebugger();
}

function renderStatus(state) {
    const element = document.querySelector('#galgame-runtime-status');
    if (!element) return;
    const status = state.paused ? 'paused' : state.active ? 'active' : ['interpreting', 'opening'].includes(state.status) ? 'busy' : 'idle';
    const labels = { idle: '尚未开始', busy: '正在建立世界', active: '故事运行中', paused: '故事已暂停' };
    element.dataset.status = status;
    element.querySelector('.galgame-status-text').textContent = labels[status];
}

function renderInspector(state) {
    const empty = document.querySelector('#galgame-inspector-empty');
    const content = document.querySelector('#galgame-inspector-content');
    if (!empty || !content) return;
    empty.hidden = state.active;
    content.hidden = !state.active;
    if (!state.active) return;

    const runtimeValues = {
        time: state.runtime.time || '未确定',
        location: state.runtime.location || '未确定',
        presentCharacters: formatList(state.runtime.presentCharacters, '暂无'),
    };
    Object.entries(runtimeValues).forEach(([key, value]) => {
        const node = document.querySelector(`[data-runtime="${key}"]`);
        if (node) node.textContent = value;
    });
    document.querySelector('#galgame-facts').textContent = JSON.stringify({
        originalSetting: state.originalSetting,
        ...state.bible.facts,
    }, null, 2);
    document.querySelector('#galgame-summary').textContent = state.summary || '暂无摘要';
    const threads = document.querySelector('#galgame-open-threads');
    threads.replaceChildren();
    const values = state.runtime.openThreads.length ? state.runtime.openThreads : ['暂无'];
    values.forEach(value => {
        const item = document.createElement('li');
        item.textContent = typeof value === 'string' ? value : JSON.stringify(value);
        threads.append(item);
    });
}

function openBibleEditor() {
    const editor = document.querySelector('#galgame-bible-editor');
    editor.value = JSON.stringify(currentState().bible, null, 2);
    document.querySelector('#galgame-bible-error').hidden = true;
    openDialog('galgame-bible-dialog');
    editor.focus();
}

function saveBibleEditor() {
    const editor = document.querySelector('#galgame-bible-editor');
    const error = document.querySelector('#galgame-bible-error');
    try {
        const state = currentState();
        state.bible = normalizeBible(parseModelJson(editor.value));
        saveState(state);
        error.hidden = true;
        closeDialog('galgame-bible-dialog');
        if (window.toastr) toastr.success('Story Bible 已保存');
    } catch (errorObject) {
        error.textContent = `无法保存：${errorObject.message}`;
        error.hidden = false;
        editor.focus();
    }
}

function renderDebugger() {
    const disabled = document.querySelector('#galgame-debug-disabled');
    const content = document.querySelector('#galgame-debug-content');
    const output = document.querySelector('#galgame-debug-output');
    if (!disabled || !content || !output) return;
    disabled.hidden = developerMode;
    content.hidden = !developerMode;
    if (developerMode) output.textContent = debugSnapshot || '尚未生成上下文';
}

async function copyDebugger() {
    if (!debugSnapshot) return;
    await navigator.clipboard.writeText(debugSnapshot);
    if (window.toastr) toastr.success('已复制本轮 Prompt');
}

function renderSuggestions(suggestions, visible) {
    let strip = document.querySelector('#galgame-suggestions');
    if (!visible || !suggestions?.length) {
        strip?.remove();
        return;
    }
    if (!strip) {
        strip = document.createElement('div');
        strip.id = 'galgame-suggestions';
        strip.className = 'galgame-suggestions';
        strip.setAttribute('aria-label', '辅助行动建议');
        const sendForm = document.querySelector('#send_form');
        if (sendForm) sendForm.insertAdjacentElement('beforebegin', strip);
        else document.body.append(strip);
    }
    strip.replaceChildren();
    suggestions.slice(0, 3).forEach(suggestion => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = suggestion;
        button.title = suggestion;
        button.addEventListener('click', () => {
            const input = document.querySelector('#send_textarea');
            if (!input) return;
            input.value = suggestion;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
        });
        strip.append(button);
    });
}

function buildDebugSnapshot(prompt, state, chat) {
    return [
        'STYLE PROFILE',
        JSON.stringify(state.style, null, 2),
        '\nRECENT STYLE MEMORY',
        JSON.stringify(state.recentStyleMemory, null, 2),
        '\nSAMPLING PARAMS',
        JSON.stringify(SAMPLING_PRESETS[state.samplingPreset], null, 2),
        '\n本轮 SYSTEM PROMPT',
        prompt,
        '\nRECENT CHAT (SillyTavern)',
        formatRecentHistory(chat, 24) || 'null',
    ].join('\n');
}

function formatList(values, fallback) {
    if (!Array.isArray(values) || !values.length) return fallback;
    return values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join('、');
}

function applySamplingPreset(name) {
    const preset = SAMPLING_PRESETS[name] ?? SAMPLING_PRESETS.balanced;
    Object.assign(kai_settings, {
        temp: preset.temperature,
        top_p: preset.topP,
        top_k: preset.topK,
        min_p: preset.minP,
        rep_pen: preset.repeatPenalty,
    });
    getContext().saveSettingsDebounced();
}

function configureQwenTemplates() {
    selectInstructPreset('ChatML', { quiet: true });
    selectContextPreset('ChatML', { quiet: true });
}

async function autoConnectLocalRuntime() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('galgame') !== '1') return;
    const mainApi = document.querySelector('#main_api');
    const apiUrl = document.querySelector('#api_url_text');
    if (mainApi && mainApi.value !== 'kobold') {
        mainApi.value = 'kobold';
        mainApi.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 150));
    }
    if (apiUrl) {
        apiUrl.value = 'http://127.0.0.1:5001/api';
        apiUrl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    kai_settings.api_server = 'http://127.0.0.1:5001/api';
    applySamplingPreset('balanced');
    await getStatusKobold();
    configureQwenTemplates();
    openDialog('galgame-dialog');
}

async function init() {
    try {
        prompts = await loadAllPrompts();
        await mountUi();
        registerDirectorCommand();
        eventSource.on(event_types.GENERATE_BEFORE_COMBINE_PROMPTS, injectDirectorContext);
        eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, onAssistantMessage);
        eventSource.on(event_types.CHAT_CHANGED, () => refreshUi(currentState()));
        eventSource.on(event_types.MESSAGE_DELETED, injectDirectorContext);
        eventSource.on(event_types.MESSAGE_EDITED, injectDirectorContext);
        injectDirectorContext();
        await autoConnectLocalRuntime();
        console.info('[GALGAME] V2.1 extension loaded');
    } catch (errorObject) {
        console.error('[GALGAME] 扩展启动失败', errorObject);
        if (window.toastr) toastr.error(errorObject.message, 'GALGAME');
    }
}

jQuery(init);
