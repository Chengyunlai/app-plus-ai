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

test("Chat 首轮就拒绝重复、空白的调用编号和空白的工具名", async () => {
  const first = chatCalls[0]
  for (const [tool_calls, pattern] of [
    [[first, first], /重复/],
    [[{ ...first, id: "" }], /\.id/],
    [[{ ...first, id: " \t" }], /\.id/],
    [[{ ...first, function: { ...first.function, name: " " } }], /\.name/],
    [[{ ...first, type: "unknown" }], /\.type/]
  ]) {
    for (const finish_reason of ["tool_calls", "stop"]) {
      const reply = { choices: [{ message: { ...chatMessage, tool_calls }, finish_reason }] }
      await assert.rejects(create("chat", reply).model.generate(user, { tools: [tool] }), pattern)
    }
  }
})

test("工具历史中的编号和工具名也不能全是空白", async () => {
  const { model, bodies } = create("chat", {})
  for (const field of ["id", "name"]) {
    const call = { ...calls[0], [field]: " " }
    const message = { role: "assistant", content: "", toolCalls: [call] }
    const messages = [user, message, { ...results[0], toolCallId: call.id }]
    await assert.rejects(model.generate({ messages }), new RegExp("toolCalls\\[0\\]\\." + field))
  }
  assert.equal(bodies.length, 0)
})

test("修改工具消息后保留旧 native 会在发送前报错，移除后使用新字段", async () => {
  const { model, bodies } = create("chat", cases[0].reply)
  const { message } = await model.generate(user, { tools: [tool] })
  const updated = [{ ...calls[0], id: "new-id" }, calls[1]]
  const updatedResults = [{ ...results[0], toolCallId: "new-id" }, results[1]]
  for (const [changes, outputs] of [
    [{ toolCalls: updated }, updatedResults],
    [{ toolCalls: [{ ...calls[0], name: "other" }, calls[1]] }, results],
    [{ toolCalls: [{ ...calls[0], arguments: "{}" }, calls[1]] }, results],
    [{ toolCalls: [...calls].reverse() }, results],
    [{ toolCalls: [calls[0]] }, [results[0]]],
    [{ content: "改过的正文" }, results]
  ]) {
    const messages = [user, { ...message, ...changes }, ...outputs]
    await assert.rejects(model.generate({ messages }, { tools: [tool] }), /native/)
  }
  assert.equal(bodies.length, 1)
  const edited = { ...message, toolCalls: updated, native: undefined }
  await model.generate({ messages: [user, edited, ...updatedResults] }, { tools: [tool] })
  const sent = bodies[1].messages
  assert.equal(sent[1].tool_calls[0].id, "new-id")
  assert.equal(sent[2].tool_call_id, "new-id")
  assert.ok(!("reasoning_content" in sent[1]))
})

test("Chat 拒绝角色不符或缺失调用的 native，保留合法的空正文和推理字段", async () => {
  const original = { ...chatMessage, content: null }
  const { model, bodies } = create("chat", { choices: [{ message: original, finish_reason: "tool_calls" }] })
  const { message } = await model.generate(user, { tools: [tool] })
  for (const content of [null, { ...original, role: "user" }, { ...original, tool_calls: [] }]) {
    const changed = { ...message, native: { protocol: "chat", content } }
    await assert.rejects(model.generate({ messages: [user, changed, ...results] }), /native/)
  }
  await model.generate({ messages: [user, message, ...results] }, { tools: [tool] })
  assert.equal(bodies.length, 2)
  assert.deepEqual(bodies[1].messages[1], original)
})
