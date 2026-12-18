import assert from "node:assert/strict"
import { test } from "node:test"
import { createModel, generate } from "app-plus-ai"

const config = { protocol: "chat", model: "demo", apiKey: "demo" }
const input = { role: "user", content: "12 × 13 等于多少？" }
const message = { role: "assistant", content: "156" }
const replies = {
  chat: { choices: [{ message, finish_reason: "stop" }] },
  responses: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "156" }] }] },
  messages: { content: [{ type: "text", text: "156" }], stop_reason: "end_turn" }
}

for (const protocol of ["chat", "responses", "messages"]) {
  test(protocol + " 实例和原有入口发送相同的报文，返回相同的结果", async () => {
    const requests = []
    const settings = { ...config, protocol }
    const options = { maxOutputTokens: 64, signal: new AbortController().signal }
    async function send(url, init) {
      requests.push({ url, init })
      return Response.json(replies[protocol])
    }
    const model = createModel(settings, send)
    assert.equal(requests.length, 0)
    const result = await model.generate(input, options)
    const previous = await generate(input, { ...settings, ...options }, send)
    assert.equal(requests.length, 2)
    assert.deepEqual(requests[0], requests[1])
    assert.deepEqual(result, previous)
  })
}

test("创建时拒绝无效的配置和放错位置的生成参数", () => {
  for (const [field, value] of [
    ["protocol", "constructor"], ["endpoint", "file:///tmp"], ["apiKey", ""],
    ["model", ""], ["outputTokenLimits", { min: 2, max: 1 }],
    ["maxOutputTokens", 128], ["signal", new AbortController().signal]
  ]) {
    const pattern = field === "apiKey" ? /密钥/ : new RegExp(field)
    assert.throws(() => createModel({ ...config, [field]: value }), pattern)
  }
})

test("实例固定创建时的地址、密钥、模型和输出范围，生成参数不能改写它们", async () => {
  const settings = { ...config, outputTokenLimits: { min: 4, max: 64 } }
  let count = 0
  const model = createModel(settings, async (url, init) => {
    count++
    assert.equal(url, "https://api.openai.com/v1/chat/completions")
    assert.equal(init.headers.Authorization, "Bearer demo")
    assert.equal(JSON.parse(init.body).model, "demo")
    return Response.json(replies.chat)
  })
  settings.apiKey = "changed"
  settings.endpoint = "https://gateway.example.com"
  settings.protocol = "messages"
  settings.model = "changed"
  settings.outputTokenLimits.max = 256
  await model.generate(input, { maxOutputTokens: 64, ...settings })
  await assert.rejects(model.generate(input, { maxOutputTokens: 65 }), /maxOutputTokens/)
  assert.equal(count, 1)
})

test("同一实例并发生成时，取消其中一个请求不影响另一个或下一轮", async () => {
  const first = new AbortController()
  const second = new AbortController()
  const sent = []
  const model = createModel(config, async (_, init) => {
    sent.push({ body: JSON.parse(init.body), signal: init.signal })
    await Promise.resolve()
    init.signal?.throwIfAborted()
    return Response.json(replies.chat)
  })
  const a = model.generate(input, { maxOutputTokens: 64, signal: first.signal })
  const b = model.generate({ messages: [input, message, { role: "user", content: "再加 4 呢？" }] },
    { maxOutputTokens: 128, signal: second.signal })
  first.abort()
  await assert.rejects(a, error => error === first.signal.reason)
  assert.equal((await b).text, "156")
  await model.generate(input)
  assert.equal(sent[0].signal, first.signal)
  assert.equal(sent[1].signal, second.signal)
  assert.equal(sent[2].signal, undefined)
  assert.deepEqual(sent.map(item => item.body.max_completion_tokens), [64, 128, undefined])
  assert.deepEqual(sent.map(item => item.body.messages.length), [1, 3, 1])
  assert.ok(!("max_completion_tokens" in sent[2].body))
})

test("Messages 每轮都需要预算，不能沿用上一次的值", async () => {
  let count = 0
  const model = createModel({ ...config, protocol: "messages" }, async () => {
    count++
    return Response.json(replies.messages)
  })
  await model.generate(input, { maxOutputTokens: 64 })
  await assert.rejects(model.generate(input), /maxOutputTokens/)
  assert.equal(count, 1)
})

for (const [protocol, field] of [
  ["chat", "max_completion_tokens"],
  ["responses", "max_output_tokens"],
  ["messages", "max_tokens"]
]) {
  test(protocol + " 派生实例可复用，链式调用和临时覆盖不改变原实例", async () => {
    const sent = []
    const endpoint = "https://gateway.example.com/compat"
    const model = createModel({ ...config, protocol, endpoint }, async (url, init) => {
      assert.equal(url, endpoint)
      const body = JSON.parse(init.body)
      assert.equal(body.model, "demo")
      sent.push(body[field])
      return Response.json(replies[protocol])
    })
    const short = model.maxOutputTokens(64)
    const long = short.maxOutputTokens(128)
    assert.notEqual(short, model)
    assert.notEqual(long, short)
    assert.deepEqual(sent, [])
    await short.generate(input)
    await long.generate(input)
    await short.maxOutputTokens(256).generate(input)
    await short.generate(input, { maxOutputTokens: 32 })
    await short.generate(input)
    await long.generate(input)
    assert.deepEqual(sent, [64, 128, 256, 32, 64, 128])
    if (protocol === "messages") {
      await assert.rejects(model.generate(input), /maxOutputTokens/)
      assert.equal(sent.length, 6)
    } else {
      await model.generate(input)
      assert.equal(sent.at(-1), undefined)
    }
  })
}

test("派生时校验预算，单次覆盖也受原模型的范围约束", async () => {
  const outputTokenLimits = { min: 16, max: 256 }
  const model = createModel({ ...config, outputTokenLimits }, () => assert.fail("不应发送"))
  const short = model.maxOutputTokens(16)
  outputTokenLimits.max = 512
  assert.doesNotThrow(() => short.maxOutputTokens(256))
  for (const value of [undefined, null, 0, 15, 257, 16.5, "64", NaN, Infinity, 2 ** 53]) {
    assert.throws(() => short.maxOutputTokens(value), /maxOutputTokens/)
  }
  for (const maxOutputTokens of [null, 0, 257]) {
    await assert.rejects(short.generate(input, { maxOutputTokens }), /maxOutputTokens/)
  }
})

test("并发调用派生实例时，预算和取消信号互不影响", async () => {
  const sent = []
  const model = createModel(config, async (_, init) => {
    sent.push([JSON.parse(init.body).max_completion_tokens, init.signal])
    await Promise.resolve()
    init.signal?.throwIfAborted()
    return Response.json(replies.chat)
  })
  const short = model.maxOutputTokens(64)
  const long = model.maxOutputTokens(512)
  const controller = new AbortController()
  const a = short.generate(input, { signal: controller.signal })
  const b = long.generate(input)
  controller.abort()
  await assert.rejects(a, error => error === controller.signal.reason)
  assert.equal((await b).text, "156")
  await short.generate(input)
  assert.deepEqual(sent, [[64, controller.signal], [512, undefined], [64, undefined]])
})

test("旧版输入自带的预算优先于实例默认值，两处显式预算仍须一致", async () => {
  const sent = []
  const model = createModel(config, async (_, init) => {
    sent.push(JSON.parse(init.body).max_completion_tokens)
    return Response.json(replies.chat)
  }).maxOutputTokens(64)
  const legacy = { instruction: "", question: input.content, maxOutputTokens: 128 }
  await model.generate(legacy)
  await assert.rejects(model.generate(legacy, { maxOutputTokens: 32 }), /不一致/)
  await model.generate(input)
  assert.deepEqual(sent, [128, 64])
})
