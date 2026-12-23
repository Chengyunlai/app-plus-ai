import assert from "node:assert/strict"
import { test } from "node:test"
import { createModel } from "app-plus-ai"

const user = { role: "user", content: "A-1 和 B-2 还有货吗？" }
const parameters = { type: "object", properties: { sku: { type: "string" } }, required: ["sku"] }
const tool = { name: "get_stock", description: "查询库存", parameters }
const calls = [
  { id: "call-1", name: "get_stock", arguments: '{"sku":"A-1"}' },
  { id: "call-2", name: "get_stock", arguments: '{"sku":"B-2"}' }
]
const results = [
  { role: "tool", toolCallId: "call-1", content: "3" },
  { role: "tool", toolCallId: "call-2", content: "查询超时", isError: true }
]

const chatCalls = calls.map(({ id, name, arguments: args }) => ({ id, type: "function", function: { name, arguments: args } }))
const chatMessage = { role: "assistant", content: "我查一下", reasoning_content: "推理", tool_calls: chatCalls }

const cases = [
  {
    protocol: "chat",
    tools: [{ type: "function", function: tool }],
    reply: { choices: [{ message: chatMessage, finish_reason: "tool_calls" }] },
    truncated: { choices: [{ message: chatMessage, finish_reason: "length" }] },
    native: chatMessage,
    history: body => body.messages,
    replayed: [
      user, chatMessage,
      { role: "tool", tool_call_id: "call-1", content: "3" },
      { role: "tool", tool_call_id: "call-2", content: "工具执行失败：\n查询超时" }
    ],
    rebuilt: { role: "assistant", content: "我查一下", tool_calls: chatCalls }
  }
]

function create(protocol, reply) {
  const bodies = []
  const model = createModel({ protocol, model: "demo", apiKey: "demo" }, async (_, init) => {
    bodies.push(JSON.parse(init.body))
    return Response.json(reply)
  })
  return { model: model.maxOutputTokens(64), bodies }
}

for (const { protocol, tools, reply, truncated, native, history, replayed, rebuilt } of cases) {
  test(protocol + " 发送工具说明并返回模型的调用请求", async () => {
    const { model, bodies } = create(protocol, reply)
    const result = await model.generate(user, { tools: [{ ...tool, internal: "不发送" }] })
    assert.deepEqual(bodies[0].tools, tools)
    assert.deepEqual(result, {
      text: "我查一下", finishReason: "tool_calls",
      message: { role: "assistant", content: "我查一下", toolCalls: calls, native: { protocol, content: native } }
    })
  })

  test(protocol + " 下一次请求原样带回模型消息和全部工具结果", async () => {
    const { model, bodies } = create(protocol, reply)
    const { message } = await model.generate(user, { tools: [tool] })
    await model.generate({ messages: [user, message, ...results] }, { tools: [tool] })
    assert.deepEqual(history(bodies[1]), replayed)
  })

  test(protocol + " 没有本协议的原始内容时，用通用字段重建调用", async () => {
    const { model, bodies } = create(protocol, reply)
    const message = { role: "assistant", content: "我查一下", toolCalls: calls }
    for (const native of [undefined, { protocol: "other", content: "不发送" }]) {
      await model.generate({ messages: [user, { ...message, native }, ...results] }, { tools: [tool] })
      const sent = history(bodies.at(-1))
      assert.deepEqual(sent.slice(1, 1 + [rebuilt].flat().length), [rebuilt].flat())
    }
  })

  test(protocol + " 达到输出上限时不返回可能残缺的调用", async () => {
    const { model } = create(protocol, truncated)
    assert.deepEqual(await model.generate(user, { tools: [tool] }), { text: "我查一下", finishReason: "length" })
  })

  test(protocol + " 没有提供工具时拒绝工具调用，请求不带 tools", async () => {
    const { model, bodies } = create(protocol, reply)
    await assert.rejects(model.generate(user))
    await assert.rejects(model.generate(user, { tools: [] }))
    for (const body of bodies) assert.ok(!("tools" in body))
  })
}

test("Chat 兼容以 stop 结束且正文为空的工具调用，拒绝缺少字段的调用", async () => {
  const reply = fields => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [fields] }, finish_reason: "stop" }] })
  const result = await create("chat", reply(chatCalls[0])).model.generate(user, { tools: [tool] })
  assert.equal(result.text, "")
  assert.deepEqual(result.message.toolCalls, [calls[0]])
  await assert.rejects(create("chat", reply({ function: {} })).model.generate(user, { tools: [tool] }), /tool_calls\[0\]/)
})

test("工具说明无效时在发送前报错", async () => {
  const { model, bodies } = create("chat", {})
  for (const [tools, pattern] of [
    [{}, /tools/], [[null], /name/], [[{ ...tool, name: "查询" }], /name/], [[tool, tool], /重复/],
    [[{ ...tool, description: " " }], /description/], [[{ ...tool, parameters: { type: "string" } }], /parameters/]
  ]) await assert.rejects(model.generate(user, { tools }), pattern)
  assert.equal(bodies.length, 0)
})

test("工具调用和结果不匹配时在发送前报错", async () => {
  const { model, bodies } = create("chat", {})
  const message = { role: "assistant", content: "", toolCalls: calls }
  for (const [messages, pattern] of [
    [[user, message], /末尾缺少工具结果/],
    [[user, message, results[0]], /末尾缺少工具结果/],
    [[user, message, results[0], user], /messages\[3\] 之前缺少工具结果/],
    [[user, results[0]], /没有对应的工具调用/],
    [[user, message, results[0], results[0]], /没有对应的工具调用/],
    [[user, { ...message, toolCalls: [] }], /toolCalls/],
    [[user, { ...message, toolCalls: [calls[0], calls[0]] }], /重复/],
    [[user, { ...message, toolCalls: [{ ...calls[0], arguments: {} }] }], /arguments/],
    [[user, message, { ...results[0], content: 3 }], /content/]
  ]) await assert.rejects(model.generate({ messages }, { tools: [tool] }), pattern)
  assert.equal(bodies.length, 0)
})

test("尚未支持工具的协议在发送前报错", async () => {
  for (const protocol of ["responses", "messages"]) {
    const { model, bodies } = create(protocol, {})
    await assert.rejects(model.generate(user, { tools: [tool] }), /暂不支持工具/)
    assert.equal(bodies.length, 0)
  }
})
