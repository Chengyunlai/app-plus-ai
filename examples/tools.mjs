import { createModel } from "app-plus-ai"

const stock = { "A-1": 3 }
const tools = [{
  name: "get_stock",
  description: "查询商品的当前库存。",
  parameters: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"] }
}]

// 固定响应模拟模型先请求工具，再根据工具结果回答。
const call = { id: "call-1", type: "function", function: { name: "get_stock", arguments: '{"sku":"A-1"}' } }
const replies = [
  { message: { role: "assistant", content: null, tool_calls: [call] }, finish_reason: "tool_calls" },
  { message: { role: "assistant", content: "A-1 还有 3 件。" }, finish_reason: "stop" }
]
const model = createModel({ protocol: "chat", model: "demo-model", apiKey: "demo" }, async () =>
  Response.json({ choices: [replies.shift()] }))

const messages = [{ role: "user", content: "A-1 还有货吗？" }]
const first = await model.generate({ messages }, { tools })
if (first.finishReason !== "tool_calls") throw new Error("示例应先请求工具")

messages.push(first.message)
for (const { id, name, arguments: args } of first.message.toolCalls) {
  console.log("模型请求", name, args)
  const { sku } = JSON.parse(args)
  messages.push({ role: "tool", toolCallId: id, content: String(stock[sku] ?? "没有这个商品") })
}
console.log((await model.generate({ messages }, { tools })).text)
