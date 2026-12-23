import { createModel, ModelError } from "app-plus-ai"

const config = { protocol: "chat", model: "demo-model", apiKey: "demo" }
const input = { role: "user", content: "12 × 13 等于多少？" }

// 用固定响应模拟两种 429：限流可以稍后重试，额度用尽需要用户处理。
const failures = [
  Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429, headers: { "Retry-After": "2" } }),
  Response.json({ error: { code: "insufficient_quota" } }, { status: 429 })
]
const model = createModel(config, async () => failures.shift())

for (let count = 0; count < 2; count++) {
  try {
    await model.generate(input)
  } catch (error) {
    if (!(error instanceof ModelError)) throw error
    const { status, code, retryable, retryAfterMs } = error
    console.log({ status, code, retryable, retryAfterMs })
  }
}
