import {
  type Adapter,
  createBearerHeaders,
  extractText,
  requireAssistantRole,
  requireObject,
  requireObjectArray
} from "./shared.js"

export const responses: Adapter = {
  headers: createBearerHeaders,
  supportsTools: false,
  encode(context, { model, maxOutputTokens }) {
    // 单条用户消息保留原有的字符串写法，多轮输入保留每条消息的角色。
    const [first] = context.messages
    const input = first && context.messages.length === 1 ? first.content : context.messages
    return { model, instructions: context.instruction, input, max_output_tokens: maxOutputTokens }
  },

  decode(body) {
    const reply = requireObject(body, "Responses 响应")
    const finishReason = readFinishReason(reply)
    const output = requireObjectArray(reply.output, "Responses 的 output")
    let text = ""

    // output 可能先返回推理项，再返回一条或多条消息。只拼接消息正文。
    for (const [index, item] of output.entries()) {
      if (item.type === "reasoning") continue
      const path = `Responses 的 output[${index}]`
      if (item.type !== "message") throw new Error(path + ".type 仅支持文本消息")
      requireAssistantRole(item.role, path + ".role")
      const complete = item.status === undefined || item.status === "completed"
      const truncated = item.status === "incomplete" && finishReason === "length"
      if (!complete && !truncated) throw new Error(path + ".status 与响应的结束原因不符")
      text += extractText(item.content, "output_text", path + ".content")
    }
    return { text, finishReason }
  }
}

function readFinishReason(reply: Record<string, unknown>) {
  if (reply.status === "completed") return "stop"
  if (reply.status === "incomplete") {
    const details = requireObject(reply.incomplete_details, "Responses 的 incomplete_details")
    if (details.reason === "max_output_tokens") return "length"
  }
  throw new Error("Responses 没有正常完成，请检查 status 和 incomplete_details.reason")
}
