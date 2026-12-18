import type { ModelContext, ModelMessage, ModelResult } from "./types.js"

/** 一轮问答。保留原始用户消息和模型返回的结束原因，方便选择历史时检查回答是否被截断。 */
export interface ConversationTurn {
  /** 当时的用户消息。避免把临时拼入的参考资料也存成用户的问题。 */
  readonly input: ModelMessage
  /** 当时的模型结果。只有正常结束且包含正文的结果才能作为完整回答发送。 */
  readonly result: ModelResult
}

/** 组成一次文本请求所需的内容。调用方决定本轮可以使用哪些历史和资料。 */
export interface ContextOptions {
  /** 本轮的用户消息。 */
  readonly input: ModelMessage
  /** 本轮指令。省略时不设置指令。 */
  readonly instruction?: string
  /** 按时间从早到晚排列的问答。省略时只发送本轮内容。 */
  readonly history?: readonly ConversationTurn[]
  /** 最多保留最近几轮历史问答。省略时保留传入的全部历史，0 表示不带历史。 */
  readonly maxTurns?: number
  /** 按给定顺序附在本轮问题前的文本资料。省略或传入空数组时保留原问题。 */
  readonly references?: readonly string[]
}

function userMessage(input: ModelMessage, field: string): ModelMessage {
  if (input?.role !== "user") throw new Error(field + ".role 必须是 user")
  if (typeof input.content !== "string" || !input.content.trim())
    throw new Error(field + ".content 必须是非空字符串")
  return { role: "user", content: input.content }
}

/**
 * 把选中的历史问答、参考资料和当前问题组成一次请求的上下文。
 * 不保存对话，也不按 token 数裁剪。参考资料属于用户消息，不会写进系统指令。
 *
 * @param options - 本轮输入和可选的指令、历史、轮数上限、参考资料。
 * @returns 可直接传给 model.generate 的新上下文。原消息和历史记录保持不变。
 * @throws 本轮输入、轮数或资料无效，或选中的历史问答不完整时抛出错误。
 *
 * @example
 * ```ts
 * const context = composeContext({
 *   input: { role: "user", content: "再加 4 呢？" },
 *   history: [{
 *     input: { role: "user", content: "12 × 13 等于多少？" },
 *     result: { text: "156", finishReason: "stop" }
 *   }]
 * })
 * ```
 */
export function composeContext(options: ContextOptions): ModelContext {
  if (!options || typeof options !== "object") throw new Error("需要提供上下文参数")
  const { instruction, history = [], maxTurns, references = [] } = options
  const input = userMessage(options.input, "input")
  if (instruction !== undefined && typeof instruction !== "string")
    throw new Error("instruction 必须是字符串")
  if (!Array.isArray(history)) throw new Error("history 必须是数组")
  if (maxTurns !== undefined && (!Number.isSafeInteger(maxTurns) || maxTurns < 0))
    throw new Error("maxTurns 必须是非负整数")
  if (!Array.isArray(references)) throw new Error("references 必须是数组")
  for (const [index, text] of references.entries()) {
    if (typeof text !== "string" || !text.trim())
      throw new Error(`references[${index}] 必须是非空字符串`)
  }

  const messages: ModelMessage[] = []
  const start = maxTurns === undefined ? 0 : Math.max(0, history.length - maxTurns)
  for (let index = start; index < history.length; index++) {
    const turn = history[index]
    const question = userMessage(turn?.input, `history[${index}].input`)
    const result = turn.result
    if (result?.finishReason !== "stop" || typeof result.text !== "string" || !result.text.trim())
      throw new Error(`history[${index}].result 必须是正常结束且有正文的回答`)
    messages.push(question, { role: "assistant", content: result.text })
  }

  const content = references.length
    ? "参考资料：\n" + references.join("\n") + "\n\n问题：\n" + input.content
    : input.content
  messages.push({ role: "user", content })
  return { instruction, messages }
}
