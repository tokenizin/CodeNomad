/**
 * Remembers which API key a provider rejected, so model tests stop sending
 * requests that can only fail until the key is changed.
 *
 * Only a short sha256 fingerprint of the key is stored (never the key itself).
 * A rejection applies to exactly the key that was rejected: when the resolved
 * key differs from the stored fingerprint the entry is dropped and testing
 * resumes, which is how "excluded until the key is correctly changed" works
 * without any manual reset.
 */

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export interface KeyRejection {
  /** First 16 hex chars of sha256(key). */
  fingerprint: string
  reason: string
  rejectedAt: number
}

export function fingerprintKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 16)
}

export function keyRejectionsFile(): string {
  return join(process.env.HOME || homedir(), ".config", "codenomad", "model-sync-key-rejections.json")
}

function load(file: string): Map<string, KeyRejection> {
  const map = new Map<string, KeyRejection>()
  try {
    if (!existsSync(file)) return map
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Record<string, KeyRejection>
    for (const [providerId, value] of Object.entries(parsed)) {
      if (value && typeof value.fingerprint === "string") map.set(providerId, value)
    }
  } catch {
    // Unreadable file: start empty; the next rejection rewrites it.
  }
  return map
}

function save(file: string, map: Map<string, KeyRejection>): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(Object.fromEntries(map), null, 2), "utf-8")
  } catch {
    // Non-fatal: the in-memory entry still protects this process.
  }
}

export interface KeyRejectionStore {
  /** The rejection that applies to this exact key, or null (key unknown, never rejected, or changed since). */
  find(providerId: string, apiKey: string): KeyRejection | null
  record(providerId: string, apiKey: string, reason: string): void
  clear(providerId: string): void
  /** Provider ids with a stored rejection (fingerprints only, never keys). */
  list(): Array<{ providerId: string } & KeyRejection>
}

export function createKeyRejectionStore(file: () => string = keyRejectionsFile): KeyRejectionStore {
  let loadedFrom = ""
  let entries = new Map<string, KeyRejection>()
  const sync = () => {
    const path = file()
    if (path !== loadedFrom) {
      entries = load(path)
      loadedFrom = path
    }
    return path
  }

  return {
    find(providerId, apiKey) {
      const path = sync()
      const entry = entries.get(providerId)
      if (!entry) return null
      if (entry.fingerprint === fingerprintKey(apiKey)) return entry
      // The key was changed: the old rejection no longer says anything.
      entries.delete(providerId)
      save(path, entries)
      return null
    },
    record(providerId, apiKey, reason) {
      const path = sync()
      entries.set(providerId, { fingerprint: fingerprintKey(apiKey), reason, rejectedAt: Date.now() })
      save(path, entries)
    },
    clear(providerId) {
      const path = sync()
      if (entries.delete(providerId)) save(path, entries)
    },
    list() {
      sync()
      return Array.from(entries, ([providerId, entry]) => ({ providerId, ...entry }))
    },
  }
}

/** Process-wide store used by the tester. */
export const keyRejections = createKeyRejectionStore()
