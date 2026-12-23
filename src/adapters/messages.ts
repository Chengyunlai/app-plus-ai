import {
  type Adapter,
  extractText,
  normalizeFinishReason,
  requireAssistantRole,
  requireObject
} from "./shared.js"

export const messages: Adapter = {
  headers: key => ({
    "x-api-key": key,
    "anthropic-version": "2023-06-01"
  }),
  supportsTools: false,
  encode(context, { model, maxOutputTokens }) {
    return {
      model,
      system: context.instruction,
      messages: context.messages,
      max_tokens: maxOutputTokens
    }
  },

  decode(body) {
    const reply = requireObject(body, "Messages 响应")
    requireAssistantRole(reply.role, "Messages 的 role")
    const text = extractText(reply.content, "text", "Messages 的 content")
    const finishReason = normalizeFinishReason(
      reply.stop_reason, "end_turn", "max_tokens", "Messages 的 stop_reason"
    )
    return { text, finishReason }
  }
}
