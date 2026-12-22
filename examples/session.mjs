import { composeContext, createModel, createSession } from "app-plus-ai"

// 只模拟 HTTP 响应。请求由 Chat Completions 适配器生成。
const answers = ["156", "160"]
const config = { protocol: "chat", model: "demo", apiKey: "demo" }
const model = createModel(config, async (_, init) => {
  console.log("本次请求", JSON.parse(init.body).messages)
  const message = { role: "assistant", content: answers.shift() }
  return Response.json({ choices: [{ message, finish_reason: "stop" }] })
})

const session = createSession()
const instruction = "只返回计算结果。"

for (const content of ["12 × 13 等于多少？", "再加 4 呢？"]) {
  const input = { role: "user", content }
  const context = composeContext({ instruction, history: session.turns, input })
  const result = await model.generate(context)
  if (result.finishReason !== "stop") throw new Error("回答被截断")
  session.append({ input, result })
  console.log("已保存的问答", session.turns)
}
