import assert from "node:assert/strict"
import { test } from "node:test"
import { generate } from "app-plus-ai"

const request = { instruction: "只返回数字", question: "7 × 8", maxOutputTokens: 64 }
const model = "demo-model"
const user = { role: "user", content: request.question }
const config = { protocol: "chat", model, apiKey: "demo" }
const bearer = { Authorization: "Bearer demo" }

const cases = [
  {
    protocol: "chat",
    url: "https://api.openai.com/v1/chat/completions",
    headers: bearer,
    body: {
      model, messages: [{ role: "system", content: request.instruction }, user],
      max_completion_tokens: 64
    },
    reply: (content, finish_reason) => ({
      choices: [{ message: { role: "assistant", content }, finish_reason }]
    })
  },
  {
    protocol: "responses",
    url: "https://api.openai.com/v1/responses",
    headers: bearer,
    body: { model, instructions: request.instruction, input: request.question, max_output_tokens: 64 },
    reply: (text, reason) => ({
      ...(reason === "stop"
        ? { status: "completed" }
        : { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }),
      output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text }] }]
    })
  },
  {
    protocol: "messages",
    url: "https://api.anthropic.com/v1/messages",
    headers: { "x-api-key": "demo", "anthropic-version": "2023-06-01" },
    body: { model, system: request.instruction, messages: [user], max_tokens: 64 },
    reply: (text, reason) => ({
      content: Array.from(text, char => ({ type: "text", text: char })),
      stop_reason: reason === "stop" ? "end_turn" : "max_tokens"
    })
  }
]

for (const { protocol, url, headers, body, reply } of cases) {
  for (const [finishReason, text] of [["stop", "56"], ["length", "5"]]) {
    test(protocol + " / " + finishReason, async () => {
      const signal = new AbortController().signal
      const result = await generate(request, { ...config, protocol, signal }, async (target, init) => {
        assert.equal(target, url)
        assert.equal(init.method, "POST")
        assert.equal(init.redirect, "error")
        assert.equal(init.signal, signal)
        assert.deepEqual(init.headers, { "Content-Type": "application/json", ...headers })
        assert.deepEqual(JSON.parse(init.body), body)
        return Response.json(reply(text, finishReason))
      })
      assert.deepEqual(result, { text, finishReason })
    })
  }
}

function decode(protocol, wire) {
  return generate(request, { ...config, protocol }, async () => Response.json(wire))
}

test("输出上限也可能在产生正文前耗尽", async () => {
  const result = await decode("responses", {
    status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: []
  })
  assert.deepEqual(result, { text: "", finishReason: "length" })
})

test("内容过滤、拒答和工具调用都不能算作纯文本回答", async () => {
  await assert.rejects(decode("responses", {
    status: "incomplete", incomplete_details: { reason: "content_filter" }, output: []
  }), /没有正常完成/)
  await assert.rejects(decode("chat", {
    choices: [{ message: { refusal: "refused" }, finish_reason: "stop" }]
  }), /拒绝/)
  await assert.rejects(decode("messages", {
    content: [{ type: "tool_use" }], stop_reason: "tool_use"
  }), /纯文本/)
  await assert.rejects(decode("responses", {
    status: "completed", output: [{ type: "function_call" }]
  }), /文本消息/)
})

test("无效响应不能返回成功", async () => {
  await assert.rejects(decode("chat", { choices: [] }), /候选/)
  await assert.rejects(decode("messages", { content: [], stop_reason: "end_turn" }), /没有文本/)
  await assert.rejects(decode("messages", { content: [], stop_reason: "unknown" }), /结束原因/)
  await assert.rejects(generate(request, config, async () => new Response("oops")), SyntaxError)
  await assert.rejects(generate(request, config, async () => new Response(null, { status: 429 })), /HTTP 429/)
})

test("无效配置或输出上限在发送前报错", async () => {
  const send = () => assert.fail("不应发送请求")
  await assert.rejects(generate(request, { ...config, apiKey: "" }, send), /密钥/)
  await assert.rejects(generate(request, { ...config, protocol: "constructor" }, send), /协议/)
  await assert.rejects(generate({ ...request, maxOutputTokens: 0 }, config, send), /正整数/)
})
