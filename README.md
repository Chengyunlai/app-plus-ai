# App+AI

给 App 加上 AI 能力。

App+AI 是一个用 TypeScript 编写的 Agent Harness 项目。应用通过 `generate()` 调用模型。切换模型服务时，只需改配置，业务代码始终读取 `text` 和 `finishReason`。

目前支持单轮、非流式的文本问答。后续会逐步支持上下文管理和工具调用，让应用决定模型能看到哪些信息、执行哪些操作，以及何时需要用户确认。

## 本地运行

使用 Node.js 20 或更高版本。在仓库根目录执行以下命令。

```sh
npm ci
npm run example
npm test
```

[离线示例](examples/generate.mjs) 模拟调用兼容 Messages 协议的网关，打印请求和转换后的结果。它用固定响应代替网络请求，不需要 API 密钥。项目尚未发布到 npm。

## 调用模型

运行 `npm run build` 后，在仓库根目录创建 `ask.mjs`，并在服务端设置 `OPENAI_API_KEY` 和 `OPENAI_MODEL`。执行 `node ask.mjs` 会向 OpenAI 发送一次请求，可能产生费用。

```js
import { generate } from "app-plus-ai"

const config = {
  protocol: "responses",
  model: process.env.OPENAI_MODEL,
  apiKey: process.env.OPENAI_API_KEY,
  signal: AbortSignal.timeout(30_000)
}

const result = await generate({
  instruction: "只返回计算结果。",
  question: "12 × 13 等于多少？",
  maxOutputTokens: 128
}, config)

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

`instruction` 必须是字符串，可以留空。`question` 必须包含非空白字符。`maxOutputTokens` 必须是正的安全整数。

选用支持对应接口的模型。密钥只保存在服务端。`signal` 可省略，也可以传入自己的取消信号。

`finishReason` 为 `stop` 表示生成正常结束，为 `length` 表示达到输出上限，此时可能只有部分文本，甚至还没有正文。应用可据此决定是否重试或拆分任务。请求失败、拒答或遇到不支持的响应时，`generate()` 会抛出错误。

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

[公开接口](src/index.ts) · [请求与结果类型](src/types.ts) · [模型调用](src/generate.ts) · [地址配置](src/endpoint.ts) · [协议适配器](src/adapters) · [测试](test/model.test.mjs)

## 许可证

[MIT](LICENSE)
