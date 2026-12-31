export function formatMonitorTime(value?: string | null): string {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

export const sourceKey = (source: string) => `monitor.source.${source}` as never

const unit = (value: number, name: "second" | "minute" | "hour") =>
  new Intl.NumberFormat(undefined, { style: "unit", unit: name, unitDisplay: "narrow" }).format(value)

/** How long a step took, or has taken so far. Two units at most. */
export function formatDuration(startedAt: string | undefined, endedAt: string | number | undefined): string {
  if (!startedAt || endedAt === undefined) return ""
  const seconds = Math.max(0, Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000))
  if (!Number.isFinite(seconds)) return ""
  if (seconds < 60) return unit(seconds, "second")
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${unit(minutes, "minute")} ${unit(seconds % 60, "second")}`
  return `${unit(Math.floor(minutes / 60), "hour")} ${unit(minutes % 60, "minute")}`
}
