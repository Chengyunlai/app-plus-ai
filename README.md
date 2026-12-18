# App+AI

给 App 加上 AI 能力。

App+AI 是一个用 TypeScript 编写的 Agent Harness 项目。应用用 `createModel()` 创建一次模型实例，之后通过 `model.generate()` 发起请求。切换模型服务时，只需改配置，业务代码始终读取 `text` 和 `finishReason`。

目前支持单轮和多轮的非流式文本问答。应用决定每次发送哪些历史消息、使用什么指令、给回答预留多少 token。

## 本地运行

使用 Node.js 20 或更高版本。在仓库根目录执行以下命令。

```sh
npm ci
npm run example
npm test
```

[离线示例](examples/generate.mjs) 复用第一轮的问题和回答，打印两轮 Messages 请求和转换结果。[上下文示例](examples/context.mjs) 对比只取最近一轮和选取相关问答时发出的内容。两个示例都使用固定响应，无需 API 密钥。项目尚未发布到 npm。

## 调用模型

运行 `npm run build` 后，在仓库根目录创建 `ask.mjs`，并在服务端设置 `OPENAI_API_KEY` 和 `OPENAI_MODEL`。执行 `node ask.mjs` 会向 OpenAI 发送一次请求，可能产生费用。

```js
import { createModel } from "app-plus-ai"

const config = {
  protocol: "responses",
  model: process.env.OPENAI_MODEL,
  apiKey: process.env.OPENAI_API_KEY
}

const model = createModel(config)
const input = { role: "user", content: "12 × 13 等于多少？" }
const result = await model.generate(input)

if (result.finishReason === "length") {
  console.warn("输出已达上限，答案可能不完整")
}
console.log(result.text)
```

| `protocol` | 默认接口 | 默认服务的密钥 |
| --- | --- | --- |
| `chat` | OpenAI Chat Completions | OpenAI API Key |
| `responses` | OpenAI Responses | OpenAI API Key |
| `messages` | Anthropic Messages | Anthropic API Key |

创建实例时会校验配置、选择协议适配器并确定请求地址。调用 `model.generate(input, options)` 时才发送请求。切换服务、模型或密钥时，用新配置创建另一个实例。

业务函数只需接收一个能生成文本的 `Model`。调用方可以先用 `model.maxOutputTokens(1024)` 设置翻译的输出上限，把返回的新实例传给 `translate`。

```ts
import type { Model } from "app-plus-ai"

function translate(model: Model, text: string) {
  return model.generate({
    instruction: "翻译成中文。",
    messages: [{ role: "user", content: text }]
  })
}
```

## 复用消息，组合上下文

上例中的 `input` 既可以单独发送，也可以直接放进下一轮的 `messages`。以下代码接在 `ask.mjs` 的末尾，会再发一次请求。

```js
if (result.finishReason === "stop") {
  const history = [input, { role: "assistant", content: result.text }]
  const followUp = { role: "user", content: "再加 4 呢？" }
  const context = { messages: [...history, followUp] }
  const next = await model.maxOutputTokens(256).generate(context, {
    signal: AbortSignal.timeout(30_000)
  })
  console.log(next.text, next.finishReason)
}
```

`ModelMessage` 的角色为 `user` 或 `assistant`，正文至少包含一个非空白字符。`ModelContext` 可带统一指令，例如 `{ instruction: "只返回计算结果。", messages: [input] }`。最后一条消息必须来自用户。App+AI 按传入顺序发送消息，不修改原数组，也不会自动保存历史。

也可以把原始问题和回答一起保存为一轮问答（`ConversationTurn`）。用 `composeContext` 选择这次要发送的内容，结果可以直接传给 `model.generate`。

```ts
import { composeContext, type ConversationTurn } from "app-plus-ai"

const pencils: ConversationTurn = {
  input: { role: "user", content: "12 捆铅笔，每捆 13 支，一共多少支？" },
  result: { text: "156 支。", finishReason: "stop" }
}

const context = composeContext({
  instruction: "列出算式。",
  history: [pencils],
  references: ["每盒装 8 支铅笔。"],
  input: { role: "user", content: "再加 4 支，能装满几盒？" }
})
```

- `history` 按时间先后排列。应用先按会话和当前任务选取历史。`maxTurns` 再从中取最近几轮完整问答，省略时全部保留，设为 0 时只去掉历史。轮数不等于 token 数。
- `references` 只附在当前用户问题前，原消息保持不变。应用负责筛选有权使用的资料。发送后若要保留这轮问答，可保存原始 `input` 和 `result`。
- 选中的问答必须包含用户问题和正常结束的非空回答。若 `finishReason` 为 `length`，请先处理截断或明确排除该轮。`composeContext` 不会自动挑选相关对话、保存历史或计算上下文窗口。

复用相同的指令和历史，在末尾追加新消息，有助于保持提示词前缀稳定。缓存能否命中还取决于模型、长度和服务商设置。当前版本不设置缓存断点，也不统计命中。参见 [OpenAI 提示缓存](https://developers.openai.com/api/docs/guides/prompt-caching) 和 [Anthropic 提示缓存](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)。

## 设置输出上限

`createModel` 返回 `ConfigurableModel`。调用 `maxOutputTokens(n)` 得到一个新的模型实例，默认每次最多生成 n 个 token。原实例的设置保持不变。只调用 `maxOutputTokens` 不会发送请求。

```js
const shortAnswer = model.maxOutputTokens(64)
await shortAnswer.generate(input)                        // 64
await shortAnswer.maxOutputTokens(128).generate(input)   // 128
await shortAnswer.generate(input)                        // 仍为 64
```

也可以用 `generate(input, { maxOutputTokens: 128 })` 覆盖单次请求的上限。`signal` 始终只对当前请求生效。

如果实例和本次调用都没指定上限，Chat Completions 和 Responses 由服务决定，Messages 会在发送前报错。部分模型的推理 token 也会占用预算。

按所选服务、模型和调用方式查阅官方限制，把允许范围与模型配置保存在一起。比如 [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini) 的最大输出为 32,768 个 token。以下示例给这次调用分配 256 个 token。

```js
const mini = createModel({
  ...config,
  model: "gpt-4.1-mini",
  outputTokenLimits: { max: 32768 }
})
const reply = await mini.maxOutputTokens(256).generate(input)
```

`outputTokenLimits` 支持可选的 `min`。调用 `maxOutputTokens(n)` 时立即检查范围。单次覆盖的值会在发请求前检查。未配置范围时只检查正的安全整数。切换模型时一并更新范围。App+AI 不会自动查询服务商限制、计算剩余上下文窗口或裁剪历史。

接口参数见 [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) 和 [Messages](https://platform.claude.com/docs/en/api/messages/create)。

旧版 `generate(input, config, send?)` 仍可用，支持原先的 `{ instruction, question, maxOutputTokens }`。旧版输入里的预算会覆盖实例默认值。如果同时在输入和生成参数里指定预算，数值必须一致。迁移时将 `maxOutputTokens` 和 `signal` 从旧配置移到 `model.generate` 的第二个参数，将自定义的 `send` 传给 `createModel(config, send)`。

选用支持对应接口的模型。密钥只保存在服务端。`signal` 可省略，也可以为每次调用单独传入取消信号。

`finishReason` 为 `stop` 表示生成正常结束，为 `length` 表示达到输出上限，此时可能只有部分文本，甚至还没有正文。应用可据此决定是否重试或拆分任务。请求失败、拒答或遇到不支持的响应时，`model.generate()` 会抛出错误。

## 接入兼容服务

`protocol` 决定请求头、请求体和响应的解析方式，`endpoint` 决定请求发到哪里。省略 `endpoint` 时使用上表中的官方服务。第三方服务如果兼容 Chat Completions 的字段和 Bearer 鉴权，只需把上例的 `config` 换成下面这份配置。

```js
const config = {
  protocol: "chat",
  endpoint: "https://gateway.example.com/compat/v1/chat/completions",
  model: process.env.GATEWAY_MODEL,
  apiKey: process.env.GATEWAY_API_KEY
}
```

把示例地址换成服务商提供的完整 HTTPS 地址，包含路径和必要的查询参数。App+AI 不会追加路径。请求会携带密钥，请把地址和对应的密钥一起保存在可信的服务端配置中，避免直接使用用户传入的地址。本机调试也支持 HTTP，限 `localhost`、`127.0.0.1` 和 `[::1]`。

## 开发

[公开接口](src/index.ts) · [请求与结果类型](src/types.ts) · [组合上下文](src/context.ts) · [输入校验](src/input.ts) · [模型初始化与生成](src/generate.ts) · [地址配置](src/endpoint.ts) · [协议适配器](src/adapters) · [测试](test/model.test.mjs)

## 许可证

[MIT](LICENSE)
