/** What git says about unfinished work: per folder, the files changed and not in the main branch yet. Reads only. */
import { execFile } from "child_process"
import { promises as fsp } from "fs"
import path from "path"

export interface GitFacts {
  /** Same for every worktree and clone of a repository. */
  key: string
  project: string
  root: string
  branch?: string
  /** Changed and not committed. Paths are relative to `root`. */
  dirty: ReadonlySet<string>
  /** Committed on this branch and not in the main one. */
  ahead: ReadonlySet<string>
}

const TIMEOUT_MS = 8000
const MAX_FILES = 2000
const MAX_WORKTREES = 12

/** Null when git fails. `--no-optional-locks`: a look must never get in the way of a commit going on. */
export function git(cwd: string, ...args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["--no-optional-locks", ...args], { cwd, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
      resolve(error ? null : stdout),
    )
  })
}

/** One name for a repository however it is reached: `git@host:a/b.git` and `https://user:token@host/a/b` are the same. */
export function remoteKey(url: string): string {
  return url
    .trim()
    .replace(/^[a-z+]+:\/\//i, "")
    .replace(/^[^/@]*@/, "")
    .replace(":", "/")
    .replace(/\.git\/?$/i, "")
    .replace(/\/+$/, "")
    .toLowerCase()
}

/** `status --porcelain -z`: a rename has its old path as a record of its own. */
export function parseStatus(output: string): string[] {
  const records = output.split("\0")
  const files: string[] = []
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!
    if (record.length < 4) continue
    files.push(record.slice(3))
    if (/[RC]/.test(record.slice(0, 2))) files.push(records[(i += 1)] ?? "")
  }
  return files.filter(Boolean)
}

async function baseOf(root: string): Promise<string | null> {
  const head = (await git(root, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"))?.trim()
  for (const ref of [head, "origin/main", "origin/master", "main", "master"]) {
    if (ref && (await git(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`))) return ref
  }
  return null
}

async function factsOf(root: string, key: string, project: string): Promise<GitFacts> {
  const [branch, status, base] = await Promise.all([
    git(root, "rev-parse", "--abbrev-ref", "HEAD"),
    git(root, "status", "--porcelain", "-z", "--untracked-files=normal"),
    baseOf(root),
  ])
  const ahead = base ? await git(root, "diff", "--name-only", "-z", `${base}...HEAD`) : null
  const name = branch?.trim()
  return {
    key,
    project,
    root,
    ...(name && name !== "HEAD" ? { branch: name } : {}),
    dirty: new Set(parseStatus(status ?? "").slice(0, MAX_FILES)),
    ahead: new Set((ahead ?? "").split("\0").filter(Boolean).slice(0, MAX_FILES)),
  }
}

/** Facts for each folder's repository and all its worktrees. Folders outside git are left out. */
export async function readGitWork(folders: Iterable<string>): Promise<GitFacts[]> {
  const repos = new Map<string, string>()
  await Promise.all(
    [...new Set(folders)].map(async (folder) => {
      const common = (await git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir"))?.trim()
      if (common) repos.set(common, folder)
    }),
  )
  const facts = await Promise.all(
    [...repos].map(async ([common, folder]) => {
      const [remote, list] = await Promise.all([git(folder, "config", "--get", "remote.origin.url"), git(folder, "worktree", "list", "--porcelain")])
      const key = remote?.trim() ? remoteKey(remote) : common
      const project = path.basename(remote?.trim() ? key : path.basename(common) === ".git" ? path.dirname(common) : common)
      const roots = (list ?? "")
        .split("\n\n")
        .filter((record) => !/^(bare|prunable)/m.test(record))
        .flatMap((record) => /^worktree (.+)$/m.exec(record)?.[1] ?? [])
      return Promise.all(roots.slice(0, MAX_WORKTREES).map((root) => factsOf(root, key, project)))
    }),
  )
  return facts.flat()
}

const real = async (target: string) => fsp.realpath(target).catch(() => path.resolve(target))

/** Finds the worktree a folder is in: the deepest one, since worktrees may sit inside a checkout. */
export async function worktreeFinder(facts: readonly GitFacts[]): Promise<(folder: string) => Promise<GitFacts | undefined>> {
  const roots = await Promise.all(facts.map(async (fact) => ({ fact, root: await real(fact.root) })))
  roots.sort((a, b) => b.root.length - a.root.length)
  return async (folder) => {
    const at = await real(folder)
    return roots.find(({ root }) => at === root || at.startsWith(root + path.sep))?.fact
  }
}
