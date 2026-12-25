import assert from "node:assert/strict"
import { after, it } from "node:test"

import { alertDialogState, dismissAlertDialog } from "../../stores/alerts"
import { acceptRecordingNotice } from "./recording-notice"

const saved = Object.getOwnPropertyDescriptor(globalThis, "window")
const stored = new Map<string, string>()
let blocked = false
const storage = {
  getItem: (key: string) => { if (blocked) throw new Error("blocked"); return stored.get(key) ?? null },
  setItem: (key: string, value: string) => { if (blocked) throw new Error("blocked"); stored.set(key, value) },
}
Object.defineProperty(globalThis, "window", { value: { localStorage: storage }, configurable: true, writable: true })
after(() => {
  if (saved) Object.defineProperty(globalThis, "window", saved)
  else delete (globalThis as any).window
})

async function answer(yes: boolean) {
  const result = acceptRecordingNotice((key) => key)
  const dialog = alertDialogState()
  assert.ok(dialog, "the notice is shown")
  dialog.resolve?.(yes)
  dismissAlertDialog()
  return result
}

it("shows the recording notice until it is accepted, and then no more", async () => {
  assert.equal(await answer(false), false)
  assert.equal(await answer(true), true)
  assert.equal(await acceptRecordingNotice((key) => key), true)
  assert.equal(alertDialogState(), null)
})

it("shows it every time if the browser blocks storage", async () => {
  blocked = true
  assert.equal(await answer(true), true)
  assert.equal(await answer(false), false)
})
