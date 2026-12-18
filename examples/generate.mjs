import { generate } from "app-plus-ai"

const request = {
  instruction: "只返回计算结果。",
  question: "12 × 13 等于多少？",
  maxOutputTokens: 128
}

const config = {
  protocol: "messages",
  endpoint: "https://gateway.example.com/compat/v1/messages",
  model: "demo-model",
  apiKey: "demo"
}

// 只替换网络收发。请求体和结果都经过真实的适配器。
const result = await generate(request, config, async (url, init) => {
  console.log(init.method, url, JSON.parse(init.body))
  return Response.json({
    content: [{ type: "text", text: "156" }],
    stop_reason: "end_turn"
  })
})

console.log(result)
