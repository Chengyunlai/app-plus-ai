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

[离线示例](examples/generate.mjs) 复用第一轮的问题和回答，打印两轮 Messages 请求和转换结果。[上下文示例](examples/context.mjs) 把选中的代码、测试输出和历史问答放进一次请求，再用新上下文追问。[会话示例](examples/session.mjs) 用同一段会话连续提问两次，对照本次请求和已经保存的问答。[错误示例](examples/errors.mjs) 区分可以重试的限流和需要用户处理的额度不足。[工具示例](examples/tools.mjs) 让模型查询库存后再回答。示例都使用固定响应，无需 API 密钥。项目尚未发布到 npm。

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

## 在同一段会话里追问

每段对话创建一个 `Session`，每次调用模型前创建一份 `Context`。下面的函数接收已有的模型实例和会话。

```js
import { composeContext, createSession } from "app-plus-ai"

async function ask(model, session, content) {
  const input = { role: "user", content }
  const context = composeContext({ history: session.turns, input })
  const result = await model.generate(context)
  if (result.finishReason !== "stop") throw new Error("回答被截断")
  session.append({ input, result })
  return result.text
}

const session = createSession()
await ask(model, session, "12 × 13 等于多少？")
await ask(model, session, "再加 4 呢？")
```

`session.turns` 是按追加顺序排列的只读快照。后续追加不会改写已有的快照或上下文。每次调用带哪些历史由应用决定。省略 `history` 可以单独提问，已有会话保持不变。

`session.append({ input, result })` 只接受有效的用户消息和正常结束且有正文的回答。传入原始问题，临时资料就不会混进历史。会话只保存在内存里。应用负责按会话隔离数据、安排同一会话的请求顺序，以及按需持久化。

## 复用消息，组合上下文

前面 `ask.mjs` 中的 `input` 既可以单独发送，也可以直接放进下一轮的 `messages`。以下代码接在 `ask.mjs` 的末尾，会再发一次请求。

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

如果代码、日志和问答来自不同地方，可以每轮用一次 `createContext()`，按需加入内容。以下代码沿用前面的 `model`。

```ts
import { createContext } from "app-plus-ai"

const code = {
  kind: "reference", source: "cart.ts",
  text: "return prices.reduce((sum, price) => sum + price)"
} as const
const input = { role: "user", content: "空购物车的总价应该是 0，怎么改？" } as const

const context = createContext()
context.add({ kind: "instruction", text: "只返回需要改动的那一行代码。" })
context.add(code)
context.add(input)
const result = await model.maxOutputTokens(128).generate(context)

if (result.finishReason === "stop" && result.text.trim()) {
  const next = createContext()
  next.add({ kind: "history", turns: [{ input, result }] })
  next.add({ role: "user", content: "最后的 0 有什么用？" })
  console.log(next.messages)
}
```

- `instruction` 只放应用自己的指令，多条指令按顺序分行。`reference` 的来源和正文会一起发给模型，附在本轮用户问题前。应用负责检查权限和去掉敏感信息。
- `history` 按原来的角色和时间顺序保留问答。`turns` 里的每一轮用原始 `input` 和 `result` 表示，临时引用的文件不会自动带到下一轮。选中的回答必须正常结束且有正文，截断的回答需要单独处理。
- 最后加入一条 `user` 消息。缺少问题时无法读取 `messages` 或调用模型，加完问题后不能再追加内容。需要复用的资料可以加入另一份上下文。

已有完整参数时也可以继续用 `composeContext({ input, instruction, history, references, maxTurns })`。其中 `references` 是字符串数组，`history` 是问答数组。两种写法都支持 `maxTurns`，在传入的一组历史中只取最近几轮，省略时全选，设为 0 时全部跳过。应用仍需根据模型的上下文窗口控制 token 数。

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

## 让模型请求工具

把工具说明传给 `model.generate()`，模型就可以请求应用执行操作。以下代码沿用前面的 `model`，`readStock` 由应用实现。目前支持 `chat` 协议。

```js
const tools = [{
  name: "get_stock",
  description: "查询商品的当前库存。",
  parameters: {
    type: "object",
    properties: { sku: { type: "string", description: "商品编号" } },
    required: ["sku"]
  }
}]

async function runStock(call) {
  const result = { role: "tool", toolCallId: call.id }
  if (call.name !== "get_stock") return { ...result, isError: true, content: "不支持此工具" }

  let args
  try {
    args = JSON.parse(call.arguments)
  } catch {
    return { ...result, isError: true, content: "参数必须是有效的 JSON" }
  }
  if (typeof args?.sku !== "string" || !args.sku.trim())
    return { ...result, isError: true, content: "请提供非空的商品编号" }

  try {
    return { ...result, content: String(await readStock(args.sku)) }
  } catch {
    return { ...result, isError: true, content: "库存查询失败" }
  }
}

const messages = [{ role: "user", content: "A-1 还有货吗？" }]
const reply = await model.generate({ messages }, { tools })

if (reply.finishReason === "tool_calls") {
  messages.push(reply.message)
  for (const call of reply.message.toolCalls) messages.push(await runStock(call))
  const answer = await model.generate({ messages }, { tools })
  console.log(answer.text)
}
```

- App+AI 只返回调用请求，不会执行工具。参数由模型生成，执行前应检查工具名和参数。
- 同一条消息中的调用 ID 必须唯一且不能全为空白。SDK 在返回调用前检查这两点。每次调用都需要返回一条 `tool` 消息，执行失败时设置 `isError: true`。
- 把 `reply.message` 原样放进下一次请求。它的 `native` 字段保存服务返回的原始内容，推理模型可能需要用它延续思考。修改正文、调用列表或更早的历史后，请移除 `native`。若保留的原始消息与当前正文或调用列表不一致，SDK 会在发送前报错。
- 没有提供工具时，返回值和以前一样只有 `stop` 和 `length`。

## 处理请求失败

服务返回非 2xx 状态码时，`model.generate()` 抛出 `ModelError`。应用可以据此决定稍后重试，还是提示用户处理。以下代码沿用前面的 `model` 和 `input`。

```js
import { ModelError } from "app-plus-ai"

try {
  await model.generate(input)
} catch (error) {
  if (!(error instanceof ModelError)) throw error
  console.warn(error.status, error.code, error.retryable, error.retryAfterMs)
}
```

- `status` 是 HTTP 状态码，`code` 是服务商的错误码，例如 `insufficient_quota`。
- `retryable` 表示稍后重试是否可能成功。408、409、429 和 5xx 为 `true`，额度用尽时即使返回 429 也为 `false`。
- `retryAfterMs` 是服务要求的最短等待毫秒数，来自 `Retry-After` 响应头。

没有可识别的值时，`code` 和 `retryAfterMs` 为 `undefined`。App+AI 不会自动重试。服务商的错误原文可能包含用户内容，因此不会放进错误对象。网络中断、取消请求和响应格式错误不属于 `ModelError`，仍抛出其他错误。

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

[公开接口](src/index.ts) · [请求与结果类型](src/types.ts) · [会话](src/session.ts) · [组合上下文](src/context.ts) · [输入校验](src/input.ts) · [模型初始化与生成](src/generate.ts) · [地址配置](src/endpoint.ts) · [请求错误](src/error.ts) · [协议适配器](src/adapters) · [测试](test/model.test.mjs)

## 许可证

[MIT](LICENSE)
