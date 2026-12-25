/** Voice recordings are deleted after 30 days, and nothing else is. */
import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { sqliteDb } from "./sqlite-db"

const home = fs.mkdtempSync(path.join(os.tmpdir(), "recording-expiry-"))
mock.module("os", () => ({ ...os, default: { ...os, homedir: () => home }, homedir: () => home }))
const { sqlite, db } = sqliteDb()
sqlite.run(`CREATE TABLE "TokiDAPPAudioRecording" (id TEXT, sessionId TEXT, blobUrl TEXT, createdAt TEXT)`)
let dbDown = false
const real = await import("../../lib/db")
mock.module("../../lib/db", () => ({ ...real, getTokidappDb: () => { if (dbDown) throw new Error("down"); return db } }))

const { deleteOldRecordings } = await import("../routes/recording-expiry")
const { RECORDINGS_DIR, addLocalRecording, getLocalRecordings } = await import("../routes/local-recordings")

const now = Date.now()
const daysAgo = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000)
const logger = { info: mock(() => {}), warn: mock(() => {}) } as any
const urlOf = (file: string) => `/api/tokidapp/recordings/files/${file}`
const inDb = () => (sqlite.query(`SELECT id FROM "TokiDAPPAudioRecording" ORDER BY id`).all() as any[]).map((row) => row.id)
const inList = () => getLocalRecordings("s").map((recording) => recording.id).sort()
const files = () => fs.readdirSync(RECORDINGS_DIR).filter((name) => name !== "recordings-meta.json").sort()

function addFile(name: string, days: number) {
  fs.writeFileSync(path.join(RECORDINGS_DIR, name), "audio")
  fs.utimesSync(path.join(RECORDINGS_DIR, name), daysAgo(days), daysAgo(days))
}
function record(id: string, days: number, blobUrl = urlOf(`${id}.webm`)) {
  sqlite.run(`INSERT INTO "TokiDAPPAudioRecording" VALUES (?, 's', ?, ?)`, [id, blobUrl, daysAgo(days).toISOString()])
  addLocalRecording({ id, sessionId: "s", blobUrl, durationMs: 1, createdAt: daysAgo(days).toISOString() })
}

beforeEach(() => {
  dbDown = false
  sqlite.run(`DELETE FROM "TokiDAPPAudioRecording"`)
  fs.rmSync(RECORDINGS_DIR, { recursive: true, force: true })
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true })
  for (const [id, days] of [["old", 31], ["recent", 29]] as const) {
    record(id, days)
    addFile(`${id}.webm`, days)
  }
})
afterAll(() => fs.rmSync(home, { recursive: true, force: true }))

test("recordings older than 30 days go, with their audio and every trace; newer ones stay", async () => {
  await deleteOldRecordings(logger, now)
  expect([files(), inList(), inDb()]).toEqual([["recent.webm"], ["recent"], ["recent"]])
})

test("audio nobody saved goes too; other files and audio stored elsewhere stay", async () => {
  addFile("unsaved.webm", 31)
  addFile("notes.txt", 31)
  sqlite.run(`INSERT INTO "TokiDAPPAudioRecording" VALUES ('portal', 's', 'https://blob.example/a.webm', ?)`, [daysAgo(99).toISOString()])
  await deleteOldRecordings(logger, now)
  expect([files(), inDb()]).toEqual([["notes.txt", "recent.webm"], ["portal", "recent"]])
})

test("while the database is down the audio still goes, and the database catches up later", async () => {
  dbDown = true
  await deleteOldRecordings(logger, now)
  expect([files(), inList()]).toEqual([["recent.webm"], ["recent"]])
  dbDown = false
  expect(inDb()).toEqual(["old", "recent"])
  await deleteOldRecordings(logger, now)
  expect(inDb()).toEqual(["recent"])
})

test("without a recordings directory nothing happens", async () => {
  fs.rmSync(RECORDINGS_DIR, { recursive: true })
  await deleteOldRecordings(logger, now)
  expect(fs.existsSync(RECORDINGS_DIR)).toBe(false)
})
