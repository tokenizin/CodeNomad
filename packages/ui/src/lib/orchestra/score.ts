import type { WorkItem, WorkOverlap, WorkSource, WorkStage, WorkTool } from "@codenomad/api-types"
import { WORK_STAGES, WORK_STATES, workState, type WorkState } from "../highway.ts"
import { assignSlots, type Slots } from "../monitor-slots.ts"

/**
 * Mistro Control as an orchestra: each piece of work is a player, its tool the instrument, and the line its note
 * stands on is its stage. This is the part without pictures: who sits where, and what each one is doing.
 */
export type Seating = "project" | "tool" | "model"

/** What a player does. Each has its own gesture, so a look at the hall tells them apart without colour. */
export type Part = "asks" | "broken" | "tangled" | "astray" | "plays" | "waits" | "rests"

/** The hall, in its own units. Angles go from left to right, 0 is the middle. */
export const HALL = { half: 1.28, rows: [3.9, 5.6, 7.3, 9], floors: [0, 0.32, 0.72, 1.18] } as const
export const STAFF_RADIUS = 12.4
export const MAX_PLAYERS = 56
const MAX_SECTIONS = 8
const SECTION_GAP = 0.07
/** Room for one player, if it can be had, and then less. */
const ELBOWS = [1.5, 1.3, 1.1, 0.95]
const TIGHTEST = 0.8
/** The staff is a little narrower than the seats. */
const STAFF_PART = 0.84

export const INSTRUMENTS = ["violin", "cello", "flute", "trumpet", "timpani", "harp"] as const
const INSTRUMENT_OF: Record<WorkTool, number> = { "claude-code": 0, opencode: 1, cursor: 2, codenomad: 3, nomadworks: 4, git: 5 }

export interface Seat {
  angle: number
  radius: number
  floor: number
}
export interface Note {
  id: string
  angle: number
  line: number
  /** Smaller where many share a line. */
  size: number
  state: WorkState
}
export interface Player {
  id: string
  seat: Seat
  /** Place in `INSTRUMENTS`. */
  instrument: number
  part: Part
  state: WorkState
  /** The one whose files it changes too. */
  tangledWith?: string
  /** The one it waits for. */
  waitsFor?: string
}
export interface Section {
  /** `none`: has no such thing, as a branch has no model. `more`: the quieter ones, together. */
  kind: "named" | "none" | "more"
  name: string
  /** Its middle, in its last row. */
  seat: Seat
  players: number
}
export interface Score {
  sections: Section[]
  players: Player[]
  notes: Note[]
  /** Tools whose work cannot be seen: an empty chair each, never a made-up player. */
  absent: Array<{ tool: WorkSource["tool"]; seat: Seat }>
  /** Players that did not fit. Their notes are there. */
  hidden: number
}

const ASTRAY = ["drift", "late", "outOfOrder"] as const

export function partOf(item: WorkItem): Part {
  const state = workState(item)
  if (state === "needsYou") return "asks"
  if (state === "stuck") return "broken"
  if (item.flags.includes("overlap")) return "tangled"
  if (ASTRAY.some((flag) => item.flags.includes(flag))) return "astray"
  if (item.running) return "plays"
  return item.flags.includes("waitingOn") ? "waits" : "rests"
}

/** Done work has left the stage; only its note stays. Unless someone is at it again, or it needs somebody. */
const onStage = (item: WorkItem) => item.stage !== "done" || item.running || ["needsYou", "stuck"].includes(workState(item))
const urgency = (item: WorkItem) => WORK_STATES.indexOf(workState(item)) * 2 - Number(item.running)
const groupOf = (item: WorkItem, by: Seating) => (by === "project" ? item.project : by === "tool" ? item.tool : (item.model ?? ""))

/** Places for so many in a section, from the front row back. */
function seatsIn(from: number, span: number, count: number): Seat[] {
  const room = (elbow: number) => HALL.rows.map((radius) => Math.max(1, Math.floor((span * radius) / elbow)))
  const all = (rows: number[]) => rows.reduce((sum, row) => sum + row, 0)
  const rows = ELBOWS.map(room).find((fits) => all(fits) >= count) ?? room(Math.min(TIGHTEST, (TIGHTEST * all(room(TIGHTEST))) / count / 1.3))
  const seats: Seat[] = []
  rows.forEach((fits, row) => {
    const here = Math.min(row === rows.length - 1 ? Infinity : fits, count - seats.length)
    for (let place = 0; place < here; place++) seats.push({ angle: from + (span * (place + 0.5)) / here, radius: HALL.rows[row]!, floor: HALL.floors[row]! })
  })
  return seats
}

/** Seats the orchestra. Keeps the places it gave, so a player is found where it was. */
export function scoreBuilder() {
  let places = new Map<string, Slots>()
  return (items: readonly WorkItem[], overlaps: readonly WorkOverlap[], sources: readonly WorkSource[], by: Seating): Score => {
    const wanted = items.filter(onStage)
    const playing = new Set([...wanted].sort((a, b) => urgency(a) - urgency(b)).slice(0, MAX_PLAYERS).map((item) => item.id))

    const groups = new Map<string, WorkItem[]>()
    for (const item of items) groups.set(groupOf(item, by), [...(groups.get(groupOf(item, by)) ?? []), item])
    const first = (rows: readonly WorkItem[]) => Math.min(...rows.map(urgency))
    const ranked = [...groups].sort(([, a], [, b]) => first(a) - first(b) || b.length - a.length)
    const named = ranked.length > MAX_SECTIONS ? ranked.slice(0, MAX_SECTIONS - 1) : ranked
    const rest = ranked.slice(named.length).flatMap(([, rows]) => rows)
    // By name, so a section keeps its side of the hall whatever happens in it.
    const sections = named
      .sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b, "en", { numeric: true }))
      .map(([name, rows]) => ({ kind: name ? ("named" as const) : ("none" as const), name, rows }))
    const all = [...sections, ...(rest.length > 0 ? [{ kind: "more" as const, name: "", rows: rest }] : [])]

    const next = new Map<string, Slots>()
    const slotsOf = (key: string, ids: string[]) => {
      const slots = assignSlots(places.get(key) ?? new Map(), ids)
      next.set(key, slots)
      return { slots, size: Math.max(0, ...slots.values()) + 1 }
    }
    const seated = all.map((section) => {
      const key = `${by}\0${section.kind}\0${section.name}`
      return { ...section, key, ...slotsOf(key, section.rows.filter((item) => playing.has(item.id)).map((item) => item.id)) }
    })

    const room = 2 * HALL.half - SECTION_GAP * (seated.length - 1)
    const share = seated.map((section) => Math.max(2, section.size))
    const total = share.reduce((sum, part) => sum + part, 0)
    const sharing = new Set(overlaps.flatMap(({ a, b }) => [a, b]))
    const players: Player[] = []
    const notes: Note[] = []
    let from = -HALL.half
    const drawn = seated.map((section, index): Section => {
      const span = (room * share[index]!) / total
      const seats = seatsIn(from, span, section.size)
      for (const item of section.rows) {
        const slot = section.slots.get(item.id)
        if (slot === undefined) continue
        const overlap = sharing.has(item.id) ? overlaps.find(({ a, b }) => (a === item.id && playing.has(b)) || (b === item.id && playing.has(a))) : undefined
        const part = partOf(item)
        const waitsFor = part === "waits" ? item.dependsOn.find((id) => playing.has(id)) : undefined
        players.push({
          id: item.id,
          seat: seats[slot]!,
          instrument: INSTRUMENT_OF[item.tool],
          part,
          state: workState(item),
          ...(part === "tangled" && overlap ? { tangledWith: overlap.a === item.id ? overlap.b : overlap.a } : {}),
          ...(waitsFor ? { waitsFor } : {}),
        })
      }
      WORK_STAGES.forEach((stage: WorkStage, line) => {
        const here = section.rows.filter((item) => item.stage === stage)
        const { slots, size } = slotsOf(`${section.key}\0${stage}`, here.map((item) => item.id))
        const each = (span * STAFF_PART) / size
        for (const item of here) {
          notes.push({ id: item.id, angle: from * STAFF_PART + each * (slots.get(item.id)! + 0.5), line, size: Math.min(0.92, Math.max(0.36, each * STAFF_RADIUS * 1.5)), state: workState(item) })
        }
      })
      const middle = from + span / 2
      const back = seats[seats.length - 1]!
      from += span + SECTION_GAP
      return { kind: section.kind, name: section.name, seat: { angle: middle, radius: back.radius, floor: back.floor }, players: section.slots.size }
    })
    places = next

    const absent = sources
      .filter((source) => source.state === "unsupported")
      .slice(0, 4)
      .map(({ tool }, index) => ({
        tool,
        seat: { angle: (index % 2 ? -1 : 1) * (HALL.half + 0.16), radius: HALL.rows[1 - (index >> 1)]! + 0.4, floor: 0 },
      }))
    return { sections: drawn, players, notes, absent, hidden: wanted.length - players.length }
  }
}
