# GALGAME V2.2

GALGAME V2 是一个运行在 SillyTavern 内的本地 AI 互动故事扩展。程序保持事实、记忆、上下文与规则，故事内容由本地模型生成。

V2.2 增加 Story Momentum：Runtime 会记录当前场景目标、阶段、持续轮数、连续无实质推进轮数、活跃因果线和已确认的 NPC 目标。Director 不再把玩家当作唯一剧情发动机；当场景开始原地重复时，只允许从既有因果、NPC 目标或玩家已经造成的后果中推进、解决或自然转场，不靠随机秘密、陌生人、事故或反转制造“剧情感”。

## 启动

双击 `GALGAME.bat`。首次启动会自动：

1. 下载 SillyTavern 与 KoboldCpp。
2. 安装 GALGAME Extension、Prompt、采样预设和 Director Character。
3. 检测 GPU，加载项目根目录或 `models/` 中的 GGUF 模型。
4. 启动 KoboldCpp 和 SillyTavern，打开 GALGAME 面板。

GGUF 模型不包含在 Git 仓库中。请将模型放入项目根目录或 `models/` 目录，启动器会自动选择体积最大的 GGUF 文件。

## 使用

在“创建故事”中输入一句设定、详细设定或剧情大纲，选择发展模式和节奏，然后点击“开始故事”。

“文风”默认使用“沉浸互动”。高级设置可粘贴一段参考文本，由本地模型只提取抽象写作特征；文风配置和最近表达倾向保存在当前 Chat Metadata，不会改写已经生成的正文。

聊天中可以使用：

```text
/导演 把节奏放慢
/导演 不要加入新人物
/导演 推进到第二天
```

“故事信息”只显示已确定事实、当前状态、摘要和已公开的未解决事件。高级用户可以直接编辑 Story Bible，开发者模式可查看本轮 Prompt 组装结果。

## Story Momentum

V2.2 的推进逻辑不要求“每轮发生大事件”。有效推进包括：玩家行为得到实际结果、已有因果向前发展、新信息被确认、NPC 为已确认目标采取行动、已有原因产生后果、问题得到部分解决或场景自然转入下一阶段。

Runtime 中：

- `scene.turnCount`：当前场景已经持续的 Runtime 回合数。
- `scene.stagnantTurns`：连续没有实质状态变化的回合数。
- `scene.mustAdvance`：连续停滞达到阈值后开启。
- `activeThreads`：当前真正处于运动中的公开因果线。
- `npcIntentions`：文本已经能够确认的 NPC 当前目标，不用于创造隐藏动机。
- `constraintViolations`：最新正文若与用户硬约束直接冲突，用于阻止下一轮继续强化错误内容。

用户原始设定中的明确事实、禁止、Story Facts 和明确导演规则属于 Hard Constraints，优先级高于冲突的 Runtime 或既往助手文本。

## 手机访问

电脑与手机连接同一个 Wi-Fi 后，双击 `GALGAME.bat`。启动窗口会显示当前的手机访问地址，例如：

```text
http://192.168.0.103:8000/?galgame=1
```

安装脚本会启用 SillyTavern 局域网监听和私网白名单；Windows 防火墙规则只允许本地子网访问端口 `8000`。KoboldCpp 仍只监听电脑本机的 `127.0.0.1:5001`。

## 数据与错误

- 故事状态保存在当前 SillyTavern Chat Metadata。
- 聊天、摘要、向量记忆和用户数据仍由 SillyTavern 管理。
- 本地模型断开时显示“本地模型不可用”并暂停故事，不会生成预制剧情。
- 启动日志位于 `runtime/logs/`。

## Qwen3.5 Thinking

GALGAME 的故事正文统一通过 `generateRaw` 生成，使用闭合的 `NO_THINK_PREFILL`，并在写入聊天、Runtime、摘要和文风记忆前清理 `<think>` 内容。Prompt 末尾的 `/no_think` 只是附加提示，不是 Qwen3.5 官方提供的 thinking 开关，也不能单独作为防泄漏保障。

当前 SillyTavern/KoboldCpp 集成使用 KoboldAI 文本补全接口，`generateRaw` 无法传递 `chat_template_kwargs.enable_thinking=false`，因此本版本没有声明启用该参数。若后续切换到支持该参数的 Jinja Chat Template 接口，应显式关闭 thinking，同时继续保留 prefill 与输出清洗作为防线。

## 开发验证

```powershell
npm test
npm run check
npm run test:style-e2e
npm run test:momentum-e2e
```

只测试一个 Momentum 场景：

```powershell
npm run test:momentum-e2e -- --scenario=europa-wait
npm run test:momentum-e2e -- --scenario=camp-orders
npm run test:momentum-e2e -- --scenario=dinner-routine
```

Momentum E2E 输出位于 `tests/output/momentum/`，其中保存每轮正文、Runtime、`preMomentum` / `postMomentum`、停滞计数、相邻文本相似度以及汇总报告。是否最终合并 V2.2 应以真实 Qwen3.5 连续试玩结果为准，而不是只看单元测试。
