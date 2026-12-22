import { copyTurn, type ConversationTurn } from "./turn.js"

/** 同一段对话中已完成的问答。每次调用模型时，由应用选择要带上的历史。 */
export interface Session {
  /** 按追加顺序排列的只读快照。后续追加不会改变已取出的快照。 */
  readonly turns: readonly ConversationTurn[]

  /**
   * 记录一轮完整问答。请传入用户原始消息，避免把临时资料存进历史。
   * @param turn - 用户消息和对应的模型结果。
   * @throws 消息无效、结果被截断或没有正文时抛出错误，会话保持原样。
   */
  append(turn: ConversationTurn): void
}

/**
 * 创建一段独立的内存会话。应用负责保存会话实例和在收到回答后追加问答。
 * @returns 初始为空的会话。不会自动发送请求或写入磁盘。
 *
 * @example
 * ```ts
 * const session = createSession()
 * session.append({
 *   input: { role: "user", content: "12 × 13 等于多少？" },
 *   result: { text: "156", finishReason: "stop" }
 * })
 * const context = composeContext({
 *   history: session.turns,
 *   input: { role: "user", content: "再加 4 呢？" }
 * })
 * ```
 */
export function createSession(): Session {
  const turns: ConversationTurn[] = []

  return {
    get turns() {
      return Object.freeze(turns.slice())
    },
    append(turn) {
      const saved = copyTurn(turn, "turn")
      Object.freeze(saved.input)
      Object.freeze(saved.result)
      turns.push(Object.freeze(saved))
    }
  }
}
