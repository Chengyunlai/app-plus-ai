import assert from "node:assert/strict"
import { createServer } from "node:http"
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
  test(protocol + " / 自定义地址复用原协议", async () => {
    const endpoint = "https://gateway.example.com/compat/inference?version=1&region=cn"
    const result = await generate(request, { ...config, protocol, endpoint }, async (target, init) => {
      assert.equal(target, endpoint)
      assert.deepEqual(init.headers, { "Content-Type": "application/json", ...headers })
      assert.deepEqual(JSON.parse(init.body), body)
      return Response.json(reply("5", "length"))
    })
    assert.deepEqual(result, { text: "5", finishReason: "length" })
  })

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

test("无效地址不会发送请求或回退到官方地址", async () => {
  const send = () => assert.fail("不应发送请求")
  for (const endpoint of [
    "", null, "/relative", "ftp://example.com", "http://example.com",
    "https://", "https://user:pass@example.com", "https://example.com/#path"
  ]) {
    await assert.rejects(generate(request, { ...config, endpoint }, send), /endpoint/)
  }
})

test("本地兼容服务通过 fetch 收到完整路径和原协议的请求", async t => {
  let received
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    received = { method: req.method, path: req.url, auth: req.headers.authorization, body }
    res.end(JSON.stringify(cases[0].reply("56", "stop")))
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  t.after(() => server.close())
  const path = "/tenant/a/chat?version=2"
  const endpoint = `http://127.0.0.1:${server.address().port}${path}`
  const result = await generate(request, { ...config, endpoint })
  assert.deepEqual(result, { text: "56", finishReason: "stop" })
  assert.equal(received.method, "POST")
  assert.equal(received.path, path)
  assert.equal(received.auth, "Bearer demo")
  assert.deepEqual(JSON.parse(received.body), cases[0].body)
})

test("JavaScript 调用方传入无效字段时，发送前报出字段名", async () => {
  const send = () => assert.fail("不应发送请求")
  for (const [field, value] of [
    ["question", undefined], ["question", "  "], ["question", 42],
    ["instruction", {}], ["instruction", undefined]
  ]) {
    await assert.rejects(generate({ ...request, [field]: value }, config, send), new RegExp(field))
  }
  for (const [field, value] of [
    ["model", 123], ["apiKey", {}], ["protocol", ["chat"]]
  ]) {
    await assert.rejects(generate(request, { ...config, [field]: value }, send), new RegExp(field))
  }
})

test("解析非法 JSON 时，错误信息不包含原始响应", async () => {
  const send = async () => new Response("DEMO_PRIVATE_TEXT")
  await assert.rejects(generate(request, config, send), error => {
    assert.ok(error instanceof SyntaxError)
    assert.match(error.message, /JSON/)
    assert.doesNotMatch(error.message, /DEMO_PRIVATE_TEXT/)
    return true
  })
})

test("读取响应时被取消，保留取消原因", async () => {
  const aborted = new DOMException("取消", "AbortError")
  const send = async () => new Response(new ReadableStream({
    start(controller) { controller.error(aborted) }
  }))
  await assert.rejects(generate(request, config, send), error => error === aborted)
})

test("Chat Completions 允许空工具列表，拒绝实际工具调用和旧式函数调用", async () => {
  const reply = fields => ({
    choices: [{ message: { role: "assistant", content: "56", ...fields }, finish_reason: "stop" }]
  })
  const result = await decode("chat", reply({ tool_calls: [] }))
  assert.deepEqual(result, { text: "56", finishReason: "stop" })
  await assert.rejects(decode("chat", reply({ tool_calls: [{ type: "function" }] })), /工具/)
  await assert.rejects(decode("chat", reply({ function_call: { name: "test" } })), /工具/)
  await assert.rejects(decode("chat", reply({ tool_calls: {} })), /tool_calls/)
})

test("Chat Completions 仅在达到上限时将 null 正文视为尚未输出", async () => {
  const message = { role: "assistant", content: null }
  const truncated = await decode("chat", { choices: [{ message, finish_reason: "length" }] })
  assert.deepEqual(truncated, { text: "", finishReason: "length" })
  await assert.rejects(decode("chat", { choices: [{ message, finish_reason: "stop" }] }), /content/)
  await assert.rejects(decode("chat", { choices: [{ message: {}, finish_reason: "length" }] }), /content/)
})

test("响应明确标记为用户消息时，三种协议都不能当成模型回答", async () => {
  const message = { type: "message", role: "user", content: [{ type: "output_text", text: "56" }] }
  await assert.rejects(decode("responses", { status: "completed", output: [message] }), /role/)
  await assert.rejects(decode("chat", {
    choices: [{ message: { role: "user", content: "56" }, finish_reason: "stop" }]
  }), /role/)
  await assert.rejects(decode("messages", {
    role: "user", stop_reason: "end_turn", content: [{ type: "text", text: "56" }]
  }), /role/)
})

test("Responses 合并文本时跳过推理项，保留消息与文本块的顺序", async () => {
  const block = text => ({ type: "output_text", text })
  const output = [
    { type: "reasoning" },
    { type: "message", content: [block("1"), block("5")] },
    { type: "message", content: [block("6")] }
  ]
  assert.deepEqual(await decode("responses", { status: "completed", output }), {
    text: "156", finishReason: "stop"
  })
})

test("Responses 不能把未完成的消息当成正常结束", async () => {
  const message = { type: "message", status: "incomplete", content: [{ type: "output_text", text: "5" }] }
  await assert.rejects(decode("responses", { status: "completed", output: [message] }), /status/)
  const truncated = await decode("responses", {
    status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [message]
  })
  assert.deepEqual(truncated, { text: "5", finishReason: "length" })
})

test("格式错误提示能定位协议和具体字段", async () => {
  await assert.rejects(decode("chat", {}), /Chat Completions.*choices/)
  await assert.rejects(decode("responses", {
    status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text" }] }]
  }), /Responses.*output\[1\]\.content\[0\]\.text/)
  await assert.rejects(decode("messages", { stop_reason: "end_turn" }), /Messages.*content/)
})
