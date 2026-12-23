import assert from "node:assert/strict"
import { test } from "node:test"
import { createModel, generate, ModelError } from "app-plus-ai"

const config = { protocol: "chat", model: "demo", apiKey: "demo" }
const input = { role: "user", content: "12 × 13 等于多少？" }

async function failWith(response, protocol = "chat") {
  const model = createModel({ ...config, protocol }, async () => response)
  try {
    await model.generate(input, { maxOutputTokens: 64 })
  } catch (error) {
    assert.ok(error instanceof ModelError)
    return error
  }
  assert.fail("应抛出 ModelError")
}

for (const protocol of ["chat", "responses", "messages"]) {
  test(protocol + " 请求失败时返回状态码、错误码和等待时间", async () => {
    const body = { error: { type: "rate_limit_error", message: "稍后再试" } }
    const response = Response.json(body, { status: 429, headers: { "Retry-After": "2" } })
    const error = await failWith(response, protocol)
    assert.equal(error.name, "ModelError")
    assert.equal(error.message, "HTTP 429")
    assert.equal(error.status, 429)
    assert.equal(error.code, "rate_limit_error")
    assert.equal(error.retryable, true)
    assert.equal(error.retryAfterMs, 2000)
  })
}

test("只有可能恢复的状态才标记为可重试", async () => {
  for (const status of [408, 409, 429, 500, 503, 529])
    assert.equal((await failWith(new Response(null, { status }))).retryable, true, String(status))
  for (const status of [400, 401, 403, 404, 413, 422])
    assert.equal((await failWith(new Response(null, { status }))).retryable, false, String(status))
})

test("额度用尽时虽然返回 429，也不建议重试", async () => {
  const body = { error: { type: "insufficient_quota", code: "insufficient_quota" } }
  const error = await failWith(Response.json(body, { status: 429 }))
  assert.equal(error.code, "insufficient_quota")
  assert.equal(error.retryable, false)
})

test("错误码优先使用 code，无效时使用 type，都无效时省略", async () => {
  for (const [body, code] of [
    [{ error: { code: "model_not_found", type: "invalid_request_error" } }, "model_not_found"],
    [{ error: { code: null, type: "invalid_request_error" } }, "invalid_request_error"],
    [{ error: { code: 400, type: "bad_request" } }, "bad_request"],
    [{ error: "失败" }, undefined], [{ error: null }, undefined], [{}, undefined], [null, undefined], [[], undefined]
  ]) assert.equal((await failWith(Response.json(body, { status: 400 }))).code, code)
})

test("空正文和 HTML 错误页仍然报告状态码", async () => {
  for (const body of [null, "<html>Bad Gateway</html>"]) {
    const error = await failWith(new Response(body, { status: 502 }))
    assert.equal(error.status, 502)
    assert.equal(error.code, undefined)
  }
})

test("错误对象不包含服务商返回的原文", async () => {
  const secret = "DEMO_PRIVATE_TEXT 用户提问"
  const body = { error: { message: secret, code: secret, type: secret } }
  const error = await failWith(Response.json(body, { status: 400 }))
  assert.equal(error.code, undefined)
  assert.equal(error.cause, undefined)
  assert.doesNotMatch(JSON.stringify(error) + error.stack, /DEMO_PRIVATE_TEXT/)
})

test("Retry-After 支持秒数和 HTTP 日期，忽略无效值", async () => {
  const retryAfter = async value =>
    (await failWith(new Response(null, { status: 503, headers: { "Retry-After": value } }))).retryAfterMs

  assert.equal(await retryAfter("0"), 0)
  assert.equal(await retryAfter("Wed, 21 Oct 2015 07:28:00 GMT"), 0)
  const wait = await retryAfter(new Date(Date.now() + 60_000).toUTCString())
  assert.ok(wait > 50_000 && wait <= 60_000)
  for (const value of ["-5", "1.5", "soon", "soon GMT", "9".repeat(400)])
    assert.equal(await retryAfter(value), undefined, value)
  assert.equal((await failWith(new Response(null, { status: 503 }))).retryAfterMs, undefined)
})

test("读取错误响应时被取消，保留取消原因", async () => {
  const controller = new AbortController()
  const reason = new Error("用户取消")
  const send = async () => new Response(new ReadableStream({
    pull(stream) {
      controller.abort(reason)
      stream.error(reason)
    }
  }, { highWaterMark: 0 }), { status: 500 })
  await assert.rejects(
    generate(input, { ...config, signal: controller.signal }, send),
    error => error === reason
  )
})

test("读取错误响应时连接中断，仍然报告状态码", async () => {
  const body = new ReadableStream({ start(stream) { stream.error(new TypeError("连接中断")) } })
  assert.equal((await failWith(new Response(body, { status: 500 }))).status, 500)
})

test("网络错误保持原样，不会包装成 ModelError", async () => {
  const offline = new TypeError("fetch failed")
  const model = createModel(config, async () => { throw offline })
  await assert.rejects(model.generate(input), error => error === offline)
})
