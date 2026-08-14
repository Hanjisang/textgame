const promptCache = new Map();

export async function loadPrompt(name) {
    if (promptCache.has(name)) return promptCache.get(name);
    const url = new URL(`../prompts/${name}.txt`, import.meta.url);
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Prompt 加载失败: ${name}`);
    const prompt = (await response.text()).trim();
    if (!prompt) throw new Error(`Prompt 内容为空: ${name}`);
    promptCache.set(name, prompt);
    return prompt;
}

export async function loadAllPrompts() {
    const names = ['interpreter', 'director', 'runtime-update', 'summary', 'style-analyzer'];
    const values = await Promise.all(names.map(loadPrompt));
    return Object.fromEntries(names.map((name, index) => [name, values[index]]));
}
