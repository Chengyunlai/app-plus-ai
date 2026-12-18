/** 一次单轮文本生成请求，与具体模型协议无关。 */
export type ModelRequest = {
  /** 告诉模型如何回答，例如“只返回计算结果”。 */
  instruction: string
  /** 用户本次提交的问题或待处理的文本。 */
  question: string
  /** 本次生成允许使用的最大 token 数，必须是正整数。 */
  maxOutputTokens: number
}

/** 从模型响应中提取的文本和结束原因。 */
export type ModelResult = {
  /** 模型已生成的文本。达到输出上限时，文本可能不完整，也可能为空。 */
  text: string
  /** `stop` 表示正常结束，`length` 表示达到输出上限。解析结构化数据前应先检查此值。 */
  finishReason: "stop" | "length"
}

type Adapter = {
  headers: (key: string) => Record<string, string>
  encode: (input: ModelRequest, model: string) => object
  decode: (body: unknown) => ModelResult
}

// 只处理单轮纯文本，拒绝未支持的响应，避免把半段回答当成完整结果。
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("缺少对象")
  return value as Record<string, unknown>
}

function items(value: unknown) {
  if (!Array.isArray(value)) throw new Error("缺少数组")
  return value.map(object)
}

function text(value: unknown) {
  if (typeof value !== "string") throw new Error("缺少文本")
  return value
}

function blocks(content: unknown, type: string) {
  return items(content).map(block => {
    if (block.type !== type) throw new Error("仅支持纯文本")
    return text(block.text)
  }).join("")
}

function finish(reason: unknown, stop: string, limit: string): ModelResult["finishReason"] {
  if (reason === stop) return "stop"
  if (reason === limit) return "length"
  throw new Error("不支持的结束原因")
}

function bearer(key: string) {
  return { Authorization: "Bearer " + key }
}

export const chat: Adapter = {
  headers: bearer,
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
    const choice = items(object(body).choices)[0]
    if (!choice) throw new Error("缺少候选回答")
    const message = object(choice.message)
    if (message.refusal || message.tool_calls != null)
      throw new Error("模型拒绝回答或请求调用工具")
    return {
      text: text(message.content),
      finishReason: finish(choice.finish_reason, "stop", "length")
    }
  }
}

export const responses: Adapter = {
  headers: bearer,
  encode(input, model) {
    return {
      model,
      instructions: input.instruction,
      input: input.question,
      max_output_tokens: input.maxOutputTokens
    }
  },
  decode(body) {
    const reply = object(body)
    const messages = items(reply.output)
      .filter(item => item.type !== "reasoning")
    if (messages.some(item => item.type !== "message"))
      throw new Error("仅支持文本消息")
    const answer = messages.map(message =>
      blocks(message.content, "output_text")
    ).join("")
    if (reply.status === "incomplete" &&
        object(reply.incomplete_details).reason === "max_output_tokens")
      return { text: answer, finishReason: "length" }
    if (reply.status !== "completed" || !messages.length)
      throw new Error("没有正常完成的消息")
    return { text: answer, finishReason: "stop" }
  }
}

export const messages: Adapter = {
  headers: key => ({
    "x-api-key": key,
    "anthropic-version": "2023-06-01"
  }),
  encode(input, model) {
    return {
      model,
      system: input.instruction,
      messages: [
        { role: "user", content: input.question }
      ],
      max_tokens: input.maxOutputTokens
    }
  },
  decode(body) {
    const reply = object(body)
    return {
      text: blocks(reply.content, "text"),
      finishReason: finish(reply.stop_reason, "end_turn", "max_tokens")
    }
  }
}

export const adapters = { chat, responses, messages }

const defaultEndpoints: Record<keyof typeof adapters, string> = {
  chat: "https://api.openai.com/v1/chat/completions",
  responses: "https://api.openai.com/v1/responses",
  messages: "https://api.anthropic.com/v1/messages"
}

/** 服务端调用模型所需的协议、连接信息和取消信号。 */
export type ModelConfig = {
  /**
   * 包含路径的完整请求地址。省略时使用对应协议的官方地址。
   * 只使用可信地址，远程服务须使用 HTTPS。本机调试可用 HTTP。
   */
  endpoint?: string
  /** 选择请求和响应格式。`chat`、`responses` 和 `messages` 分别对应 Chat Completions、Responses 和 Messages。 */
  protocol: keyof typeof adapters
  /** 服务商提供的模型 ID，需支持所选协议。 */
  model: string
  /** 发往目标服务的 API 密钥，只在服务端配置。 */
  apiKey: string
  /** 用于取消请求或设置超时。省略时由底层发送函数控制请求时限。 */
  signal?: AbortSignal
}

function resolveEndpoint({ protocol, endpoint }: ModelConfig) {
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

type Send = (url: string, init: RequestInit) => Promise<Response>

/**
 * 向模型发送一次非流式文本请求，返回回答和结束原因。
 *
 * @param input - 回答要求、用户问题和输出上限。
 * @param config - 模型协议、请求地址和鉴权等服务端配置。
 * @param send - 发送 HTTP 请求的函数，默认使用 `fetch`。测试时可传入返回固定响应的函数。
 * @returns 生成结果。达到输出上限时仍会返回结果，`finishReason` 为 `length`。
 * @throws 配置或输出上限无效、请求失败、模型拒答或响应格式不受支持时抛出错误。
 *
 * @example
 * ```ts
 * import { generate, type ModelConfig } from "app-plus-ai"
 *
 * async function calculate(config: ModelConfig) {
 *   const result = await generate({
 *     instruction: "只返回计算结果。",
 *     question: "12 × 13 等于多少？",
 *     maxOutputTokens: 128
 *   }, config)
 *   if (result.finishReason === "length") throw new Error("计算结果可能不完整")
 *   return result.text
 * }
 * ```
 */
export async function generate(
  input: ModelRequest, config: ModelConfig, send: Send = fetch
): Promise<ModelResult> {
  if (!Object.hasOwn(adapters, config.protocol))
    throw new Error("不支持的模型协议")
  if (!config.model?.trim() || !config.apiKey?.trim())
    throw new Error("缺少模型名或 API 密钥")
  if (!Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens <= 0)
    throw new Error("maxOutputTokens 必须是正整数")
  const adapter = adapters[config.protocol]
  const endpoint = resolveEndpoint(config)
  const body = adapter.encode(input, config.model)
  const response = await send(endpoint, {
    method: "POST",
    redirect: "error",
    signal: config.signal,
    headers: {
      "Content-Type": "application/json",
      ...adapter.headers(config.apiKey)
    },
    body: JSON.stringify(body)
  })
  if (!response.ok) throw new Error("HTTP " + response.status)
  const result = adapter.decode(await response.json())
  if (result.finishReason === "stop" && !result.text)
    throw new Error("响应没有文本")
  return result
}
