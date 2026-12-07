import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { describeVerdict, extractReply, judgeAcknowledgment } from "./reply-check"

describe("extractReply", () => {
  it("reads each API surface", () => {
    assert.equal(extractReply("chat-completions", { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }).text, "OK")
    assert.equal(extractReply("chat-completions", { choices: [{ message: { content: [{ type: "text", text: "OK" }] } }] }).text, "OK")
    assert.equal(extractReply("messages", { content: [{ type: "thinking", thinking: "ok ok" }, { type: "text", text: "Fine" }] }).text, "Fine")
    assert.equal(extractReply("responses", { output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "OK" }] }] }).text, "OK")
    assert.equal(extractReply("responses", { output_text: "OK" }).text, "OK")
    assert.equal(extractReply("google", { candidates: [{ content: { parts: [{ text: "thought", thought: true }, { text: "OK" }] }, finishReason: "STOP" }] }).text, "OK")
    assert.equal(extractReply("ollama", { response: "OK", done_reason: "stop" }).text, "OK")
  })

  it("survives malformed bodies", () => {
    for (const format of ["chat-completions", "messages", "responses", "google", "ollama"] as const) {
      assert.equal(extractReply(format, null).text, "")
      assert.equal(extractReply(format, { error: "x" }).text, "")
    }
  })
})

describe("judgeAcknowledgment", () => {
  it("accepts OK as a word, in any case or punctuation", () => {
    for (const text of ["OK", "ok.", "Ok!", "Okay", "Sure — OK, received."]) {
      assert.equal(judgeAcknowledgment({ text }).kind, "acknowledged", text)
    }
  })

  it("rejects replies that ignore the prompt and does not match inside other words", () => {
    for (const text of ["I'm a language model.", "Token limit", "bookkeeper"]) {
      assert.equal(judgeAcknowledgment({ text }).kind, "wrong", text)
    }
  })

  it("accepts a reasoning-only Ollama reply as proof the model ran", () => {
    const reply = extractReply("ollama", { response: "", thinking: "hmm, say OK", done_reason: "length" })
    assert.equal(reply.thoughtOnly, true)
    assert.equal(judgeAcknowledgment(reply).kind, "acknowledged")
    // No thinking and no text is still empty.
    assert.equal(judgeAcknowledgment(extractReply("ollama", { response: "" })).kind, "empty")
    // Text that ignores the prompt is not rescued by a thinking field.
    assert.equal(judgeAcknowledgment(extractReply("ollama", { response: "Hello", thinking: "x" })).kind, "wrong")
  })

  it("reports empty replies with the finish reason", () => {
    const verdict = judgeAcknowledgment({ text: "  ", finish: "length" })
    assert.equal(verdict.kind, "empty")
    assert.match(describeVerdict(verdict as never), /empty reply \(finish: length\)/)
  })
})
