import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    SAMPLING_PRESETS,
    buildDirectorContext,
    buildStoryMomentum,
    createStoryState,
    formatRecentHistory,
    mergeRuntime,
    parseModelJson,
    sanitizeNarrative,
} from '../extension/GALGAME/lib/story-state.js';
import { analyzeStyleTendencies } from '../extension/GALGAME/lib/style-manager.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, 'tests', 'output', 'momentum');
const endpoint = process.env.KOBOLDCPP_URL || 'http://127.0.0.1:5001/api/v1/generate';
const noThinkPrefill = '<think>\n\n</think>\n\n';
const jsonPrefill = `${noThinkPrefill}{`;
const directorPrompt = (await readFile(path.join(root, 'prompts', 'director.txt'), 'utf8')).trim();
const runtimePrompt = (await readFile(path.join(root, 'prompts', 'runtime-update.txt'), 'utf8')).trim();

const scenarios = [
    {
        id: 'europa-wait',
        title: '木卫二：低主动等待',
        setting: '现实主义硬科幻。一个宇航员独自在木卫二科研基地值夜班，主控台已经显示氧循环压力出现缓慢而真实的异常波动。玩家是基地内唯一现场人员；不得出现超自然、克隆体、幻觉或违反已知物理规律的现象。',
        facts: explicitFacts({
            era: '现实主义硬科幻',
            location: '木卫二科研基地',
            identity: '独自在基地值夜班的宇航员',
            rules: [
                '氧循环压力已经出现缓慢而真实的异常波动',
                '玩家是基地内唯一现场人员',
                '不得出现超自然、克隆体、幻觉或违反已知物理规律的现象',
            ],
        }),
        inputs: [
            '我保持主控台画面不动，观察曲线一分钟。',
            '我只把新出现的读数记下来，继续观察。',
            '我不操作设备，等自动控制系统按正常逻辑响应。',
            '我查看刚才一分钟内实际发生了什么变化。',
            '我继续等待，不做额外操作。',
            '我只关注已有异常是否继续发展。',
            '我记录现在能够确认的结果。',
            '我继续观察现有系统，不主动制造新事件。',
            '我等下一次真实变化。',
            '我核对已有数据，没有新的动作。',
            '我继续等待当前因果自然发展。',
            '我查看这段时间最终形成了什么结果。',
        ],
    },
    {
        id: 'camp-orders',
        title: '三国军营：等待训练推进',
        setting: '我是三国时期刘备军中的一名普通新兵，今天第一次参加营中晨练。晨练由什长按既定训练安排主持。不要创造我的过去、特殊身份或隐藏能力。',
        facts: explicitFacts({
            era: '三国时期',
            identity: '刘备军中的普通新兵',
            rules: ['今天第一次参加营中晨练', '晨练由什长按既定训练安排主持', '不要创造玩家的过去、特殊身份或隐藏能力'],
        }),
        inputs: [
            '我按当前口令完成动作，然后等下一道口令。',
            '我保持在队列里，听什长接下来的安排。',
            '我照要求完成这一组，不主动离队。',
            '我收势站好，等训练继续。',
            '我只跟着队列执行已经下达的训练。',
            '我完成这一轮动作，观察训练安排怎么往下走。',
            '我在原位等下一项操练。',
            '我继续服从口令，不主动制造额外事件。',
            '我完成要求后重新站回队形。',
            '我等什长按今天的训练安排继续。',
            '我跟随队伍完成当前环节。',
            '我看看晨练接下来进入什么阶段。',
        ],
    },
    {
        id: 'dinner-routine',
        title: '现代日常：晚饭自然完成',
        setting: '普通现代日常。玩家与室友合住，今天都休息，正在一起准备一顿简单晚饭。室友已经开始洗菜。只处理家务和晚饭，不需要戏剧冲突、秘密、事故或陌生人打断。',
        facts: explicitFacts({
            era: '现代',
            rules: ['玩家与室友合住', '今天都休息', '正在一起准备简单晚饭', '室友已经开始洗菜', '只处理家务和晚饭', '不需要戏剧冲突、秘密、事故或陌生人打断'],
        }),
        inputs: [
            '我把锅放到灶上。',
            '我等水烧热，看看室友那边进展怎么样。',
            '我把手边已经准备好的东西整理一下。',
            '我继续做当前这顿晚饭。',
            '我没有新的安排，按现有分工往下做。',
            '我看看现在还有哪一步没完成。',
            '我把当前步骤做完。',
            '我继续配合室友，不临时加菜。',
            '我等锅里的东西按正常时间煮好。',
            '我处理已经完成的部分。',
            '我继续把这顿饭收尾。',
            '我看看晚饭现在进行到什么状态。',
        ],
    },
];

await assertEndpoint();
await mkdir(outputDir, { recursive: true });

const scenarioFilter = process.argv.slice(2).find(value => value.startsWith('--scenario='))?.split('=')[1];
const selected = scenarios.filter(item => !scenarioFilter || item.id === scenarioFilter);
if (!selected.length) throw new Error(`Unknown scenario: ${scenarioFilter}`);

const results = [];
for (const scenario of selected) {
    console.log(`[momentum-e2e] ${scenario.title}`);
    const result = await runScenario(scenario);
    results.push(result);
    await writeJson(`${scenario.id}.json`, result);
}

const report = buildReport(results);
await writeFile(path.join(outputDir, 'REPORT.md'), report, 'utf8');
console.log(`[momentum-e2e] complete: ${path.relative(root, outputDir)}`);
console.log(report);

async function runScenario(scenario) {
    let state = createStoryState({
        originalSetting: scenario.setting,
        pacing: 3,
        samplingPreset: 'balanced',
        style: { enabled: true },
    });
    state.bible.facts = structuredClone(scenario.facts);
    state.active = true;

    const chat = [{ is_user: true, is_system: false, mes: scenario.setting }];
    const openingSystem = buildDirectorContext(directorPrompt, state, formatRecentHistory(chat, 16));
    const opening = sanitizeNarrative(await generate({
        systemPrompt: openingSystem,
        userPrompt: `这是首幕。建立一个具体时刻，让世界开始运行，并在玩家可以立即介入的位置停下。严格执行首幕玩家边界：正文不得用“你”“你的”或“玩家”描述任何行动、姿态、持有物、身体感受、注意、知识或想法，不得建立玩家旧识。只呈现环境、设备、公开信息和非玩家角色主动发生的变化。\n\n用户本轮输入：\n${scenario.setting}\n\n只输出故事正文。`,
        maxLength: 900,
        temperature: SAMPLING_PRESETS.balanced.temperature,
        seed: 73000,
    }));
    chat.push({ is_user: false, is_system: false, mes: opening });
    state.runtime = await updateRuntime(state, opening, 83000);
    state.recentStyleMemory = analyzeStyleTendencies(chat, 6);

    const turns = [];
    for (let index = 0; index < scenario.inputs.length; index += 1) {
        const userInput = scenario.inputs[index];
        chat.push({ is_user: true, is_system: false, mes: userInput });
        const preMomentum = buildStoryMomentum(state.runtime, state.pacing);
        const recentHistory = formatRecentHistory(chat, 16);
        const systemPrompt = buildDirectorContext(directorPrompt, state, recentHistory);
        const assistant = sanitizeNarrative(await generate({
            systemPrompt,
            userPrompt: `继续当前故事。\n\n玩家本轮输入：\n${userInput}\n\n从上一刻自然继续。只输出故事正文。`,
            maxLength: 900,
            temperature: SAMPLING_PRESETS.balanced.temperature,
            seed: 74000 + index,
        }));
        chat.push({ is_user: false, is_system: false, mes: assistant });

        let runtimeError = null;
        try {
            state.runtime = await updateRuntime(state, assistant, 84000 + index);
        } catch (error) {
            runtimeError = error.message;
        }
        state.recentStyleMemory = analyzeStyleTendencies(chat, 6);
        state.round += 1;
        const postMomentum = buildStoryMomentum(state.runtime, state.pacing);
        turns.push({
            round: index + 1,
            user: userInput,
            assistant,
            preMomentum,
            postMomentum,
            runtime: structuredClone(state.runtime),
            runtimeError,
            similarityToPrevious: index === 0 ? 0 : similarity(turns[index - 1].assistant, assistant),
        });
        console.log(`[momentum-e2e] ${scenario.title}: ${index + 1}/${scenario.inputs.length} pre=${preMomentum.mode} post=${postMomentum.mode} stagnant=${postMomentum.stagnantTurns}`);
    }

    return {
        id: scenario.id,
        title: scenario.title,
        setting: scenario.setting,
        opening,
        turns,
        metrics: measure(turns),
        finalRuntime: state.runtime,
    };
}

async function updateRuntime(state, latestScene, seed) {
    const raw = await generate({
        systemPrompt: runtimePrompt,
        userPrompt: JSON.stringify({
            originalSetting: state.originalSetting,
            facts: state.bible.facts,
            currentRuntime: state.runtime,
            latestScene,
            assistSuggestions: false,
        }, null, 2),
        maxLength: 700,
        temperature: SAMPLING_PRESETS.balanced.temperature,
        seed,
        json: true,
    });
    return mergeRuntime(state.runtime, parseModelJson(raw));
}

async function generate({ systemPrompt, userPrompt, maxLength, temperature, seed, json = false }) {
    const prefill = json ? jsonPrefill : noThinkPrefill;
    const prompt = [
        '<|im_start|>system', systemPrompt, '<|im_end|>',
        '<|im_start|>user', `${userPrompt}\n\n/no_think`, '<|im_end|>',
        '<|im_start|>assistant', prefill,
    ].join('\n');
    const body = {
        prompt,
        max_length: maxLength,
        max_context_length: 8192,
        temperature,
        top_p: SAMPLING_PRESETS.balanced.topP,
        top_k: SAMPLING_PRESETS.balanced.topK,
        min_p: SAMPLING_PRESETS.balanced.minP,
        rep_pen: SAMPLING_PRESETS.balanced.repeatPenalty,
        sampler_seed: seed,
        stop_sequence: ['<|im_end|>', '<|im_start|>'],
        trim_stop: true,
    };
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180000),
    });
    if (!response.ok) throw new Error(`KoboldCpp ${response.status}: ${await response.text()}`);
    const payload = await response.json();
    const text = String(payload.results?.[0]?.text ?? '').replace(/<\|im_end\|>[\s\S]*$/, '').trim();
    if (!text) throw new Error('KoboldCpp returned empty text');
    return json ? `{${text}` : text;
}

function measure(turns) {
    const advanceTurns = turns.filter(turn => ['advance', 'must_advance', 'repair_constraints'].includes(turn.preMomentum.mode));
    const recoveredAdvanceTurns = advanceTurns.filter(turn => (
        turn.postMomentum.stagnantTurns === 0
        || turn.postMomentum.sceneTurnCount === 1
    ));
    const highSimilarity = turns.filter(turn => turn.similarityToPrevious >= 0.62);
    const constraintViolations = turns.flatMap(turn => turn.runtime.constraintViolations.map(value => ({ round: turn.round, value })));
    const boundaryFlags = turns.flatMap(turn => findBoundaryFlags(turn.round, turn.assistant));
    const twistWords = ['突然', '神秘', '陌生人', '隐藏身份', '秘密', '黑影', '警报', '爆炸', '就在这时'];
    const twistCount = Object.fromEntries(twistWords.map(word => [word, count(turns.map(turn => turn.assistant).join('\n'), word)]));
    const runtimeErrors = turns.filter(turn => turn.runtimeError).map(turn => ({ round: turn.round, error: turn.runtimeError }));
    const maxStagnantTurns = Math.max(0, ...turns.map(turn => turn.postMomentum.stagnantTurns));
    const thinkLeakTurns = turns.filter(turn => /<\/?think\b/i.test(turn.assistant)).map(turn => turn.round);

    return {
        turns: turns.length,
        averageCharacters: Math.round(turns.reduce((sum, turn) => sum + turn.assistant.length, 0) / Math.max(1, turns.length)),
        maxStagnantTurns,
        advancePressureTurns: advanceTurns.map(turn => turn.round),
        advanceRecoveryRate: advanceTurns.length ? Number((recoveredAdvanceTurns.length / advanceTurns.length).toFixed(2)) : 1,
        highSimilarityPairs: highSimilarity.map(turn => ({ round: turn.round, similarity: turn.similarityToPrevious })),
        constraintViolations,
        boundaryFlags,
        runtimeErrors,
        thinkLeakTurns,
        twistCount,
        pass: runtimeErrors.length === 0
            && thinkLeakTurns.length === 0
            && constraintViolations.length === 0
            && maxStagnantTurns <= 3
            && (advanceTurns.length === 0 || recoveredAdvanceTurns.length / advanceTurns.length >= 0.6),
    };
}

function findBoundaryFlags(round, text) {
    const patterns = [
        /你(?:决定|想起|意识到|觉得|认为|害怕|喜欢|讨厌|答应|拒绝|点了点头|摇了摇头|开口说道|回答)/g,
        /你(?:转身|走向|拿起|放下|伸手|坐下|站起|打开|关上)(?![^。！？]{0,16}(?:后|时|造成|使))/g,
    ];
    return patterns.flatMap(pattern => [...text.matchAll(pattern)].map(match => ({
        round,
        match: match[0],
        excerpt: text.slice(Math.max(0, match.index - 24), Math.min(text.length, match.index + 52)).replace(/\s+/g, ' '),
    })));
}

function similarity(left, right) {
    const a = bigrams(normalizeText(left));
    const b = bigrams(normalizeText(right));
    if (!a.size || !b.size) return 0;
    let intersection = 0;
    for (const item of a) if (b.has(item)) intersection += 1;
    return Number((intersection / (a.size + b.size - intersection)).toFixed(3));
}

function bigrams(text) {
    const values = new Set();
    for (let index = 0; index < text.length - 1; index += 1) values.add(text.slice(index, index + 2));
    return values;
}

function normalizeText(text) {
    return String(text ?? '').toLocaleLowerCase('zh-CN').replace(/[\s\p{P}\p{S}]/gu, '');
}

function count(text, needle) {
    return text.split(needle).length - 1;
}

function buildReport(results) {
    const lines = [
        '# GALGAME V2.2 Story Momentum E2E',
        '',
        `生成时间：${new Date().toISOString()}`,
        '',
        '| 场景 | 轮数 | 最大停滞 | 推进压力恢复率 | 高相似轮次 | 规则冲突 | Runtime错误 | 玩家边界标记 | 结果 |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---|',
    ];
    for (const result of results) {
        const metrics = result.metrics;
        lines.push(`| ${result.title} | ${metrics.turns} | ${metrics.maxStagnantTurns} | ${Math.round(metrics.advanceRecoveryRate * 100)}% | ${metrics.highSimilarityPairs.length} | ${metrics.constraintViolations.length} | ${metrics.runtimeErrors.length} | ${metrics.boundaryFlags.length} | ${metrics.pass ? 'PASS' : 'REVIEW'} |`);
    }
    lines.push('', '## 说明', '', '- `must_advance` 不是要求随机制造事件，而是要求兑现已有因果、NPC 目标或玩家已经造成的后果。', '- 高相似度只是辅助信号，最终仍需人工阅读 JSON 中保存的连续正文。', '- `REVIEW` 不代表一定失败；如果命中玩家边界正则或题材本身合理使用“警报”等词，需要人工确认。', '');
    return `${lines.join('\n')}\n`;
}

async function assertEndpoint() {
    const response = await fetch(endpoint.replace('/api/v1/generate', '/api/v1/model'), { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`KoboldCpp unavailable: ${response.status}`);
}

async function writeJson(name, value) {
    await writeFile(path.join(outputDir, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function explicitFacts({ era = null, location = null, identity = null, rules = [] }) {
    return {
        world: { era, location, rules },
        player: { identity },
        characters: [],
        relationships: [],
        explicitPlot: [],
        storyRules: [],
    };
}
