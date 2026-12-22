import assert from "node:assert/strict"
import test from "node:test"
import { composeContext, createContext, createModel, createSession } from "app-plus-ai"

const input = { role: "user", content: "12 × 13 等于多少？" }
const result = { text: "156", finishReason: "stop" }
const followUp = { role: "user", content: "再加 4 呢？" }

test("复用会话，每次生成单独的上下文。调用模型不会自动追加问答", async () => {
  const session = createSession()
  const other = createSession()
  const requests = []
  const model = createModel({ protocol: "chat", model: "demo", apiKey: "demo" }, async (_, init) => {
    requests.push(JSON.parse(init.body).messages)
    const message = { role: "assistant", content: requests.length === 1 ? "156" : "160" }
    return Response.json({ choices: [{ message, finish_reason: "stop" }] })
  })
  const instruction = "只返回计算结果。"
  const system = { role: "system", content: instruction }
  const first = composeContext({ input, instruction, history: session.turns })
  const answer = await model.generate(first)
  assert.deepEqual(session.turns, [])
  session.append({ input, result: answer })
  const snapshot = session.turns
  const second = composeContext({ input: followUp, instruction, history: snapshot })
  const next = await model.generate(second)
  session.append({ input: followUp, result: next })

  assert.deepEqual(requests, [[system, input], [system, input, { role: "assistant", content: "156" }, followUp]])
  assert.deepEqual(snapshot, [{ input, result }])
  assert.deepEqual(session.turns, [...snapshot, { input: followUp, result: next }])
  assert.deepEqual(first.messages, [input])
  assert.deepEqual(second.messages, requests[1].slice(1))
  assert.deepEqual(other.turns, [])
  assert.deepEqual(composeContext({ input, history: session.turns, maxTurns: 0 }).messages, [input])
  assert.equal(session.turns.length, 2)
})

test("临时资料和指令只在本次请求中使用", () => {
  const session = createSession()
  const first = createContext()
  first.add({ kind: "instruction", text: "只回答数字。" })
  first.add({ kind: "reference", source: "test.txt", text: "临时资料" })
  first.add(input)
  assert.match(first.messages[0].content, /临时资料/)
  session.append({ input, result })
  const next = createContext()
  next.add({ kind: "history", turns: session.turns })
  next.add(followUp)
  assert.equal(next.instruction, undefined)
  assert.deepEqual(next.messages, [input, { role: "assistant", content: "156" }, followUp])
})

test("追加时复制协议字段，调用方不能通过原对象或快照修改历史", () => {
  const session = createSession()
  const turn = { input: { ...input, id: 1 }, result: { ...result, metadata: true } }
  session.append(turn)
  turn.input.content = "修改后的问题"
  turn.result.text = "修改后的回答"
  const saved = session.turns
  assert.throws(() => saved.pop(), TypeError)
  assert.throws(() => { saved[0].input = input }, TypeError)
  assert.throws(() => { saved[0].input.content = "改写" }, TypeError)
  assert.throws(() => { saved[0].result.text = "改写" }, TypeError)
  assert.deepEqual(session.turns, [{ input, result }])
})

test("无效输入、截断和空回答不会污染已有会话", () => {
  const session = createSession()
  session.append({ input, result })
  for (const invalid of [
    null, {}, { input }, { input: { ...input, role: "assistant" }, result },
    { input: { ...input, content: " " }, result },
    { input, result: { finishReason: "length", text: "15" } },
    { input, result: { finishReason: "stop", text: " " } }
  ]) assert.throws(() => session.append(invalid), /turn\./)
  assert.deepEqual(session.turns, [{ input, result }])
})
