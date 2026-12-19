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

function historyMessages(history: readonly ConversationTurn[], maxTurns?: number): ModelMessage[] {
  if (!Array.isArray(history)) throw new Error("history 必须是数组")
  if (maxTurns !== undefined && (!Number.isSafeInteger(maxTurns) || maxTurns < 0))
    throw new Error("maxTurns 必须是非负整数")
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

  return messages
}

function currentMessage(input: ModelMessage, references: readonly string[]): ModelMessage {
  const content = references.length
    ? "参考资料：\n" + references.join("\n") + "\n\n问题：\n" + input.content
    : input.content
  return { role: "user", content }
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
  const messages = historyMessages(history, maxTurns)
  if (!Array.isArray(references)) throw new Error("references 必须是数组")
  for (const [index, text] of references.entries()) {
    if (typeof text !== "string" || !text.trim())
      throw new Error(`references[${index}] 必须是非空字符串`)
  }

  messages.push(currentMessage(input, references))
  return { instruction, messages }
}

/** 一次可加入上下文的内容。文件和日志用 reference，只有应用自己的指令用 instruction。 */
export type ContextPart =
  | ModelMessage
  | {
      /** 应用对本次回答的要求。 */
      readonly kind: "instruction"
      /** 多条指令按添加顺序分行。 */
      readonly text: string
    }
  | {
      /** 附在本轮用户消息中的资料。 */
      readonly kind: "reference"
      /** 发给模型的来源标签，例如文件名。 */
      readonly source: string
      /** 应用选取的正文，例如选中的代码。 */
      readonly text: string
    }
  | {
      /** 一组按时间排列的问答。 */
      readonly kind: "history"
      /** 仅传入本轮需要的历史。 */
      readonly turns: readonly ConversationTurn[]
      /** 在这组问答中保留最近几轮，默认全选。 */
      readonly maxTurns?: number
    }

/** 本轮的上下文。最后加入用户消息，随后可直接交给 model.generate。 */
export interface ContextBuilder extends ModelContext {
  /**
   * 加入一份内容。历史保留问答角色，资料按添加顺序放在当前问题前。
   * @param part - 指令、带来源的资料、历史问答或最后一条 user 消息。
   * @throws 内容无效、问答不完整或已经加入本轮问题时抛出错误。
   */
  add(part: ContextPart): void
  /** 本轮消息。加入用户问题前读取会抛出错误。 */
  readonly messages: readonly ModelMessage[]
}

/**
 * 为一次调用创建上下文。每轮新建一份，应用决定复用哪些内容。
 * @returns 可逐项添加内容的上下文。不会主动读取文件或保存聊天记录。
 *
 * @example
 * ```ts
 * const context = createContext()
 * context.add({ kind: "reference", source: "cart.ts", text: "const prices = [12, 13]" })
 * context.add({ role: "user", content: "商品总价是多少？" })
 * ```
 */
export function createContext(): ContextBuilder {
  const instructions: string[] = []
  const references: string[] = []
  const messages: ModelMessage[] = []
  let complete = false

  function add(part: ContextPart) {
    if (complete) throw new Error("本轮已加入用户问题，请为下一轮创建新上下文")
    if (!part || typeof part !== "object") throw new Error("需要提供上下文内容")
    if ("role" in part) {
      if ("kind" in part) throw new Error("不能混用 role 和 kind")
      const input = userMessage(part, "input")
      messages.push(currentMessage(input, references))
      complete = true
      return
    }
    if (part.kind === "history") {
      const selected = historyMessages(part.turns, part.maxTurns)
      for (const message of selected) messages.push(message)
      return
    }
    if (part.kind !== "instruction" && part.kind !== "reference")
      throw new Error("未知的上下文内容 kind")
    if (typeof part.text !== "string" || !part.text.trim())
      throw new Error("text 必须是非空字符串")
    if (part.kind === "instruction") {
      instructions.push(part.text)
      return
    }
    if (typeof part.source !== "string" || !part.source.trim() || /[\r\n]/.test(part.source))
      throw new Error("source 必须是非空的单行文本")
    references.push("[" + part.source + "]\n" + part.text)
  }

  return {
    add,
    get instruction() {
      return instructions.length ? instructions.join("\n") : undefined
    },
    get messages() {
      if (!complete) throw new Error("上下文缺少本轮用户问题")
      return messages
    }
  }
}
