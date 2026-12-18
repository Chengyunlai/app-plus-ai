import assert from "node:assert/strict"
import { test } from "node:test"
import { composeContext, createModel } from "app-plus-ai"

const input = { role: "user", content: "再加 4 支，能装满几盒？" }
const instruction = "列出算式。"
const pencils = {
  input: { role: "user", content: "12 捆铅笔，每捆 13 支，一共多少支？" },
  result: { text: "156 支。", finishReason: "stop" }
}
const distance = {
  input: { role: "user", content: "1 米等于多少厘米？" },
  result: { text: "100 厘米。", finishReason: "stop" }
}
const history = [pencils, distance]
const references = ["每盒装 8 支铅笔。", "只计算整盒。"]
const current = { role: "user", content: "参考资料：\n每盒装 8 支铅笔。\n只计算整盒。\n\n问题：\n再加 4 支，能装满几盒？" }

test("单条输入可独立使用，省略资料时不引入模板或修改原文", () => {
  const message = { ...input, content: "  追问\n", localId: 1 }
  const context = composeContext({ input: message })
  assert.equal(context.instruction, undefined)
  assert.deepEqual(context.messages, [{ role: "user", content: "  追问\n" }])
  assert.notEqual(context.messages[0], message)
})

test("按完整问答截取最近几轮，0 轮仍保留指令、参考资料和当前问题", () => {
  const options = { instruction, history, references, input }
  const all = composeContext(options)
  assert.deepEqual(all.messages, [
    pencils.input, { role: "assistant", content: pencils.result.text },
    distance.input, { role: "assistant", content: distance.result.text }, current
  ])
  assert.deepEqual(composeContext({ ...options, maxTurns: 4 }), all)
  assert.deepEqual(composeContext({ ...options, maxTurns: 1 }), { instruction, messages: all.messages.slice(2) })
  assert.deepEqual(composeContext({ ...options, maxTurns: 0 }), { instruction, messages: [current] })
})

test("不同请求互不影响，临时资料和本地字段不会进入原消息或下一轮", () => {
  const turn = structuredClone(pencils)
  turn.input.privateId = "local"
  const options = { input: { ...input }, history: [turn], references: [...references] }
  const before = structuredClone(options)
  const context = composeContext(options)
  assert.deepEqual(options, before)
  assert.deepEqual(context.messages[0], pencils.input)
  assert.deepEqual(composeContext({ ...options, references: [] }).messages.at(-1), input)
  turn.input.content = turn.result.text = options.input.content = options.references[0] = "changed"
  assert.deepEqual(context.messages, [pencils.input, { role: "assistant", content: pencils.result.text }, current])
})

test("拒绝选中的截断回答和空回答，已排除的历史不影响本轮", () => {
  for (const result of [null, { text: "15", finishReason: "length" }, { text: " ", finishReason: "stop" }]) {
    const options = { input, history: [{ ...pencils, result }, distance] }
    assert.throws(() => composeContext(options), /history\[0\].result/)
    assert.equal(composeContext({ ...options, maxTurns: 1 }).messages.length, 3)
  }
})

test("非法角色、轮数、指令和参考资料会指出出错的字段", () => {
  for (const maxTurns of [-1, 0.2, NaN, null, "1", 2 ** 53])
    assert.throws(() => composeContext({ input, maxTurns }), /maxTurns/)
  for (const references of [null, "资料", [""], [4], Array(1)])
    assert.throws(() => composeContext({ input, references }), /references/)
  assert.throws(() => composeContext({ input, instruction: [] }), /instruction/)
  assert.throws(() => composeContext({ input, history: null }), /history/)
  assert.throws(() => composeContext({ input, history: [null] }), /history\[0\].input/)
  assert.throws(() => composeContext({ input: { ...input, role: "assistant" } }), /input.role/)
  assert.throws(() => composeContext({ input: { ...input, content: " " } }), /input.content/)
  assert.throws(() => composeContext({ input, history: [{ ...pencils, input: { ...input, role: "system" } }] }), /role/)
})

for (const protocol of ["chat", "responses", "messages"]) {
  test(protocol + " 直接接收组合后的上下文，参考资料只出现在最后的用户消息", async () => {
    const context = composeContext({ input, history: [pencils], instruction, references })
    const replies = {
      chat: { choices: [{ message: { role: "assistant", content: "20" }, finish_reason: "stop" }] },
      responses: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "20" }] }] },
      messages: { content: [{ type: "text", text: "20" }], stop_reason: "end_turn" }
    }
    let body
    const model = createModel({ protocol, model: "demo", apiKey: "demo" }, async (_, init) => {
      body = JSON.parse(init.body)
      return Response.json(replies[protocol])
    })
    const result = await model.maxOutputTokens(128).generate(context)
    const messages = [pencils.input, { role: "assistant", content: pencils.result.text }, current]
    const expected = {
      chat: { messages: [{ role: "system", content: instruction }, ...messages], max_completion_tokens: 128 },
      responses: { instructions: instruction, input: messages, max_output_tokens: 128 },
      messages: { system: instruction, messages, max_tokens: 128 }
    }
    assert.deepEqual(body, { model: "demo", ...expected[protocol] })
    assert.deepEqual(result, { text: "20", finishReason: "stop" })
  })
}
