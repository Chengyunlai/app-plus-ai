import { createModel } from "app-plus-ai"

const stock = new Map([["A-1", 3]])
const tools = [{
  name: "get_stock",
  description: "查询商品的当前库存。",
  parameters: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"] }
}]

function runStock(call) {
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

  const count = stock.get(args.sku)
  return { ...result, content: String(count ?? "没有这个商品") }
}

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
for (const request of first.message.toolCalls) {
  const result = runStock(request)
  console.log("库存查询结果", result.content)
  messages.push(result)
}
console.log((await model.generate({ messages }, { tools })).text)
