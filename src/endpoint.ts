import type { ModelConfig } from "./types.js"

const defaultEndpoints: Record<ModelConfig["protocol"], string> = {
  chat: "https://api.openai.com/v1/chat/completions",
  responses: "https://api.openai.com/v1/responses",
  messages: "https://api.anthropic.com/v1/messages"
}

export function resolveEndpoint({ protocol, endpoint }: ModelConfig) {
  if (endpoint === undefined) return defaultEndpoints[protocol]
  if (typeof endpoint !== "string" || !/^https?:\/\//i.test(endpoint) || !URL.canParse(endpoint))
    throw new Error("endpoint 必须是完整的请求地址")
  const url = new URL(endpoint)
  if (url.username || url.password || endpoint.includes("#"))
    throw new Error("endpoint 不能包含用户凭据或片段")
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("远程 endpoint 必须使用 HTTPS")
  return url.href
}
