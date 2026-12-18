import { composeContext, createModel } from "app-plus-ai"

const pencils = {
  input: { role: "user", content: "12 捆铅笔，每捆 13 支，一共多少支？" },
  result: { text: "156 支。", finishReason: "stop" }
}
const distance = {
  input: { role: "user", content: "1 米等于多少厘米？" },
  result: { text: "100 厘米。", finishReason: "stop" }
}
const input = { role: "user", content: "再加 4 支，能装满几盒？" }
const options = {
  input,
  instruction: "列出算式。",
  history: [pencils, distance],
  references: ["每盒装 8 支铅笔。"]
}

// 只看最近一轮会丢失铅笔数量。由应用明确选择要发送的问答。
const recent = composeContext({ ...options, maxTurns: 1 })
console.log("只取最近一轮", recent.messages)
const context = composeContext({ ...options, history: [pencils] })

// 用固定响应代替在线模型，查看适配器实际生成的请求体。
const model = createModel({ protocol: "chat", model: "demo", apiKey: "demo" }, async (_, init) => {
  console.log("本轮请求", JSON.parse(init.body))
  const message = { role: "assistant", content: "(156 + 4) ÷ 8 = 20 盒。" }
  return Response.json({ choices: [{ message, finish_reason: "stop" }] })
})
console.log("模拟回答", await model.maxOutputTokens(128).generate(context))
