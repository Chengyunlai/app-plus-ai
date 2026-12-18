import { createModel } from "app-plus-ai"

const config = {
  protocol: "messages",
  endpoint: "https://gateway.example.com/compat/v1/messages",
  model: "demo-model",
  apiKey: "demo",
  // 这组限制只用于离线示例。真实接入时按服务商和模型配置。
  outputTokenLimits: { max: 1024 }
}

// 只模拟 HTTP 响应，两次请求都经过同一个适配器。
const answers = ["156", "160"]
async function send(url, init) {
  console.log(init.method, url, init.body)
  return Response.json({
    content: [{ type: "text", text: answers.shift() }],
    stop_reason: "end_turn"
  })
}

const model = createModel(config, send)
const shortAnswer = model.maxOutputTokens(64)
const input = { role: "user", content: "12 × 13 等于多少？" }
const first = await shortAnswer.generate(input)
console.log(first)
if (first.finishReason === "length") throw new Error("第一轮回答可能不完整")

const context = {
  messages: [
    input,
    { role: "assistant", content: first.text },
    { role: "user", content: "再加 4 呢？" }
  ]
}
const second = await shortAnswer.maxOutputTokens(128).generate(context)
console.log(second)
