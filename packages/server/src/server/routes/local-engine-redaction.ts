/**
 * SCR-2026-12-05-001 (T5) — secret redaction for the engine `/config/providers`
 * response.
 *
 * The OpenCode engine returns the live `opencode` API key (`oc_sk_…`) in
 * `provider.key` (and sometimes in `provider.options.headers.Authorization`).
 * The UI `fetchProviders` path used to call the engine SDK route directly, so
 * the key reached the browser. `GET /api/local-engine/providers` wraps that
 * route server-side and uses this module to strip secret-shaped fields for
 * non-owner callers before the payload crosses the trust boundary.
 *
 * Policy (TECH_NOTES §2 Q3):
 *   - Owner callers (`isOwnerIdentity(request.auth) === true`) receive the raw
 *     payload, unchanged.
 *   - Non-owner callers get `provider.key`, `provider.apiKey`,
 *     `provider.authorization`, `provider.options.headers.Authorization`, and
 *     any header value matching the secret regex replaced with the literal
 *     `"[redacted]"`. Key **presence** is preserved as `hasKey: true` so the UI
 *     can still show "configured".
 *   - Error/echo paths are redacted too (a thrown error must not echo the key).
 *
 * The helper is pure and side-effect free so it can be unit-tested in isolation.
 */

/** Header/field values that look like secrets. Covers bearer/basic schemes and common key prefixes. */
const SECRET_VALUE_PATTERN = /^(Bearer |Basic |oc_sk_|sk-|xai-)/

/**
 * Fields on a provider object (or any object) whose value is a direct secret
 * and must be replaced with `"[redacted]"` regardless of shape.
 */
const SECRET_FIELDS = new Set(["key", "apiKey", "authorization"])

/** The literal every redacted secret becomes. */
export const REDACTED = "[redacted]"

/**
 * Redact a single header value: secret-shaped strings become `"[redacted]"`;
 * other values pass through.
 */
function redactHeaderValue(value: unknown): unknown {
  if (typeof value === "string" && SECRET_VALUE_PATTERN.test(value)) return REDACTED
  return value
}

/**
 * Walk a `headers` record (or any nested object of header values) and redact
 * secret-shaped values. Also redacts the `Authorization` key by name even when
 * the value does not match the regex (a non-standard scheme is still a secret).
 */
function redactHeaders(headers: unknown): unknown {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return headers
  const record = headers as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(record)) {
    if (name.toLowerCase() === "authorization") {
      out[name] = REDACTED
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      out[name] = redactHeaders(value)
    } else {
      out[name] = redactHeaderValue(value)
    }
  }
  return out
}

/**
 * Redact secret fields on a provider object in place. Sets `hasKey: true` when
 * the provider had a `key` (the UI uses this to show "configured" without the
 * value), then replaces `key`/`apiKey`/`authorization` with `"[redacted]"`.
 * Also walks `options.headers` for Authorization and secret-shaped values.
 */
function redactProvider(provider: Record<string, unknown>): void {
  // Preserve key presence so the UI can show "configured" without the value.
  if (provider.key !== undefined || provider.apiKey !== undefined || provider.authorization !== undefined) {
    provider.hasKey = true
  }
  for (const field of SECRET_FIELDS) {
    if (provider[field] !== undefined) provider[field] = REDACTED
  }
  const options = provider.options
  if (options && typeof options === "object" && !Array.isArray(options)) {
    const optionsRecord = options as Record<string, unknown>
    const headers = optionsRecord.headers
    if (headers && typeof headers === "object" && !Array.isArray(headers)) {
      optionsRecord.headers = redactHeaders(headers)
    }
  }
}

/**
 * Redact the engine `/config/providers` payload for a non-owner caller. Returns
 * a new payload (shallow-cloned at the provider level; provider objects are
 * copied so the engine's in-memory record is not mutated). Owners receive the
 * input unchanged.
 *
 * The input shape matches the OpenCode engine response:
 * `{ providers: Array<Provider>, default: Record<string, string> }`.
 */
export function redactProvidersResponse<T extends { providers?: unknown[] }>(
  payload: T,
  isOwner: boolean,
): T {
  if (isOwner) return payload
  if (!payload || typeof payload !== "object") return payload
  const providers = payload.providers
  if (!Array.isArray(providers)) return payload

  const redactedProviders = providers.map((provider) => {
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) return provider
    const copy: Record<string, unknown> = { ...(provider as Record<string, unknown>) }
    redactProvider(copy)
    return copy
  })

  return { ...payload, providers: redactedProviders }
}

/**
 * Redact an error/echo body for a non-owner caller. Any string value that looks
 * like a secret is replaced with `"[redacted]"`; the structure is preserved so
 * the UI can still render the error shape. Owners receive the input unchanged.
 */
export function redactErrorBody<T>(body: T, isOwner: boolean): T {
  if (isOwner) return body
  if (typeof body === "string") {
    return (SECRET_VALUE_PATTERN.test(body) ? REDACTED : body) as unknown as T
  }
  if (!body || typeof body !== "object") return body
  if (Array.isArray(body)) return body.map((item) => redactErrorBody(item, isOwner)) as unknown as T

  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (SECRET_FIELDS.has(key) && value !== undefined) {
      out[key] = REDACTED
    } else if (typeof value === "string") {
      out[key] = SECRET_VALUE_PATTERN.test(value) ? REDACTED : value
    } else if (value && typeof value === "object") {
      out[key] = redactErrorBody(value, isOwner)
    } else {
      out[key] = value
    }
  }
  return out as unknown as T
}
