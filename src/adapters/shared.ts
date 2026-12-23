import type { ModelConfig, ModelContext, ModelResult, ToolCall, ToolCallResult, ToolDefinition, ToolResultMessage } from "../types.js"

export type RequestSettings = {
  model: string
  maxOutputTokens?: number
  tools?: readonly ToolDefinition[]
}

export type Adapter = {
  supportsTools: boolean
  headers: (key: string) => Record<string, string>
  encode: (context: ModelContext, settings: RequestSettings) => object
  // toolsEnabled 为 false 时，响应中的工具调用按不支持的内容处理。
  decode: (body: unknown, toolsEnabled: boolean) => ModelResult | ToolCallResult
}

type JsonObject = Record<string, unknown>

export function requireObject(value: unknown, field: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(field + " 必须是对象")
  return value as JsonObject
}

export function requireObjectArray(value: unknown, field: string): JsonObject[] {
  if (!Array.isArray(value)) throw new Error(field + " 必须是数组")
  return value.map((item, index) => requireObject(item, `${field}[${index}]`))
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(field + " 必须是字符串")
  return value
}

export function requireAssistantRole(role: unknown, field: string) {
  // 兼容省略 role 的服务，但不能把明确标注为其他角色的消息当作回答。
  if (role !== undefined && role !== "assistant")
    throw new Error(field + " 必须是 assistant")
}

export function extractText(content: unknown, type: string, field: string): string {
  const blocks = requireObjectArray(content, field)
  let text = ""
  for (const [index, block] of blocks.entries()) {
    const path = `${field}[${index}]`
    if (block.type !== type) throw new Error(path + ".type 仅支持纯文本 " + type)
    text += requireString(block.text, path + ".text")
  }
  return text
}

export function normalizeFinishReason(
  reason: unknown, stop: string, limit: string, field: string
): ModelResult["finishReason"] {
  if (reason === stop) return "stop"
  if (reason === limit) return "length"
  throw new Error(field + " 包含不支持的结束原因")
}

export function createToolCallResult(
  protocol: ModelConfig["protocol"], text: string, toolCalls: ToolCall[], content: unknown
): ToolCallResult {
  const native = { protocol, content }
  return { text, finishReason: "tool_calls", message: { role: "assistant", content: text, toolCalls, native } }
}

// OpenAI 的两种协议没有工具失败字段，写进正文以免丢失这项信息。
export function toolResultText(message: ToolResultMessage) {
  return message.isError ? "工具执行失败：\n" + message.content : message.content
}

export function createBearerHeaders(key: string) {
  return { Authorization: "Bearer " + key }
}
