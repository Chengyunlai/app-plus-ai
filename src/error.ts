/**
 * 模型服务返回非 2xx 状态码时抛出的错误。
 * 网络中断、取消请求和响应格式错误不属于此类，会抛出其他错误。
 *
 * @remarks
 * 错误信息只包含状态码。服务商的错误原文可能带有用户内容，不会保存在错误对象中。
 *
 * @example
 * ```ts
 * import { ModelError, type Model } from "app-plus-ai"
 *
 * async function ask(model: Model, content: string) {
 *   try {
 *     return await model.generate({ role: "user", content })
 *   } catch (error) {
 *     if (error instanceof ModelError && error.retryable)
 *       console.warn("服务暂时不可用，可在稍后重试", error.retryAfterMs)
 *     throw error
 *   }
 * }
 * ```
 */
export class ModelError extends Error {
  /** 固定为 `ModelError`，方便在日志中识别。 */
  override readonly name = "ModelError"
  /** 服务返回的 HTTP 状态码，例如 429。 */
  readonly status: number
  /** 服务商的错误码，例如 `insufficient_quota`。响应中没有可识别的错误码时为 undefined。 */
  readonly code?: string
  /** 稍后重试同一请求是否可能成功。App+AI 不会自动重试，由应用决定是否重试和重试几次。 */
  readonly retryable: boolean
  /** 服务要求的最短等待时间，单位为毫秒。服务没有给出有效的 Retry-After 时为 undefined。 */
  readonly retryAfterMs?: number

  /**
   * 根据响应状态创建错误，并判断是否适合重试。
   *
   * @param status - HTTP 状态码。
   * @param details - 可选的服务商错误码和等待时间，等待时间的单位为毫秒。
   */
  constructor(status: number, details: { code?: string; retryAfterMs?: number } = {}) {
    super("HTTP " + status)
    this.status = status
    this.code = details.code
    this.retryable = isRetryable(status, details.code)
    this.retryAfterMs = details.retryAfterMs
  }
}

function isRetryable(status: number, code?: string) {
  // 额度用尽也返回 429，但等待不会恢复，需要用户处理账单。
  if (code === "insufficient_quota") return false
  return status === 408 || status === 409 || status === 429 || status >= 500
}

/** 把失败的 HTTP 响应转换成 ModelError。读取响应时被取消则抛出取消原因。 */
export async function readModelError(response: Response, signal?: AbortSignal): Promise<ModelError> {
  const retryAfterMs = readRetryAfter(response.headers.get("retry-after"))
  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    if (signal?.aborted) throw error
    // 网关可能返回 HTML 或空正文。状态码已经能说明失败，无需再报解析错误。
  }
  return new ModelError(response.status, { code: readCode(body), retryAfterMs })
}

function readCode(body: unknown): string | undefined {
  const error = (body as { error?: { code?: unknown; type?: unknown } } | null | undefined)?.error
  // OpenAI 的 code 比 type 更具体，但可能为 null。Anthropic 只提供 type。
  return [error?.code, error?.type].find(isErrorCode)
}

function isErrorCode(value: unknown): value is string {
  // 只接受标识符，避免兼容服务把包含用户内容的说明放进错误码。
  return typeof value === "string" && /^[A-Za-z][\w.-]{0,63}$/.test(value)
}

// Retry-After 可以是秒数，也可以是 HTTP 日期。
function readRetryAfter(value: string | null): number | undefined {
  if (value === null) return
  if (/^\d+$/.test(value)) {
    const milliseconds = Number(value) * 1000
    return Number.isSafeInteger(milliseconds) ? milliseconds : undefined
  }
  // Date.parse 会把 "-5" 这类无效值也解析成日期，先确认是 HTTP 日期。
  if (!value.endsWith(" GMT")) return
  const time = Date.parse(value)
  return Number.isNaN(time) ? undefined : Math.max(0, time - Date.now())
}
