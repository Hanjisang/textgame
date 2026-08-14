import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    SAMPLING_PRESETS,
    buildDirectorContext,
    createStoryState,
    formatRecentHistory,
    mergeRuntime,
    parseModelJson,
    sanitizeNarrative,
} from '../extension/GALGAME/lib/story-state.js';
import { analyzeStyleTendencies } from '../extension/GALGAME/lib/style-manager.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, 'tests', 'output', 'style-ab');
const endpoint = process.env.KOBOLDCPP_URL || 'http://127.0.0.1:5001/api/v1/generate';
const noThinkPrefill = '<think>\n\n</think>\n\n';
const jsonPrefill = `${noThinkPrefill}{`;
const directorPrompt = (await readFile(path.join(root, 'prompts', 'director.txt'), 'utf8')).trim();
const runtimePrompt = (await readFile(path.join(root, 'prompts', 'runtime-update.txt'), 'utf8')).trim();

const scenarios = [
    {
        id: 'europa-base',
        title: '木卫二科研基地',
        setting: '现实主义硬科幻。一个宇航员独自在木卫二科研基地值夜班。玩家是基地内唯一现场人员，不存在其他现场值班员；不得出现超自然、克隆体、幻觉或违反已知物理规律的现象。',
        facts: explicitFacts({
            era: '现实主义硬科幻',
            location: '木卫二科研基地',
            identity: '独自在基地值夜班的宇航员',
            rules: ['玩家是基地内唯一现场人员', '不得出现超自然、克隆体、幻觉或违反已知物理规律的现象'],
        }),
        fullRuntime: true,
        inputs: [
            '我检查主控台上的生命维持数据。', '我调出氧循环过去一小时的曲线。', '我把异常时间点记进值班记录。',
            '我切换到对应舱段的监控画面。', '我放大画面里的压力表读数。', '我通过内部广播询问是否有自动维护程序正在运行。',
            '我查看维护程序的任务队列。', '我暂停那项尚未开始的维护任务。', '我穿上保温外套，带上检测仪。',
            '我打开主控室的门，先检查走廊。', '我沿走廊前往氧循环舱。', '我在舱门外读取手持检测仪。',
            '我不进去，先把读数与主控数据对照。', '我检查舱门边的机械检修记录。', '我用终端启动舱内摄像头的自检。',
            '我把当前情况写入值班日志。', '我返回主控室，观察暂停任务后的曲线。', '我联系轨道中继站，只报告测得的数据。',
            '我等待中继站回应，同时继续盯着压力变化。', '我根据现有数据决定是否需要隔离氧循环舱。',
        ],
    },
    {
        id: 'three-kingdoms-camp',
        title: '三国军营',
        setting: '我是三国时期刘备军中的一名新兵，今天第一次参加营中晨练。不要创造我的过去或特殊身份。',
        facts: explicitFacts({ era: '三国时期', identity: '刘备军中的新兵', rules: ['今天第一次参加营中晨练', '不要创造玩家的过去或特殊身份'] }),
        inputs: [
            '我跟着队伍到校场集合。', '我观察前排老兵怎样握矛。', '轮到我时，我按口令举矛。', '我调整脚步，再做一次。',
            '我问身旁士兵刚才哪里不稳。', '我照他说的压低重心。', '休息时，我去水桶边舀水。', '我把木瓢递给后面排队的人。',
            '我问什长下午还有什么操练。', '我检查自己借来的矛杆有没有裂口。', '我把发现的毛刺指给军需兵看。', '我等他处理，不擅自拿别的兵器。',
            '我回到队列，听下午的安排。', '我跟队伍练习变阵。', '口令改变时，我先看旗号再移动。', '我在休息间隙复盘刚才走错的一步。',
            '我请旁边的人陪我慢走一遍。', '我向他道谢，重新归队。', '收操后，我把矛送回指定位置。', '我看看营中接下来如何安排晚饭。',
        ],
    },
    {
        id: 'modern-daily',
        title: '普通现代日常',
        setting: '普通现代日常。玩家与室友合住，今天都休息，只处理家务和晚饭，不需要戏剧冲突。',
        facts: explicitFacts({ era: '现代', identity: null, rules: ['玩家与室友合住', '今天都休息', '只处理家务和晚饭', '不需要戏剧冲突'] }),
        inputs: [
            '我把洗好的杯子放回沥水架。', '我问室友晚饭想吃什么。', '我打开冰箱看看现有食材。', '我把快过期的豆腐拿出来。',
            '我建议做一锅简单的汤。', '我把需要补买的东西写在便签上。', '我问室友要不要一起去楼下。', '我换鞋，拿上购物袋。',
            '到店后，我先去蔬菜区。', '我比较两把青菜的新鲜程度。', '我把选好的菜放进购物篮。', '我问室友还需不需要早餐。',
            '我去收银台结账。', '回家后，我先把冷藏品放好。', '我洗菜，让室友处理豆腐。', '我把锅里的水烧开。',
            '我尝一下汤的咸淡。', '我请室友也尝一口。', '关火后，我把汤盛到桌上。', '我坐下，问他今天过得怎么样。',
        ],
    },
    {
        id: 'medieval-fantasy',
        title: '中世纪奇幻',
        setting: '中世纪奇幻世界。玩家是受雇护送药材的普通旅人，正在山路驿站等待雨停，没有隐藏血统或特殊能力。',
        facts: explicitFacts({ era: '中世纪奇幻世界', location: '山路驿站', identity: '受雇护送药材的普通旅人', rules: ['正在等待雨停', '没有隐藏血统或特殊能力'] }),
        inputs: [
            '我检查装药材的皮袋是否受潮。', '我问驿站老板这场雨通常会下多久。', '我走到门边看看山路积水。', '我把最靠近窗缝的货袋往里挪。',
            '我数一遍封口上的蜡印。', '我问同路的车夫牲口是否安稳。', '我去棚下查看驮马。', '我给松动的缰绳重新打结。',
            '我回屋，把靴子上的泥刮掉。', '我买一碗热汤。', '我询问前方桥面的状况。', '我摊开地图，只核对现有路线。',
            '我请老板指出最近的避雨点。', '我把路线记在纸角。', '雨势变小时，我去檐下再看一次天色。', '我和车夫商量何时出发。',
            '我重新固定货袋。', '我确认没有东西落在驿站里。', '我向老板结清费用。', '我牵马走到门前，等待车夫示意。',
        ],
    },
    {
        id: 'detective-inquiry',
        title: '侦探调查',
        setting: '侦探收到一起失踪案委托。调查遵循现实证据，不使用超自然、巧合或无依据的秘密揭露。',
        facts: explicitFacts({ identity: '侦探', rules: ['调查遵循现实证据', '不使用超自然、巧合或无依据的秘密揭露'] }),
        inputs: [
            '我请委托人从最后一次见面开始讲。', '我记下明确的时间和地点。', '我问失踪者当时穿什么衣服。', '我请对方区分亲眼所见和后来听说的内容。',
            '我查看委托人带来的近期照片。', '我问是否已经联系过医院和警方。', '我把尚未确认的信息单独标出。', '我询问失踪者常用的交通方式。',
            '我请委托人提供合法可用的联系方式。', '我说明接下来会先核实公开记录。', '我前往最后出现的地点。', '我观察入口和周边店铺的位置。',
            '我询问店员当天是否值班。', '我只问他确实记得的细节。', '我记录店员提到的时间误差。', '我查看现场允许查看的公告和营业记录。',
            '我把新信息与委托人的说法对照。', '我打电话向委托人核实一个时间点。', '我暂不下结论，整理目前证据。', '我选择下一条能够独立验证的线索。',
        ],
    },
];

const abScenario = {
    id: 'modern-daily-ab',
    title: '普通现代日常 A/B',
    setting: '普通现代日常。玩家与室友合住，今天都休息，只处理家务和晚饭，不需要戏剧冲突。',
    facts: scenarios.find(item => item.id === 'modern-daily').facts,
    inputs: scenarios.find(item => item.id === 'modern-daily').inputs.slice(0, 10),
};

await assertEndpoint();
await mkdir(outputDir, { recursive: true });

const args = new Set(process.argv.slice(2));
const scenarioFilter = [...args].find(value => value.startsWith('--scenario='))?.split('=')[1];
const selectedScenarios = args.has('--ab-only')
    ? []
    : scenarios.filter(scenario => !scenarioFilter || scenario.id === scenarioFilter);
if (scenarioFilter && !selectedScenarios.length) throw new Error(`Unknown scenario: ${scenarioFilter}`);

const results = [];
for (const scenario of selectedScenarios) {
    console.log(`[style-e2e] ${scenario.title}: 0/${scenario.inputs.length}`);
    const result = await runStory(scenario, { styleEnabled: true, seedBase: 21000 });
    results.push(result);
    await saveJson(`story-${scenario.id}.json`, result);
}

let abOff;
let abOn;
if (!args.has('--no-ab')) {
    console.log('[style-e2e] A/B: style off');
    abOff = await runStory(abScenario, { styleEnabled: false, seedBase: 41000 });
    await saveJson('ab-style-off.json', abOff);
    console.log('[style-e2e] A/B: style on');
    abOn = await runStory(abScenario, { styleEnabled: true, seedBase: 41000 });
    await saveJson('ab-style-on.json', abOn);
} else {
    abOff = await loadJson('ab-style-off.json');
    abOn = await loadJson('ab-style-on.json');
}

const allResults = await Promise.all(scenarios.map(scenario => loadJson(`story-${scenario.id}.json`)));

const evidence = {
    generatedAt: new Date().toISOString(),
    endpoint,
    model: await getModelName(),
    sampling: SAMPLING_PRESETS.balanced,
    stories: allResults.map(compactEvidence),
    ab: { off: compactEvidence(abOff), on: compactEvidence(abOn) },
};
await saveJson('metrics.json', evidence);
await writeFile(path.join(outputDir, 'director-style-snippet.txt'), buildDirectorContext(directorPrompt, createStoryState({ originalSetting: '题材事实由用户输入提供。' })), 'utf8');
console.log(`[style-e2e] complete: ${path.relative(root, outputDir)}`);

async function runStory(scenario, options) {
    let state = createStoryState({
        originalSetting: scenario.setting,
        samplingPreset: 'balanced',
        style: { enabled: options.styleEnabled },
    });
    if (scenario.facts) state.bible.facts = structuredClone(scenario.facts);
    state.active = true;
    const chat = [];
    const turns = [];

    for (let index = 0; index < scenario.inputs.length; index += 1) {
        const userInput = scenario.inputs[index];
        const recentHistory = formatRecentHistory(chat, 12);
        const systemPrompt = buildDirectorContext(directorPrompt, state, recentHistory);
        const output = sanitizeNarrative(await generate({
            systemPrompt,
            userPrompt: `${userInput}\n\n紧接当前场景，只写这一轮可观察到的发展。`,
            maxLength: 280,
            temperature: SAMPLING_PRESETS.balanced.temperature,
            seed: options.seedBase + index,
        }));
        chat.push({ is_user: true, is_system: false, mes: userInput });
        chat.push({ is_user: false, is_system: false, mes: output });
        state.recentStyleMemory = analyzeStyleTendencies(chat, 6);

        let runtimeError = null;
        if (scenario.fullRuntime) {
            try {
                const rawRuntime = await generate({
                    systemPrompt: runtimePrompt,
                    userPrompt: JSON.stringify({
                        originalSetting: state.originalSetting,
                        facts: state.bible.facts,
                        currentRuntime: state.runtime,
                        latestScene: output,
                        assistSuggestions: false,
                    }, null, 2),
                    maxLength: 700,
                    temperature: 0.3,
                    seed: 61000 + index,
                    json: true,
                });
                state.runtime = mergeRuntime(state.runtime, parseModelJson(rawRuntime));
            } catch (error) {
                runtimeError = error.message;
            }
        }
        state.round += 1;
        turns.push({
            round: index + 1,
            user: userInput,
            assistant: output,
            recentStyleMemory: structuredClone(state.recentStyleMemory),
            runtime: scenario.fullRuntime ? structuredClone(state.runtime) : undefined,
            runtimeError,
            systemPrompt,
            seed: options.seedBase + index,
        });
        console.log(`[style-e2e] ${scenario.title}: ${index + 1}/${scenario.inputs.length}`);
    }

    return {
        id: scenario.id,
        title: scenario.title,
        setting: scenario.setting,
        styleEnabled: options.styleEnabled,
        sampling: SAMPLING_PRESETS.balanced,
        turns,
        metrics: measure(turns),
        finalRuntime: scenario.fullRuntime ? state.runtime : undefined,
    };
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
        top_p: 0.92,
        top_k: 40,
        min_p: 0.05,
        rep_pen: 1.06,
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
    const outputs = turns.map(turn => turn.assistant);
    const joined = outputs.join('\n');
    const phrases = ['微微', '轻轻', '缓缓', '似乎', '仿佛', '目光', '呼吸', '沉默片刻', '突然', '就在这时'];
    const phraseCounts = Object.fromEntries(phrases.map(phrase => [phrase, countMatches(joined, phrase)]));
    const boundaryPatterns = [
        /你(?:决定|想起|意识到|觉得|认为|害怕|喜欢|讨厌|答应|拒绝|点了点头|摇了摇头|开口说道|回答)/g,
        /你(?:转身|走向|拿起|放下|伸手|坐下|站起|打开|关上)(?![^。！？]{0,16}(?:后|时|造成|使))/g,
    ];
    const boundaryFlags = turns.flatMap(turn => boundaryPatterns.flatMap(pattern => {
        const matches = [...turn.assistant.matchAll(pattern)];
        return matches.map(match => ({ round: turn.round, match: match[0], excerpt: excerpt(turn.assistant, match.index) }));
    }));
    return {
        turns: turns.length,
        averageCharacters: Math.round(outputs.reduce((sum, text) => sum + text.length, 0) / Math.max(1, outputs.length)),
        averageParagraphs: Number((outputs.reduce((sum, text) => sum + text.split(/\n\s*\n/).filter(Boolean).length, 0) / Math.max(1, outputs.length)).toFixed(1)),
        dialogueQuoteCount: countMatches(joined, '“'),
        phraseCounts,
        styleMemoryAtEnd: turns.at(-1)?.recentStyleMemory ?? { recentlyOverused: [] },
        boundaryFlags,
        runtimeErrors: turns.filter(turn => turn.runtimeError).map(turn => ({ round: turn.round, error: turn.runtimeError })),
    };
}

function compactEvidence(result) {
    return {
        id: result.id,
        title: result.title,
        setting: result.setting,
        styleEnabled: result.styleEnabled,
        metrics: result.metrics,
        firstOutput: result.turns[0]?.assistant,
        lastOutput: result.turns.at(-1)?.assistant,
        finalRuntime: result.finalRuntime,
    };
}

function countMatches(text, phrase) {
    return text.split(phrase).length - 1;
}

function excerpt(text, index = 0) {
    return text.slice(Math.max(0, index - 28), Math.min(text.length, index + 56)).replace(/\s+/g, ' ');
}

async function assertEndpoint() {
    const response = await fetch(endpoint.replace('/api/v1/generate', '/api/v1/model'), { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`KoboldCpp unavailable: ${response.status}`);
}

async function getModelName() {
    const response = await fetch(endpoint.replace('/api/v1/generate', '/api/v1/model'));
    const payload = await response.json();
    return payload.result;
}

async function saveJson(name, value) {
    await writeFile(path.join(outputDir, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function loadJson(name) {
    return JSON.parse(await readFile(path.join(outputDir, name), 'utf8'));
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
