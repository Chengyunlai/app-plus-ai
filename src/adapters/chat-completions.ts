import { validateToolCalls } from "../tool-calls.js"
import type { ContextMessage, ToolCallMessage } from "../types.js"
import {
  type Adapter,
  createBearerHeaders,
  createToolCallResult,
  normalizeFinishReason,
  requireAssistantRole,
  requireObject,
  requireObjectArray,
  requireString,
  toolResultText
} from "./shared.js"

function encodeMessage(message: ContextMessage) {
  if (message.role === "tool")
    return { role: "tool", tool_call_id: message.toolCallId, content: toolResultText(message) }
  if (!("toolCalls" in message)) return message
  if (message.native?.protocol === "chat") return checkedNativeMessage(message, message.native.content)
  const calls = message.toolCalls.map(({ id, name, arguments: args }) => ({
    id, type: "function", function: { name, arguments: args }
  }))
  return { role: "assistant", content: message.content || null, tool_calls: calls }
}

// 只有原始消息和已校验的历史一致时，才能连同服务商的推理字段一起回传。
function checkedNativeMessage(message: ToolCallMessage, content: unknown) {
  const path = "native.content"
  const raw = requireObject(content, path)
  requireAssistantRole(raw.role, path + ".role")
  const calls = requireObjectArray(raw.tool_calls, path + ".tool_calls")
  const mismatch = "native 与当前工具消息不一致，请移除 native 后重试"
  if (raw.refusal || raw.function_call != null || (raw.content ?? "") !== message.content ||
      calls.length !== message.toolCalls.length) throw new Error(mismatch)

  for (const [index, call] of calls.entries()) {
    const original = decodeCall(call, `${path}.tool_calls[${index}]`)
    const current = message.toolCalls[index]
    if (!current || original.id !== current.id || original.name !== current.name ||
        original.arguments !== current.arguments) throw new Error(mismatch)
  }
  return raw
}

export const chat: Adapter = {
  headers: createBearerHeaders,
  supportsTools: true,
  encode(context, { model, maxOutputTokens, tools }) {
    const history = context.messages.map(encodeMessage)
    const messages = context.instruction === undefined
      ? history
      : [{ role: "system", content: context.instruction }, ...history]
    return {
      model,
      messages,
      max_completion_tokens: maxOutputTokens,
      tools: tools?.map(tool => ({ type: "function", function: tool }))
    }
  },

  decode(body, toolsEnabled) {
    const response = requireObject(body, "Chat Completions 响应")
    const choices = requireObjectArray(response.choices, "Chat Completions 响应中的 choices")
    const choice = choices[0]
    if (!choice) throw new Error("Chat Completions 的 choices 缺少候选回答")

    const path = "Chat Completions 的 choices[0].message"
    const message = requireObject(choice.message, path)
    requireAssistantRole(message.role, path + ".role")
    if (message.refusal) throw new Error("Chat Completions 模型拒绝回答")

    // 有些兼容服务在纯文本回答中也会带上空的 tool_calls。
    const calls = requireObjectArray(message.tool_calls ?? [], path + ".tool_calls")
    if ((calls.length && !toolsEnabled) || message.function_call != null)
      throw new Error("Chat Completions 返回了未请求的工具调用或旧式函数调用")

    // 有些兼容服务返回工具调用时仍使用 stop。达到上限时参数可能不完整，不能当作有效调用。
    if (calls.length && (choice.finish_reason === "tool_calls" || choice.finish_reason === "stop")) {
      const text = message.content == null ? "" : requireString(message.content, path + ".content")
      const toolCalls = calls.map((call, index) => decodeCall(call, `${path}.tool_calls[${index}]`))
      validateToolCalls(toolCalls, path + ".tool_calls")
      return createToolCallResult("chat", text, toolCalls, message)
    }

    const finishReason = normalizeFinishReason(
      choice.finish_reason, "stop", "length", "Chat Completions 的 choices[0].finish_reason"
    )
    // 输出额度可能在模型发出第一个文本 token 之前耗尽。
    if (finishReason === "length" && message.content === null)
      return { text: "", finishReason }

    const text = requireString(message.content, path + ".content")
    return { text, finishReason }
  }
}

function decodeCall(call: Record<string, unknown>, path: string) {
  if (call.type !== undefined && call.type !== "function") throw new Error(path + ".type 仅支持 function")
  const target = requireObject(call.function, path + ".function")
  return {
    id: requireString(call.id, path + ".id"),
    name: requireString(target.name, path + ".function.name"),
    arguments: requireString(target.arguments, path + ".function.arguments")
  }
}
