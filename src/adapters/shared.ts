import type { ModelContext, ModelResult } from "../types.js"

export type Adapter = {
  headers: (key: string) => Record<string, string>
  encode: (context: ModelContext, model: string, maxOutputTokens?: number) => object
  decode: (body: unknown) => ModelResult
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

export function createBearerHeaders(key: string) {
  return { Authorization: "Bearer " + key }
}
