import type { ToolCall } from "./types.js"

// 模型响应和应用传入的历史使用同一套规则，避免执行工具后才发现结果无法配对。
export function validateToolCalls(calls: readonly ToolCall[], path: string) {
  const ids = new Set<string>()
  for (const [index, call] of calls.entries()) {
    const field = `${path}[${index}]`
    if (typeof call?.id !== "string" || !call.id.trim()) throw new Error(field + ".id 必须是非空字符串")
    if (ids.has(call.id)) throw new Error(field + ".id 与同一条消息中的其他调用重复")
    ids.add(call.id)
    if (typeof call.name !== "string" || !call.name.trim()) throw new Error(field + ".name 必须是非空字符串")
    if (typeof call.arguments !== "string") throw new Error(field + ".arguments 必须是字符串")
  }
}
