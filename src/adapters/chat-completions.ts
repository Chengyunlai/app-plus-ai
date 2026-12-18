import {
  type Adapter,
  createBearerHeaders,
  normalizeFinishReason,
  requireAssistantRole,
  requireObject,
  requireObjectArray,
  requireString
} from "./shared.js"

export const chat: Adapter = {
  headers: createBearerHeaders,
  encode(input, model) {
    return {
      model,
      messages: [
        { role: "system", content: input.instruction },
        { role: "user", content: input.question }
      ],
      max_completion_tokens: input.maxOutputTokens
    }
  },

  decode(body) {
    const response = requireObject(body, "Chat Completions 响应")
    const choices = requireObjectArray(response.choices, "Chat Completions 响应中的 choices")
    const choice = choices[0]
    if (!choice) throw new Error("Chat Completions 的 choices 缺少候选回答")

    const path = "Chat Completions 的 choices[0].message"
    const message = requireObject(choice.message, path)
    requireAssistantRole(message.role, path + ".role")
    if (message.refusal) throw new Error("Chat Completions 模型拒绝回答")

    // 有些兼容服务在纯文本回答中也会带上空的 tool_calls。
    const tools = requireObjectArray(message.tool_calls ?? [], path + ".tool_calls")
    if (tools.length || message.function_call != null)
      throw new Error("Chat Completions 暂不支持工具调用")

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
