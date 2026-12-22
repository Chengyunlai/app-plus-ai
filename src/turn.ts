import type { ModelMessage, ModelResult } from "./types.js"

/** 一轮问答。保留原始用户消息和模型返回的结束原因，方便选择历史时检查回答是否被截断。 */
export interface ConversationTurn {
  /** 当时的用户消息。避免把临时拼入的参考资料也存成用户的问题。 */
  readonly input: ModelMessage
  /** 当时的模型结果。只有正常结束且包含正文的结果才能作为完整回答发送。 */
  readonly result: ModelResult
}

/** 校验用户消息并复制协议字段，保留原文。 */
export function userMessage(input: ModelMessage, field: string): ModelMessage {
  if (input?.role !== "user") throw new Error(field + ".role 必须是 user")
  if (typeof input.content !== "string" || !input.content.trim())
    throw new Error(field + ".content 必须是非空字符串")
  return { role: "user", content: input.content }
}

/** 会话和历史消息共用同一条规则，只有完整问答才能用于追问。 */
export function copyTurn(turn: ConversationTurn, field: string): ConversationTurn {
  const input = userMessage(turn?.input, field + ".input")
  const result = turn.result
  if (result?.finishReason !== "stop" || typeof result.text !== "string" || !result.text.trim())
    throw new Error(field + ".result 必须是正常结束且有正文的回答")
  return { input, result: { text: result.text, finishReason: result.finishReason } }
}
