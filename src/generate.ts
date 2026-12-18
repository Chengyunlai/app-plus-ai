import type { ModelConfig, ModelInput, ModelResult } from "./types.js"
import { prepareInput } from "./input.js"
import { resolveEndpoint } from "./endpoint.js"
import { chat } from "./adapters/chat-completions.js"
import { responses } from "./adapters/responses.js"
import { messages } from "./adapters/messages.js"

const adapters = { chat, responses, messages }

type Send = (url: string, init: RequestInit) => Promise<Response>

// JavaScript 调用方和外部配置不受 TypeScript 的类型约束。
function validateConfig(config: ModelConfig) {
  if (typeof config?.protocol !== "string" || !Object.hasOwn(adapters, config.protocol))
    throw new Error("protocol 指定了不支持的模型协议")
  if (typeof config.model !== "string" || !config.model.trim())
    throw new Error("model 必须是非空的模型名")
  if (typeof config.apiKey !== "string" || !config.apiKey.trim())
    throw new Error("apiKey 必须是非空的 API 密钥")
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error("HTTP " + response.status)
  try {
    return await response.json()
  } catch (error) {
    // 原始解析错误可能包含响应片段。只替换 JSON 错误，保留取消和网络异常。
    if (error instanceof SyntaxError) throw new SyntaxError("模型响应不是有效的 JSON")
    throw error
  }
}

/**
 * 向模型发送一次非流式文本请求，返回回答和结束原因。
 *
 * @param input - 一条用户消息，或包含指令、历史消息和本轮问题的上下文。
 * @param config - 模型连接信息和本轮输出预算。
 * @param send - 发送 HTTP 请求的函数，默认使用 `fetch`。测试时可传入返回固定响应的函数。
 * @returns 生成结果。达到输出上限时仍会返回结果，`finishReason` 为 `length`。
 * @throws 输入或配置无效、请求失败、模型拒答或响应格式不受支持时抛出错误。
 *
 * @example
 * ```ts
 * import { generate, type ModelConfig } from "app-plus-ai"
 *
 * async function calculate(config: ModelConfig) {
 *   const input = { role: "user", content: "12 × 13 等于多少？" } as const
 *   const result = await generate({ instruction: "只返回计算结果。", messages: [input] }, config)
 *   if (result.finishReason === "length") throw new Error("计算结果可能不完整")
 *   return result.text
 * }
 * ```
 */
export async function generate(
  input: ModelInput,
  config: ModelConfig,
  send: Send = fetch
): Promise<ModelResult> {
  validateConfig(config)
  const { context, maxOutputTokens } = prepareInput(input, config)

  const adapter = adapters[config.protocol]
  const endpoint = resolveEndpoint(config)
  const body = adapter.encode(context, config.model, maxOutputTokens)
  const response = await send(endpoint, {
    method: "POST",
    // 避免把携带密钥的请求转发到其他地址。
    redirect: "error",
    signal: config.signal,
    headers: {
      "Content-Type": "application/json",
      ...adapter.headers(config.apiKey)
    },
    body: JSON.stringify(body)
  })

  const reply = await readResponse(response)
  const result = adapter.decode(reply)
  if (result.finishReason === "stop" && !result.text)
    throw new Error(config.protocol + " 响应没有文本")
  return result
}
