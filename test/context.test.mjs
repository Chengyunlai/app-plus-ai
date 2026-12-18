import assert from "node:assert/strict"
import { test } from "node:test"
import { generate } from "app-plus-ai"

const config = { model: "demo", apiKey: "demo", maxOutputTokens: 64 }
const input = Object.freeze({ role: "user", content: "12 × 13 等于多少？" })
const answer = Object.freeze({ role: "assistant", content: "156" })
const followUp = Object.freeze({ role: "user", content: "再加 4 呢？" })
const instruction = "只返回计算结果。"
const history = Object.freeze([input, answer])
const context = Object.freeze({ instruction, messages: Object.freeze([...history, followUp]) })
const replies = {
  chat: { choices: [{ message: answer, finish_reason: "stop" }] },
  responses: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "156" }] }] },
  messages: { content: [{ type: "text", text: "156" }], stop_reason: "end_turn" }
}

async function bodyFor(value, options) {
  let body
  await generate(value, options, async (_, init) => {
    body = JSON.parse(init.body)
    return Response.json(replies[options.protocol])
  })
  return body
}

const protocols = [
  ["chat", "max_completion_tokens"],
  ["responses", "max_output_tokens"],
  ["messages", "max_tokens"]
]

for (const [protocol, field] of protocols) {
  test(protocol + " 可单独提问，也可在上下文中复用同一条消息", async () => {
    const single = await bodyFor(input, { ...config, protocol })
    const question = protocol === "responses" ? { input: input.content } : { messages: [input] }
    assert.deepEqual(single, { model: config.model, ...question, [field]: 64 })
    const combined = await bodyFor(context, { ...config, protocol, maxOutputTokens: 256 })
    assert.equal(combined[field], 256)
    if (protocol === "chat") {
      assert.deepEqual(combined.messages, [{ role: "system", content: instruction }, ...context.messages])
    } else if (protocol === "responses") {
      assert.equal(combined.instructions, instruction)
      assert.deepEqual(combined.input, context.messages)
    } else {
      assert.equal(combined.system, instruction)
      assert.deepEqual(combined.messages, context.messages)
    }
  })

  test(protocol + " 追加新消息时保留原有前缀，不发送本地元数据", async () => {
    const previous = await bodyFor(context, { ...config, protocol })
    const more = [
      ...context.messages,
      { role: "assistant", content: "160" },
      { role: "user", content: "  减 1 呢？", localId: 3 }
    ]
    const next = await bodyFor({ instruction, messages: more }, { ...config, protocol })
    const prefix = previous.messages ?? previous.input
    const messages = next.messages ?? next.input
    assert.deepEqual(messages.slice(0, prefix.length), prefix)
    assert.deepEqual(messages.at(-1), { role: "user", content: "  减 1 呢？" })
  })
}

const neverSend = () => assert.fail("无效输入不得发送")

test("未指定预算时 OpenAI 省略对应字段，Messages 要求显式预算", async () => {
  const options = { model: config.model, apiKey: config.apiKey }
  const chat = await bodyFor(input, { ...options, protocol: "chat" })
  const responses = await bodyFor(input, { ...options, protocol: "responses" })
  assert.ok(!("max_completion_tokens" in chat))
  assert.ok(!("max_output_tokens" in responses))
  await assert.rejects(generate(input, { ...options, protocol: "messages" }, neverSend), /maxOutputTokens/)
})

test("同一条输入可以按模型限制选择不同的预算，超出范围直接报错", async () => {
  const base = { ...config, protocol: "chat", outputTokenLimits: { min: 16, max: 256 } }
  for (const maxOutputTokens of [16, 256]) {
    const body = await bodyFor(input, { ...base, maxOutputTokens })
    assert.equal(body.max_completion_tokens, maxOutputTokens)
    assert.ok(!("outputTokenLimits" in body))
  }
  for (const maxOutputTokens of [0, 15, 257, 1.5, NaN, null]) {
    await assert.rejects(generate(input, { ...base, maxOutputTokens }, neverSend), /maxOutputTokens/)
  }
  for (const outputTokenLimits of [null, {}, { min: 0, max: 10 }, { min: 17, max: 16 }]) {
    await assert.rejects(generate(input, { ...base, outputTokenLimits }, neverSend), /outputTokenLimits/)
  }
})

test("拒绝空上下文、无效角色和含糊的预算", async () => {
  const options = { ...config, protocol: "chat" }
  for (const messages of [[], [input, answer], [null], [{ role: "system", content: "test" }], [{ role: "user", content: " " }]]) {
    await assert.rejects(generate({ messages }, options, neverSend), /messages/)
  }
  await assert.rejects(generate({ ...input, maxOutputTokens: 123 }, options, neverSend), /maxOutputTokens/)
  await assert.rejects(generate({ ...input, instruction }, options, neverSend), /instruction/)
  await assert.rejects(generate({ ...input, messages: [input] }, options, neverSend), /混用/)
  const legacy = { instruction, question: input.content, maxOutputTokens: 128 }
  await assert.rejects(generate(legacy, options, neverSend), /maxOutputTokens/)
})
