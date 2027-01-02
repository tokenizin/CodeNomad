import assert from "node:assert/strict"
import { join } from "node:path"
import { describe, it } from "node:test"
import { isWithinOperatorHome, removalFailureLogLevel } from "./model-removal"

/**
 * TASK-2027-01-01-002 — the log-level decision for a per-config model-removal
 * write failure. The sibling-user glob in opencode-config.ts intentionally
 * discovers per-user configs on multi-user hosts (e.g. /Users/stas/.config/
 * opencode/opencode.json) that the operator can never write, so an EACCES there
 * recurs every sync cycle and is expected. It must be downgraded to debug while
 * every genuine failure (own paths, non-EACCES) stays WARN so nothing real is
 * silenced (AC-1 / AC-2 / AC-4).
 */
describe("removalFailureLogLevel — foreign vs own path EACCES", () => {
  const operatorHome = "/Users/alexshapiro"
  const foreignPath = "/Users/stas/.config/opencode/opencode.json"
  const ownConfigPath = join(operatorHome, ".config/opencode/opencode.json")
  const ownWorkspaceConfigPath = join(operatorHome, "starworld/opencode.json")

  function eAcces(message = "EACCES: permission denied"): { code: string; message: string } {
    return { code: "EACCES", message }
  }
  function ePerm(): { code: string; message: string } {
    return { code: "EPERM", message: "operation not permitted" }
  }
  function eJson(): { code?: string; message: string } {
    return { message: "Unexpected end of JSON input" }
  }

  it("AC-1: EACCES on a sibling-user (foreign) config is downgraded to debug", () => {
    assert.equal(
      removalFailureLogLevel(foreignPath, eAcces(), operatorHome),
      "debug",
      "a foreign-user EACCES must not produce a WARN line every cycle",
    )
  })

  it("AC-2: EACCES on the operator's own config path stays WARN", () => {
    assert.equal(
      removalFailureLogLevel(ownConfigPath, eAcces(), operatorHome),
      "warn",
      "a genuine failure on a path the operator should be able to write must not be silenced",
    )
  })

  it("AC-2: EACCES on the operator's workspace config stays WARN", () => {
    assert.equal(
      removalFailureLogLevel(ownWorkspaceConfigPath, eAcces(), operatorHome),
      "warn",
      "the operator's own workspace config must stay WARN",
    )
  })

  it("a non-EACCES failure on a foreign path stays WARN (genuine defect)", () => {
    assert.equal(
      removalFailureLogLevel(foreignPath, ePerm(), operatorHome),
      "warn",
      "only EACCES on a foreign path is downgraded; a real EPERM must still warn",
    )
    assert.equal(
      removalFailureLogLevel(foreignPath, eJson(), operatorHome),
      "warn",
      "a JSON parse failure on a foreign path must still warn",
    )
  })

  it("an EACCES with no error object stays WARN (never silent for genuine errors)", () => {
    assert.equal(removalFailureLogLevel(foreignPath, null, operatorHome), "warn")
    assert.equal(removalFailureLogLevel(foreignPath, undefined, operatorHome), "warn")
  })
})

describe("isWithinOperatorHome", () => {
  const operatorHome = "/Users/alexshapiro"

  it("returns true for a path under the operator home", () => {
    assert.equal(isWithinOperatorHome(join(operatorHome, ".config/opencode/opencode.json"), operatorHome), true)
  })

  it("returns true when the path equals the home", () => {
    assert.equal(isWithinOperatorHome(operatorHome, operatorHome), true)
  })

  it("returns false for a sibling user's home (the foreign glob target)", () => {
    assert.equal(isWithinOperatorHome("/Users/stas/.config/opencode/opencode.json", operatorHome), false)
  })

  it("is not fooled by a prefix that shares the home's name", () => {
    // /Users/alexshapiro-shared must NOT match home /Users/alexshapiro.
    assert.equal(isWithinOperatorHome("/Users/alexshapiro-shared/opencode.json", operatorHome), false)
  })

  it("resolves relative paths against the given home", () => {
    assert.equal(isWithinOperatorHome(".config/opencode/opencode.json", operatorHome), true)
  })
})
