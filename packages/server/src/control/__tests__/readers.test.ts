import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { execFileSync } from "child_process"
import { promises as fsp } from "fs"
import os from "os"
import path from "path"
import { ClaudeCodeSessions } from "../claude-code"
import { readCursorProjects } from "../cursor"
import { parseStatus, readGitWork, remoteKey, worktreeFinder } from "../git-work"
import { ControlService } from "../service"

let dir: string
beforeAll(async () => {
  dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), "control-")))
})
afterAll(() => fsp.rm(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" })

async function repository(name: string) {
  const root = path.join(dir, name)
  await fsp.mkdir(root)
  git(root, "init", "-q", "-b", "main")
  await fsp.writeFile(path.join(root, "a.ts"), "1")
  git(root, "add", ".")
  git(root, "commit", "-qm", "one")
  return root
}

describe("git", () => {
  it("gives each worktree its open and committed files", async () => {
    const root = await repository("app")
    const tree = path.join(root, ".trees", "f")
    git(root, "worktree", "add", "-qb", "feature", tree)
    await fsp.writeFile(path.join(tree, "a.ts"), "2")
    git(tree, "commit", "-qam", "two")
    await fsp.writeFile(path.join(tree, "é b.ts"), "3")
    const facts = await readGitWork([root, tree, dir, "/nowhere"])
    expect(facts.map(({ project, branch, ahead }) => [project, branch, [...ahead]])).toEqual([["app", "main", []], ["app", "feature", ["a.ts"]]])
    expect([...facts[1]!.dirty]).toEqual(["é b.ts"])
    const find = await worktreeFinder(facts)
    expect((await find(path.join(tree)))?.branch).toBe("feature")
    expect((await find(root))?.branch).toBe("main")
    expect(await find(`${root}-other`)).toBeUndefined()
  })

  it("knows a repository by its remote, without the login in it", () => {
    for (const url of ["git@Host.com:a/b.git", "https://user:secret@host.com/a/b", "ssh://git@host.com/a/b.git/"]) expect(remoteKey(url)).toBe("host.com/a/b")
    expect(parseStatus("R  new.ts\0old.ts\0 M c.ts\0?? d/\0")).toEqual(["new.ts", "old.ts", "c.ts", "d/"])
  })
})

const line = (row: object) => `${JSON.stringify(row)}\n`

describe("Claude Code", () => {
  it("reads a session, then only what was added, even mid-line", async () => {
    const root = path.join(dir, "projects")
    const file = path.join(root, "-app", "s1.jsonl")
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const base = { cwd: "/app", gitBranch: "main" }
    const tool = (file_path: string, name = "Edit") => ({ ...base, type: "assistant", timestamp: "2026-12-31T10:01:00Z", message: { model: "m1", content: [{ type: "tool_use", name, input: { file_path } }] } })
    await fsp.writeFile(
      file,
      line({ ...base, type: "user", timestamp: "2026-12-31T10:00:00Z", message: { content: "<command>x</command>" } }) +
        line({ ...base, type: "user", timestamp: "2026-12-31T10:00:01Z", message: { content: [{ type: "text", text: "Fix the login é\nmore" }] } }) +
        "not json\n" + line(tool("/app/a.ts")) + line(tool("/app/read.ts", "Read")),
    )
    const reader = new ClaudeCodeSessions(root)
    const [first] = (await reader.read())!
    expect(first).toMatchObject({ id: "claude-code:s1", title: "Fix the login é", folder: "/app", branch: "main", model: "m1", running: true, edited: ["/app/a.ts"], createdAt: Date.parse("2026-12-31T10:00:00Z") })

    // When it used a tool, once each, and only while that is news.
    expect((await reader.read(Date.parse("2026-12-31T10:01:30Z")))![0]!.strokes).toEqual([Date.parse("2026-12-31T10:01:00Z")])
    expect((await reader.read(Date.parse("2026-12-31T10:05:00Z")))![0]!.strokes).toEqual([])

    const added = line(tool("/app/b.ts"))
    await fsp.appendFile(file, added.slice(0, 40))
    expect((await reader.read())![0]!.edited).toEqual(["/app/a.ts"])
    await fsp.appendFile(file, added.slice(40) + line({ type: "custom-title", customTitle: "Login" }))
    expect((await reader.read())![0]).toMatchObject({ edited: ["/app/a.ts", "/app/b.ts"], title: "Login" })
    expect((await reader.read(Date.now() + 600_000))![0]!.running).toBe(false)
    expect(await reader.read(Date.now() + 8 * 24 * 3_600_000)).toEqual([])
    expect(await new ClaudeCodeSessions(path.join(dir, "none")).read()).toBeNull()
  })
})

it("Cursor: local folders used lately, and nothing else", async () => {
  const root = path.join(dir, "cursor")
  const put = async (name: string, folder: string) => {
    await fsp.mkdir(path.join(root, name), { recursive: true })
    await fsp.writeFile(path.join(root, name, "workspace.json"), JSON.stringify({ folder }))
    await fsp.writeFile(path.join(root, name, "state.vscdb"), "")
  }
  await put("1", "file:///my%20app")
  await put("2", "vscode-remote://ssh/x")
  await fsp.mkdir(path.join(root, "ext-dev"))
  expect([...(await readCursorProjects([root]))!.keys()]).toEqual(["/my app"])
  expect((await readCursorProjects([root], Date.now() + 8 * 24 * 3_600_000))!.size).toBe(0)
  expect(await readCursorProjects([path.join(dir, "none")])).toBeNull()
})

it("puts every source on one map, and shares one look", async () => {
  const root = await repository("shared")
  await fsp.writeFile(path.join(root, "a.ts"), "2")
  await fsp.writeFile(path.join(root, "by-hand.ts"), "2")
  let looks = 0
  const now = Date.now()
  const messages = [{ parts: [{ type: "tool", tool: "edit", state: { status: "completed", input: { filePath: `${root}/a.ts` }, time: { start: now - 5000 } } }] }]
  const control = new ControlService({
    conversations: () => [{ id: "opencode:w:o1", source: "opencode", channel: "w", peerId: "o1", title: "", status: "waiting" } as never],
    opencode: {
      listWorkspaces: () => [{ id: "w", path: root, name: "shared", status: "ready" } as never],
      getPort: () => 1,
      getAuthorization: () => undefined,
      fetchImpl: (async (url: string | URL | Request) => {
        looks += 1
        return Response.json(String(url).includes("/message") ? (String(url).includes("/sub/") ? [] : messages) : [{ id: "o1", title: "One", directory: root, model: { id: "m1", providerID: "p" }, time: { created: now, updated: now } }, ...(String(url).endsWith("/session") ? [{ id: "sub", parentID: "o1", title: "Looked around", directory: root, time: { updated: now } }] : [])])
      }) as typeof fetch,
    },
    codenomad: { store: { listSessions: () => [], readHistory: () => [] } as never, isRunning: () => false },
    tasks: { list: async () => [{ taskId: "TASK-2026-12-05-001", status: "queued", title: "Plan" }], root, file: () => null },
    modelLoad: () => [],
    claudeCode: { read: async () => [{ id: "claude-code:c", tool: "claude-code", title: "C", folder: root, running: true, edited: [`${root}/a.ts`], updatedAt: now }] },
    cursor: async () => new Map([[root, now]]),
    ollama: async () => null,
  })
  const [map, again] = await Promise.all([control.read(), control.read()])
  expect(again).toBe(map)
  expect(looks).toBe(3)
  expect(map.items.map(({ id, tool, project, flags }) => [id, tool, project, flags]).sort()).toEqual([
    ["claude-code:c", "claude-code", "shared", ["overlap"]],
    [`git:${root}`, "cursor", "shared", []],
    ["nomadworks:TASK-2026-12-05-001", "nomadworks", "shared", []],
    ["opencode:w:o1", "opencode", "shared", ["needsYou", "overlap"]],
  ])
  // OpenCode says when it used its tools; the others here do not, and that is not the same as never.
  expect(map.items.find((item) => item.id === "opencode:w:o1")?.strokes).toEqual([now - 5000])
  expect(map.items.find((item) => item.id === "claude-code:c")).not.toHaveProperty("strokes")
  expect(map.overlaps).toEqual([{ a: "opencode:w:o1", b: "claude-code:c", kind: "overwrite", files: ["a.ts"], count: 1 }])
  expect(map.models).toEqual([{ model: "m1", running: 1, total: 1 }])
  expect(map.sources.find((source) => source.tool === "perplexity")?.state).toBe("unsupported")
  await control.read(now + 10_000)
  // Same `updated`: the messages are not read again.
  expect(looks).toBe(4)
})
