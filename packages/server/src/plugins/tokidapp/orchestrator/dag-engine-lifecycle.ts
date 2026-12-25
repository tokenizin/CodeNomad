import type { DAGNode, LifecyclePhase } from "./types"

interface PhaseConfig {
  phase: LifecyclePhase
  nodeType: DAGNode['nodeType']
  toolName: string
  timeoutMs: number
  maxRetries: number
  parallelWithNext?: boolean
  isHealing?: boolean
  healingFallback?: LifecyclePhase
  metadata?: Record<string, unknown>
}

const PHASE_CONFIGS: Record<LifecyclePhase, PhaseConfig> = {
  analyze:      { phase: 'analyze',      nodeType: 'tool_exec',      toolName: 'analyze',        timeoutMs: 30000,  maxRetries: 2 },
  diagnose:     { phase: 'diagnose',     nodeType: 'tool_exec',      toolName: 'diagnose',       timeoutMs: 30000,  maxRetries: 2 },
  investigate:  { phase: 'investigate',  nodeType: 'tool_exec',      toolName: 'investigate_codebase', timeoutMs: 30000, maxRetries: 2 },
  identify:     { phase: 'identify',     nodeType: 'tool_exec',      toolName: 'diagnose',       timeoutMs: 30000,  maxRetries: 2 },
  plan:         { phase: 'plan',         nodeType: 'tool_exec',      toolName: 'plan',           timeoutMs: 60000,  maxRetries: 2 },
  test:         { phase: 'test',         nodeType: 'tool_exec',      toolName: 'run_tests',      timeoutMs: 120000, maxRetries: 1, parallelWithNext: true },
  evaluate:     { phase: 'evaluate',     nodeType: 'tool_exec',      toolName: 'evaluate',       timeoutMs: 60000,  maxRetries: 2, parallelWithNext: true },
  validate:     { phase: 'validate',     nodeType: 'tool_exec',      toolName: 'evaluate',       timeoutMs: 60000,  maxRetries: 2 },
  audit:        { phase: 'audit',        nodeType: 'broadcast',      toolName: 'audit',          timeoutMs: 15000,  maxRetries: 1 },
  split:        { phase: 'split',        nodeType: 'tool_exec',      toolName: 'plan',           timeoutMs: 30000,  maxRetries: 2, parallelWithNext: true },
  assign:       { phase: 'assign',       nodeType: 'tool_exec',      toolName: 'assign_task',    timeoutMs: 30000,  maxRetries: 2, parallelWithNext: true },
  broadcast:    { phase: 'broadcast',    nodeType: 'broadcast',      toolName: 'broadcast',      timeoutMs: 15000,  maxRetries: 1 },
  execute:      { phase: 'execute',      nodeType: 'tool_exec',      toolName: 'generate_feature', timeoutMs: 120000, maxRetries: 2 },
  monitor:      { phase: 'monitor',      nodeType: 'broadcast',      toolName: 'monitor',        timeoutMs: 15000,  maxRetries: 1 },
  track:        { phase: 'track',        nodeType: 'tool_exec',      toolName: 'git_status',     timeoutMs: 15000,  maxRetries: 1 },
  alert:        { phase: 'alert',        nodeType: 'broadcast',      toolName: 'alert',          timeoutMs: 15000,  maxRetries: 1 },
  react:        { phase: 'react',        nodeType: 'tool_exec',      toolName: 'diagnose',       timeoutMs: 30000,  maxRetries: 2 },
  learn:        { phase: 'learn',        nodeType: 'tool_exec',      toolName: 'analyze',        timeoutMs: 30000,  maxRetries: 2 },
  reason:       { phase: 'reason',       nodeType: 'tool_exec',      toolName: 'plan',           timeoutMs: 60000,  maxRetries: 2 },
  heal:         { phase: 'heal',         nodeType: 'tool_exec',      toolName: 'diagnose',       timeoutMs: 60000,  maxRetries: 3, isHealing: true },
  update:       { phase: 'update',       nodeType: 'tool_exec',      toolName: 'generate_feature', timeoutMs: 60000, maxRetries: 2 },
  package:      { phase: 'package',      nodeType: 'tool_exec',      toolName: 'git_status',     timeoutMs: 30000,  maxRetries: 2, parallelWithNext: true },
  release:      { phase: 'release',      nodeType: 'tool_exec',      toolName: 'commit_push',    timeoutMs: 60000,  maxRetries: 2, parallelWithNext: true },
  deploy:       { phase: 'deploy',       nodeType: 'tool_exec',      toolName: 'trigger_deploy', timeoutMs: 120000, maxRetries: 1 },
  approve:      { phase: 'approve',      nodeType: 'approval_gate',  toolName: 'approve',        timeoutMs: 300000, maxRetries: 0 },
  notify:       { phase: 'notify',       nodeType: 'broadcast',      toolName: 'broadcast',      timeoutMs: 15000,  maxRetries: 1 },
  report:       { phase: 'report',       nodeType: 'broadcast',      toolName: 'broadcast',      timeoutMs: 15000,  maxRetries: 1 },
  voice_conversation_start:      { phase: 'voice_conversation_start',      nodeType: 'tool_exec',    toolName: 'transcribe_audio',  timeoutMs: 60000,  maxRetries: 1 },
  voice_conversation_transcribe: { phase: 'voice_conversation_transcribe', nodeType: 'tool_exec',    toolName: 'transcribe_audio',  timeoutMs: 30000,  maxRetries: 2 },
  voice_conversation_translate:  { phase: 'voice_conversation_translate',  nodeType: 'tool_exec',    toolName: 'translate_text',    timeoutMs: 15000,  maxRetries: 2 },
  voice_conversation_respond:    { phase: 'voice_conversation_respond',    nodeType: 'tool_exec',    toolName: 'synthesize_speech', timeoutMs: 60000,  maxRetries: 1 },
  voice_conversation_end:        { phase: 'voice_conversation_end',        nodeType: 'broadcast',    toolName: 'broadcast',         timeoutMs: 15000,  maxRetries: 1 },
}

/**
 * Lifecycle template definitions with parallel groups and healing branches.
 * Each template defines phases, parallel groups, and fallback strategies.
 */
const LIFECYCLE_TEMPLATES: Record<string, {
  phases: LifecyclePhase[]
  parallelGroups?: string[][]      // groups of phases that run in parallel
  healingBranches?: Record<string, LifecyclePhase[]>  // phase -> healing fallback chain
  description: string
}> = {
  full_deploy: {
    phases: ['analyze', 'plan', 'approve', 'split', 'assign', 'broadcast', 'execute', 'test', 'evaluate', 'validate', 'audit', 'package', 'release', 'deploy', 'monitor', 'track', 'alert', 'learn'],
    parallelGroups: [
      ['test', 'evaluate'],
      ['split', 'assign', 'broadcast'],
      ['package', 'release'],
      ['monitor', 'track', 'alert'],
    ],
    healingBranches: {
      'test': ['diagnose', 'heal', 'validate'],
      'deploy': ['diagnose', 'heal', 'validate', 'deploy'],
    },
    description: 'Full software lifecycle: analyze → plan → approve → parallel execute → test/evaluate → audit → release → deploy → monitor',
  },

  investigate_issue: {
    phases: ['diagnose', 'investigate', 'identify', 'plan', 'approve', 'heal', 'test', 'validate', 'audit', 'broadcast'],
    parallelGroups: [
      ['test', 'heal'],
    ],
    healingBranches: {
      'identify': ['investigate', 'diagnose', 'reason'],
      'heal': ['diagnose', 'investigate', 'heal'],
    },
    description: 'Issue investigation: diagnose → investigate → identify → plan → approve → heal → test → validate',
  },

  quick_query: {
    phases: ['analyze', 'investigate', 'identify', 'report'],
    parallelGroups: [],
    healingBranches: {},
    description: 'Quick Q&A: analyze → investigate → identify → report',
  },

  deploy_only: {
    phases: ['analyze', 'plan', 'approve', 'package', 'release', 'deploy', 'monitor', 'alert'],
    parallelGroups: [
      ['package', 'release'],
      ['monitor', 'alert'],
    ],
    healingBranches: {
      'deploy': ['diagnose', 'heal', 'validate', 'deploy'],
    },
    description: 'Deploy pipeline: analyze → plan → approve → package → release → deploy → monitor',
  },

  feature_generation: {
    phases: ['analyze', 'plan', 'approve', 'split', 'assign', 'execute', 'test', 'evaluate', 'validate', 'audit', 'broadcast'],
    parallelGroups: [
      ['test', 'evaluate'],
      ['split', 'assign'],
    ],
    healingBranches: {
      'execute': ['diagnose', 'plan', 'approve', 'execute'],
      'test': ['diagnose', 'heal', 'test'],
    },
    description: 'Feature generation: analyze → plan → approve → assign → execute → test → evaluate → deploy',
  },

  financial_assessment: {
    phases: ['analyze', 'investigate', 'evaluate', 'reason', 'plan', 'approve', 'report', 'broadcast'],
    parallelGroups: [
      ['investigate', 'evaluate'],
      ['report', 'broadcast'],
    ],
    healingBranches: {},
    description: 'Financial: analyze → investigate → evaluate → reason → plan → approve → report',
  },

  voice_conversation: {
    phases: [
      'voice_conversation_start',
      'investigate',
      'reason',
      'voice_conversation_translate',
      'voice_conversation_respond',
      'voice_conversation_end',
    ],
    parallelGroups: [
      ['investigate', 'reason'],
      ['voice_conversation_translate', 'voice_conversation_respond'],
    ],
    healingBranches: {
      'investigate': ['diagnose', 'investigate'],
    },
    description: 'Voice conversation: listen → investigate/reason → translate (EN↔ID) → respond (TTS) → loop',
  },
}

/**
 * Build a lifecycle DAG from an intent.
 * Uses rich templates with parallel groups and healing branches.
 * Falls back to simple phase list if no template matches.
 */
export function buildLifecycleDAG(
  intentType: string,
  userInput: string,
  entities: Record<string, string>,
  lifecyclePhases?: LifecyclePhase[],
): { nodes: DAGNode[]; phases: LifecyclePhase[] } {
  const template = LIFECYCLE_TEMPLATES[intentType] || getTemplateForIntentType(intentType)
  const phases = lifecyclePhases || template.phases
  const nodes: DAGNode[] = []

  // Build parallel group index: phase -> group name
  const parallelGroupMap = new Map<string, string>()
  if (template.parallelGroups) {
    for (const group of template.parallelGroups) {
      const groupName = `parallel-${group.join('-')}`
      for (const phase of group) {
        parallelGroupMap.set(phase, groupName)
      }
    }
  }

  // Build healing branch map
  const healingMap = template.healingBranches || {}

  let prevTitle: string | null = null

  for (let i = 0; i < phases.length; i++) {
    const phase = phases[i]
    const nodeTitle = `${phase}-${i}`
    const config = PHASE_CONFIGS[phase]
    const deps: string[] = prevTitle ? [prevTitle] : []

    const parallelGroup = parallelGroupMap.get(phase)
    const nodeType = config.nodeType
    const toolName = config.toolName

    // Check for healing fallback
    const healingFallback = healingMap[phase]
    const healingFallbackDeps = healingFallback
      ? [`${healingFallback[0]}-${i + 1}`]
      : undefined

    nodes.push({
      order: i,
      title: nodeTitle,
      nodeType,
      toolName,
      toolInput: { query: userInput, ...entities, phase },
      status: 'PENDING',
      dependencies: deps,
      parallelGroup,
      maxRetries: config.maxRetries,
      retryCount: 0,
      timeoutMs: config.timeoutMs,
      metadata: {
        phase,
        intentType,
        isHealing: config.isHealing || undefined,
        healingFallback: healingFallback || undefined,
        description: config.nodeType === 'approval_gate'
          ? `Human approval required for: ${phase}`
          : `Executing: ${phase}`,
      },
    })

    prevTitle = nodeTitle
  }

  return { nodes, phases }
}

function getTemplateForIntentType(intentType: string): typeof LIFECYCLE_TEMPLATES[string] {
  switch (intentType) {
    case 'CREATE_ACTION':
      return LIFECYCLE_TEMPLATES.feature_generation
    case 'UPDATE_STATE':
      return LIFECYCLE_TEMPLATES.investigate_issue
    case 'REPORT_ISSUE':
      return LIFECYCLE_TEMPLATES.investigate_issue
    case 'REQUEST_APPROVAL':
      return {
        phases: ['analyze', 'evaluate', 'approve', 'audit', 'broadcast'],
        parallelGroups: [['audit', 'broadcast']],
        healingBranches: {},
        description: 'Approval: analyze → evaluate → approve → audit',
      }
    case 'ASSESS_FINANCIAL':
      return LIFECYCLE_TEMPLATES.financial_assessment
    case 'PREDICT_NEXT_STEP':
      return {
        phases: ['analyze', 'reason', 'plan', 'approve', 'broadcast'],
        parallelGroups: [],
        healingBranches: {},
        description: 'Recommendation: analyze → reason → plan → approve',
      }
    default:
      return LIFECYCLE_TEMPLATES.quick_query
  }
}

/**
 * Get all available lifecycle templates with descriptions.
 */
export function getLifecycleTemplates() {
  return Object.entries(LIFECYCLE_TEMPLATES).map(([slug, template]) => ({
    slug,
    phases: template.phases,
    parallelGroups: template.parallelGroups || [],
    hasHealing: Object.keys(template.healingBranches || {}).length > 0,
    description: template.description,
  }))
}

// ── StarGuard API Helpers ───────────────────────────────────────
