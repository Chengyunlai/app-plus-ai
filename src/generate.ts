import type { ConfigurableModel, GenerateOptions, Model, ModelConfig, ModelInput, ModelResult, ToolCallResult, ToolOptions } from "./types.js"
import { prepareInput, readTools } from "./input.js"
import { resolveEndpoint } from "./endpoint.js"
import { readModelError } from "./error.js"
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
  try {
    return await response.json()
  } catch (error) {
    // 原始解析错误可能包含响应片段。只替换 JSON 错误，保留取消和网络异常。
    if (error instanceof SyntaxError) throw new SyntaxError("模型响应不是有效的 JSON")
    throw error
  }
}

function readLimits(limits: ModelConfig["outputTokenLimits"]) {
  if (limits === undefined) return
  const min = limits?.min === undefined ? 1 : limits.min
  if (!Number.isSafeInteger(min) || min < 1)
    throw new Error("outputTokenLimits.min 必须是正整数")
  if (!Number.isSafeInteger(limits?.max) || limits.max < min)
    throw new Error("outputTokenLimits.max 必须是大于或等于 min 的正整数")
  return { min, max: limits.max }
}

function validateBudget(budget: number, limits?: { min: number; max: number }) {
  if (!Number.isSafeInteger(budget) || budget <= 0)
    throw new Error("maxOutputTokens 必须是正整数")
  if (limits && (budget < limits.min || budget > limits.max))
    throw new Error(`maxOutputTokens 必须在 ${limits.min} 到 ${limits.max} 之间`)
}

/**
 * 创建可复用的模型实例。创建时校验配置，调用 generate 时才发送请求。
 *
 * @param config - 模型名、协议、密钥、可选的服务地址和输出限制。
 * @param send - 发送 HTTP 请求的函数，默认使用 fetch。测试时可传入返回固定响应的函数。
 * @returns 使用当前配置的模型实例。后续修改原配置不会影响已创建的实例。
 * @throws 模型配置无效或把单次生成参数放进模型配置时抛出错误。
 *
 * @example
 * ```ts
 * import { createModel } from "app-plus-ai"
 *
 * async function calculate(apiKey: string, modelId: string) {
 *   const model = createModel({ protocol: "chat", model: modelId, apiKey })
 *   const result = await model.maxOutputTokens(64).generate({ role: "user", content: "12 × 13 等于多少？" })
 *   if (result.finishReason === "length") throw new Error("计算结果可能不完整")
 *   return result.text
 * }
 * ```
 */
export function createModel(config: Omit<ModelConfig, keyof GenerateOptions>, send: Send = fetch): ConfigurableModel {
  validateConfig(config)
  if ("maxOutputTokens" in config || "signal" in config)
    throw new Error("请用 model.maxOutputTokens 设置输出上限，或把 maxOutputTokens 和 signal 传给 model.generate")

  const { protocol, model, apiKey } = config
  const adapter = adapters[protocol]
  const endpoint = resolveEndpoint(config)
  const limits = readLimits(config.outputTokenLimits)

  // 每个实例只保存自己的默认值，多次派生也直接调用同一个生成函数。
  function instance(defaultBudget?: number): ConfigurableModel {
    return {
      maxOutputTokens(tokens) {
        validateBudget(tokens, limits)
        return instance(tokens)
      },
      // 未提供工具时，适配器会拒绝工具调用，因此返回值符合两种重载。
      generate: ((input, options) => generate(input, options, defaultBudget)) as Model["generate"]
    }
  }

  async function generate(
    input: ModelInput,
    options: GenerateOptions & Partial<ToolOptions> = {},
    defaultBudget?: number
  ): Promise<ModelResult | ToolCallResult> {
    const { context, maxOutputTokens = defaultBudget } = prepareInput(input, options.maxOutputTokens)
    if (maxOutputTokens !== undefined) validateBudget(maxOutputTokens, limits)
    else if (protocol === "messages") throw new Error("Messages 需要配置 maxOutputTokens")

    const tools = readTools(options.tools)
    const usesTools = tools !== undefined || context.messages.some(message => message.role === "tool")
    if (usesTools && !adapter.supportsTools) throw new Error(protocol + " 协议暂不支持工具")

    const body = adapter.encode(context, { model, maxOutputTokens, tools })
    const response = await send(endpoint, {
      method: "POST",
      // 避免把携带密钥的请求转发到其他地址。
      redirect: "error",
      signal: options.signal,
      headers: {
        "Content-Type": "application/json",
        ...adapter.headers(apiKey)
      },
      body: JSON.stringify(body)
    })

    if (!response.ok) throw await readModelError(response, options.signal)
    const reply = await readResponse(response)
    const result = adapter.decode(reply, tools !== undefined)
    if (result.finishReason === "stop" && !result.text)
      throw new Error(protocol + " 响应没有文本")
    return result
  }

  return instance()
}

/**
 * 使用一份配置发送一次请求。需要复用同一模型时可改用 createModel。
 *
 * @param input - 单条消息、完整上下文或旧版单轮请求。
 * @param config - 模型配置和本次生成参数。
 * @param send - 发送 HTTP 请求的函数，默认使用 fetch。
 * @returns 回答和结束原因，与 model.generate 一致。
 * @throws 服务返回非 2xx 状态码时抛出 ModelError。配置或输入无效、网络中断、模型拒答或响应格式不受支持时抛出其他错误。
 */
export async function generate(
  input: ModelInput,
  config: ModelConfig,
  send: Send = fetch
): Promise<ModelResult> {
  const { maxOutputTokens, signal, ...settings } = config
  const model = createModel(settings, send)
  return model.generate(input, { maxOutputTokens, signal })
}
