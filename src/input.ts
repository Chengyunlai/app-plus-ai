import type { ContextMessage, ModelContext, ModelInput, ModelRequest, ToolCall, ToolCallMessage, ToolDefinition, ToolResultMessage } from "./types.js"

// 只转发协议字段，保留原始空白和顺序，避免把应用的本地元数据写进提示词。
function copyMessage(message: ContextMessage, path: string): ContextMessage {
  if (message?.role === "tool") return copyToolResult(message, path)
  if (message?.role === "assistant" && "toolCalls" in message) return copyToolCalls(message, path)
  if (message?.role !== "user" && message?.role !== "assistant")
    throw new Error(path + ".role 必须是 user、assistant 或 tool")
  if (typeof message.content !== "string" || !message.content.trim())
    throw new Error(path + ".content 必须是非空字符串")
  return { role: message.role, content: message.content }
}

function copyToolResult(message: ToolResultMessage, path: string): ToolResultMessage {
  const { toolCallId, content, isError } = message
  if (typeof toolCallId !== "string" || !toolCallId) throw new Error(path + ".toolCallId 必须是非空字符串")
  if (typeof content !== "string") throw new Error(path + ".content 必须是字符串")
  return isError ? { role: "tool", toolCallId, content, isError: true } : { role: "tool", toolCallId, content }
}

function copyToolCalls(message: ToolCallMessage, path: string): ToolCallMessage {
  const { content, toolCalls, native } = message
  if (typeof content !== "string") throw new Error(path + ".content 必须是字符串")
  if (!Array.isArray(toolCalls) || !toolCalls.length) throw new Error(path + ".toolCalls 必须是非空数组")
  const calls = Array.from(toolCalls, (call: ToolCall, index) => {
    for (const field of ["id", "name", "arguments"] as const) {
      if (typeof call?.[field] !== "string" || (field !== "arguments" && !call[field]))
        throw new Error(`${path}.toolCalls[${index}].${field} 必须是字符串`)
    }
    return { id: call.id, name: call.name, arguments: call.arguments }
  })
  return { role: "assistant", content, toolCalls: calls, ...(native && { native }) }
}

/** 复制并校验消息。每次工具调用都必须紧跟对应的结果，否则服务会拒绝请求。 */
export function copyMessages(messages: readonly ContextMessage[], field: string): ContextMessage[] {
  const pending = new Set<string>()
  const copied = Array.from(messages, (message, index) => {
    const path = `${field}[${index}]`
    const copy = copyMessage(message, path)
    if (copy.role === "tool") {
      if (!pending.delete(copy.toolCallId)) throw new Error(path + ".toolCallId 没有对应的工具调用")
      return copy
    }
    if (pending.size) throw new Error(path + " 之前缺少工具结果")
    if ("toolCalls" in copy) {
      for (const { id } of copy.toolCalls) {
        if (pending.has(id)) throw new Error(path + ".toolCalls 包含重复的 id")
        pending.add(id)
      }
    }
    return copy
  })
  if (pending.size) throw new Error(field + " 末尾缺少工具结果")
  return copied
}

/** 校验工具说明。没有工具时返回 undefined，服务通常不接受空数组。 */
export function readTools(tools?: readonly ToolDefinition[]): ToolDefinition[] | undefined {
  if (tools === undefined) return
  if (!Array.isArray(tools)) throw new Error("tools 必须是数组")
  const names = new Set<string>()
  const copied = Array.from(tools, (tool: ToolDefinition, index) => {
    const path = `tools[${index}]`
    if (typeof tool?.name !== "string" || !/^[\w-]{1,64}$/.test(tool.name))
      throw new Error(path + ".name 只能包含 1 到 64 个字母、数字、下划线或连字符")
    if (names.has(tool.name)) throw new Error(path + ".name 与其他工具重复")
    if (typeof tool.description !== "string" || !tool.description.trim())
      throw new Error(path + ".description 必须是非空字符串")
    if (tool.parameters?.type !== "object") throw new Error(path + ".parameters 的 type 必须是 object")
    names.add(tool.name)
    return { name: tool.name, description: tool.description, parameters: tool.parameters }
  })
  return copied.length ? copied : undefined
}

// 兼容旧版单轮请求。其余流程只处理消息和上下文。
function legacyContext(input: ModelRequest, budget?: number): ModelContext {
  if (typeof input.instruction !== "string") throw new Error("instruction 必须是字符串")
  if (typeof input.question !== "string" || !input.question.trim())
    throw new Error("question 必须是非空字符串")
  if (input.maxOutputTokens === undefined) throw new Error("旧版请求缺少 maxOutputTokens")
  if (budget !== undefined && budget !== input.maxOutputTokens)
    throw new Error("旧版输入和本次调用的 maxOutputTokens 不一致")
  return { instruction: input.instruction, messages: [{ role: "user", content: input.question }] }
}

export function prepareInput(input: ModelInput, maxOutputTokens?: number) {
  if (!input || typeof input !== "object") throw new Error("input 必须是消息或上下文")
  if (!("messages" in input) && !("role" in input)) {
    const context = legacyContext(input, maxOutputTokens)
    return { context, maxOutputTokens: input.maxOutputTokens }
  }

  if ("maxOutputTokens" in input) throw new Error("消息和上下文的 maxOutputTokens 请放在生成参数中")
  if ("question" in input || ("messages" in input && "role" in input))
    throw new Error("请传入一条消息或一份完整上下文，不能混用两种输入")
  if ("role" in input && "instruction" in input) throw new Error("instruction 请放在上下文中")

  const context: ModelContext = "messages" in input ? input : { messages: [input] }
  if (context.instruction !== undefined && typeof context.instruction !== "string")
    throw new Error("instruction 必须是字符串")
  if (!Array.isArray(context.messages) || !context.messages.length)
    throw new Error("messages 必须是非空数组")
  const messages = copyMessages(context.messages, "messages")
  if (messages.at(-1)?.role === "assistant") throw new Error("messages 最后一条必须是用户消息或工具结果")
  return { context: { instruction: context.instruction, messages }, maxOutputTokens }
}
