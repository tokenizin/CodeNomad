import type { ModelStatus } from "../../../ui/src/types/session"

export interface ModelTestResult {
  providerId: string
  modelId: string
  status: ModelStatus
  latencyMs: number
  errorDetails?: string
  testedAt: number
  /** Provider answered 404/410 for this model (not found / retired) */
  gone?: boolean
  /** Set by the server when a gone model was removed from the list */
  removed?: boolean
  /**
   * True when the provider rejects this model outright (not found, retired,
   * batch-only, privacy-blocked, BYOK-only): the model is deleted from the
   * sync cache + removed list so later syncs/tests never see it again.
   * Inconclusive failures (key/timeout/rate/server/network) never set this.
   */
  unsupported?: boolean
  /** User-facing remediation steps for non-available results (recommendations). */
  recommendations?: string[]
  /**
   * No request was sent: this provider's API key was already rejected, so the
   * model is not retested (and stays out of the available list) until the key
   * is changed.
   */
  skipped?: boolean
  /** The provider rejected the API key (this test, or an earlier one that was remembered). */
  keyRejected?: boolean
  /**
   * The model's reply to the test prompt acknowledged it ("OK"). Only an
   * acknowledged result is verified for the picker; a bare HTTP 200 is not.
   */
  acknowledged?: boolean
}

export interface TestModelOptions {
  providerId: string
  modelId: string
  apiKey?: string
  baseUrl?: string
  timeoutMs?: number
}
