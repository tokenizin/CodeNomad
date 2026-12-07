#!/usr/bin/env python3
"""MCP handshake smoke test for the two Obsidian MCP servers.

Spawns each server via scripts/run-obsidian-mcp.sh (stdio), performs the MCP
handshake (initialize -> notifications/initialized -> tools/list), and reports
serverInfo.name + tool surface. Verifies AC-1/AC-2/AC-3 without a running
OpenCode engine.

Stdio framing: newline-delimited JSON-RPC 2.0 (mcp 1.x stdio_server reads
lines, writes json + "\\n").

Usage:
    .venv/bin/python3 CodeNomad/evidences/mcp-health/obsidian/smoke_handshake.py
"""

import json
import os
import select
import subprocess
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]  # starworld/
LAUNCHER = REPO_ROOT / "scripts" / "run-obsidian-mcp.sh"
HERE = Path(__file__).resolve().parent
LOG_ROOT = HERE / "logs"
LOG_ROOT.mkdir(parents=True, exist_ok=True)

PROTOCOL_VERSION = "2024-11-05"
PROXY_VARS = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
              "http_proxy", "https_proxy", "all_proxy", "no_proxy")


def read_line(proc, timeout=15.0):
    """Read one newline-terminated line from proc.stdout with a deadline."""
    fd = proc.stdout.fileno()
    buf = b""
    deadline = time.time() + timeout
    while True:
        remaining = deadline - time.time()
        if remaining <= 0:
            return None
        ready, _, _ = select.select([fd], [], [], remaining)
        if not ready:
            return None
        ch = os.read(fd, 1)
        if not ch:
            return None
        if ch == b"\n":
            return buf.decode("utf-8", "replace")
        buf += ch


def smoke(label, extra_args, run_log_dir, read_path=None):
    run_log_dir.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    env["OBSIDIAN_MCP_LOG_DIR"] = str(run_log_dir)  # isolated per-server stderr log
    # Seed proxy vars to prove the launcher clears them before the server runs.
    for v in PROXY_VARS:
        env[v] = "http://example.test:9999"
    env["NO_PROXY"] = env["no_proxy"] = "example.test"

    transcript = []
    result = {"label": label, "args": extra_args, "ok": False}

    proc = subprocess.Popen(
        ["bash", str(LAUNCHER), *extra_args],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        env=env, cwd=str(REPO_ROOT),
    )
    try:
        # 1) initialize
        init = {
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": PROTOCOL_VERSION, "capabilities": {},
                       "clientInfo": {"name": "smoke", "version": "0.0.1"}},
        }
        proc.stdin.write((json.dumps(init) + "\n").encode("utf-8"))
        proc.stdin.flush()
        line = read_line(proc, 15.0)
        transcript.append(("<<", line))
        if line is None:
            result["reason"] = "no initialize response"
            return result, transcript
        resp = json.loads(line)
        if "error" in resp:
            result["reason"] = f"initialize error: {resp['error']}"
            return result, transcript
        si = resp.get("result", {}).get("serverInfo", {})
        result["serverInfo.name"] = si.get("name")
        result["protocolVersion"] = resp.get("result", {}).get("protocolVersion")

        # 2) initialized notification (no response expected)
        notif = {"jsonrpc": "2.0", "method": "notifications/initialized"}
        proc.stdin.write((json.dumps(notif) + "\n").encode("utf-8"))
        proc.stdin.flush()

        # 3) tools/list
        tl = {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}
        proc.stdin.write((json.dumps(tl) + "\n").encode("utf-8"))
        proc.stdin.flush()
        line2 = read_line(proc, 15.0)
        transcript.append(("<<", line2))
        if line2 is None:
            result["reason"] = "no tools/list response"
            return result, transcript
        resp2 = json.loads(line2)
        if "error" in resp2:
            result["reason"] = f"tools/list error: {resp2['error']}"
            return result, transcript
        tools = [t.get("name") for t in resp2.get("result", {}).get("tools", [])]
        result["tools"] = tools

        # 4) tools/call read_vault_file (AC-5: behaviour + vault routing unchanged)
        if read_path:
            call = {
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": "read_vault_file", "arguments": {"path": read_path}},
            }
            proc.stdin.write((json.dumps(call) + "\n").encode("utf-8"))
            proc.stdin.flush()
            line3 = read_line(proc, 15.0)
            transcript.append(("<<", line3))
            if line3 is not None:
                resp3 = json.loads(line3)
                content = resp3.get("result", {}).get("content", [])
                text = content[0].get("text", "") if content else ""
                parsed = None
                try:
                    parsed = json.loads(text)
                except Exception:
                    pass
                result["read_vault_file"] = {
                    "path": read_path,
                    "has_content": bool(parsed and parsed.get("content")),
                    "is_error": bool(parsed and parsed.get("error")),
                }

        result["ok"] = (
            result.get("serverInfo.name") is not None
            and "read_vault_file" in tools
            and "search_vault" in tools
            and (not read_path or (result.get("read_vault_file", {}).get("has_content")
                                   and not result.get("read_vault_file", {}).get("is_error")))
        )
        return result, transcript
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        # Save transcript for this run.
        tfile = run_log_dir / "handshake-transcript.txt"
        with tfile.open("w") as fh:
            for direction, line in transcript:
                fh.write(f"{direction} {line}\n" if line else f"{direction} <none>\n")
            fh.write(f"\nRESULT: {json.dumps(result)}\n")


def main():
    runs = [
        ("ObsidianKnowledgeMCP (docs/starworld)", [], LOG_ROOT / "starworld",
         "whitepaper_seed.md"),
        ("Brand3dObsidianMCP (docs/brand3d)", ["--vault", "docs/brand3d"], LOG_ROOT / "brand3d",
         "domains/Brand-3D-Pipeline.md"),
    ]
    results = []
    for label, args, log_dir, read_path in runs:
        r, _t = smoke(label, args, log_dir, read_path=read_path)
        print(json.dumps(r))
        results.append(r)
        # The launcher writes its stderr as <slug>.log; the CodeNomad submodule
        # gitignores *.log, so rename to .txt so the evidence is committable.
        for log_file in log_dir.glob("*.log"):
            log_file.rename(log_file.with_suffix(".txt"))

    names = [r.get("serverInfo.name") for r in results]
    all_ok = all(r.get("ok") for r in results)
    distinct = None not in names and len(set(names)) == len(names)
    print(f"ALL_OK={all_ok}")
    print(f"DISTINCT_NAMES={distinct} {names}")
    sys.exit(0 if (all_ok and distinct) else 1)


if __name__ == "__main__":
    main()
