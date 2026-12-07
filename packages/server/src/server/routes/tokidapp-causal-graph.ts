// ── WebSocket Upgrade Handler ────────────────────────────────



// ── Causal Graph Update Helper ───────────────────────────────

export function emitCausalGraphUpdate(
  send: (msg: string) => void,
  toolName: string,
  result: string,
  stepId: string,
) {
  const now = Date.now()
  const rand = Math.random().toString(36).slice(2, 6)
  const evidenceId = `evidence-${now}-${rand}`
  const nodes: any[] = [{
    id: evidenceId,
    nodeType: "Evidence",
    label: `Tool: ${toolName}`,
    description: result.slice(0, 300),
    confidence: 1.0,
    sourceStepId: stepId,
  }]
  const edges: any[] = []

  // Hypothesis for analysis tools
  if (["investigate_codebase", "analyze", "diagnose", "plan", "evaluate"].includes(toolName)) {
    const hypothesisId = `hypothesis-${now}-${rand}`
    nodes.push({
      id: hypothesisId,
      nodeType: "Hypothesis",
      label: `Analysis from ${toolName}`,
      description: result.slice(0, 150),
      confidence: 0.6,
      sourceStepId: stepId,
    })
    edges.push({
      sourceId: evidenceId,
      targetId: hypothesisId,
      label: "REVEALS",
    })
  }

  // Vulnerability for security/audit tools
  if (["security_scan", "run_a11y_audit"].includes(toolName)) {
    const vulnId = `vuln-${now}-${rand}`
    nodes.push({
      id: vulnId,
      nodeType: "Vulnerability",
      label: `Finding: ${toolName}`,
      description: result.slice(0, 200),
      confidence: 0.8,
      sourceStepId: stepId,
    })
    edges.push({
      sourceId: evidenceId,
      targetId: vulnId,
      label: "REVEALS",
    })
  }

  // Exploit for test failures
  if (toolName === "run_tests" && result.toLowerCase().includes("fail")) {
    const exploitId = `exploit-${now}-${rand}`
    nodes.push({
      id: exploitId,
      nodeType: "Exploit",
      label: `Test failure: ${stepId}`,
      description: result.slice(0, 200),
      confidence: 0.9,
      sourceStepId: stepId,
    })
    edges.push({
      sourceId: evidenceId,
      targetId: exploitId,
      label: "ENABLES",
    })
  }

  send(JSON.stringify({
    type: "causal_graph_update",
    causalNodes: nodes,
    causalEdges: edges,
  }))
}
