import { createContext, createModel } from "app-plus-ai"

const instruction = { kind: "instruction", text: "只返回需要改动的那一行代码。" }
const code = {
  kind: "reference", source: "cart.ts",
  text: "function total(prices: number[]) {\n  return prices.reduce((sum, price) => sum + price)\n}"
}
const log = {
  kind: "reference", source: "测试输出",
  text: "TypeError: Reduce of empty array with no initial value"
}
const history = {
  kind: "history",
  turns: [{
    input: { role: "user", content: "清空购物车后，总价显示 0 元，怎么写测试？" },
    result: { text: "expect(total([])).toBe(0)", finishReason: "stop" }
  }]
}
const input = { role: "user", content: "帮我修复这个 Bug。" }

const context = createContext()
context.add(instruction)
context.add(code)
context.add(log)
context.add(history)
context.add(input)

// 在本地查看实际请求体，用固定回答代替在线模型。
const model = createModel({ protocol: "chat", model: "demo", apiKey: "demo" }, async (_, init) => {
  console.log("本轮请求", JSON.parse(init.body))
  const message = { role: "assistant", content: "return prices.reduce((sum, price) => sum + price, 0)" }
  return Response.json({ choices: [{ message, finish_reason: "stop" }] })
})
const result = await model.maxOutputTokens(128).generate(context)
console.log("模拟回答", result.text)

// 下一轮只复用问答，不再发送旧代码和日志。
const followUp = createContext()
followUp.add({ kind: "history", turns: [{ input, result }] })
followUp.add({ role: "user", content: "最后的 0 有什么用？" })
console.log("追问", followUp.messages)
