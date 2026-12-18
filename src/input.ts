import type { ModelConfig, ModelContext, ModelInput, ModelMessage, ModelRequest } from "./types.js"

function validateBudget(budget: number | undefined, config: ModelConfig) {
  const limits = config.outputTokenLimits
  const min = limits?.min === undefined ? 1 : limits.min
  if (limits !== undefined) {
    if (!Number.isSafeInteger(min) || min < 1)
      throw new Error("outputTokenLimits.min 必须是正整数")
    if (!Number.isSafeInteger(limits?.max) || limits.max < min)
      throw new Error("outputTokenLimits.max 必须是大于或等于 min 的正整数")
  }

  if (budget === undefined) {
    if (config.protocol === "messages") throw new Error("Messages 需要配置 maxOutputTokens")
    return
  }
  if (!Number.isSafeInteger(budget) || budget <= 0)
    throw new Error("maxOutputTokens 必须是正整数")
  if (limits && (budget < min || budget > limits.max))
    throw new Error(`maxOutputTokens 必须在 ${min} 到 ${limits.max} 之间`)
}

function normalizeMessage(message: ModelMessage, index: number): ModelMessage {
  if (message?.role !== "user" && message?.role !== "assistant")
    throw new Error(`messages[${index}].role 必须是 user 或 assistant`)
  if (typeof message.content !== "string" || !message.content.trim())
    throw new Error(`messages[${index}].content 必须是非空字符串`)
  // 只转发协议字段，保留原始空白和顺序，避免把应用的本地元数据写进提示词。
  return { role: message.role, content: message.content }
}

// 兼容旧版单轮请求。其余流程只处理消息和上下文。
function legacyContext(input: ModelRequest, budget?: number): ModelContext {
  if (typeof input.instruction !== "string") throw new Error("instruction 必须是字符串")
  if (typeof input.question !== "string" || !input.question.trim())
    throw new Error("question 必须是非空字符串")
  if (input.maxOutputTokens === undefined) throw new Error("旧版请求缺少 maxOutputTokens")
  if (budget !== undefined && budget !== input.maxOutputTokens)
    throw new Error("input 和 config 的 maxOutputTokens 不一致")
  return { instruction: input.instruction, messages: [{ role: "user", content: input.question }] }
}

export function prepareInput(input: ModelInput, config: ModelConfig) {
  if (!input || typeof input !== "object") throw new Error("input 必须是消息或上下文")
  if (!("messages" in input) && !("role" in input)) {
    const context = legacyContext(input, config.maxOutputTokens)
    validateBudget(input.maxOutputTokens, config)
    return { context, maxOutputTokens: input.maxOutputTokens }
  }

  if ("maxOutputTokens" in input) throw new Error("消息和上下文的 maxOutputTokens 请放在 config 中")
  if ("question" in input || ("messages" in input && "role" in input))
    throw new Error("请传入一条消息或一份完整上下文，不能混用两种输入")
  if ("role" in input && "instruction" in input) throw new Error("instruction 请放在上下文中")

  const context: ModelContext = "messages" in input ? input : { messages: [input] }
  if (context.instruction !== undefined && typeof context.instruction !== "string")
    throw new Error("instruction 必须是字符串")
  if (!Array.isArray(context.messages) || !context.messages.length)
    throw new Error("messages 必须是非空数组")
  const messages = Array.from(context.messages, normalizeMessage)
  if (messages.at(-1)?.role !== "user") throw new Error("messages 最后一条必须是用户消息")
  const maxOutputTokens = config.maxOutputTokens
  validateBudget(maxOutputTokens, config)
  return { context: { instruction: context.instruction, messages }, maxOutputTokens }
}
