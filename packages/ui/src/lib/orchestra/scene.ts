import * as THREE from "three"
import type { WorkState } from "../highway"
import { Bow } from "./bow"
import { createCamera, type Look } from "./camera"
import { CONDUCTOR, EMPTY_CHAIR, TIPS } from "./figures"
import { createGlow } from "./glow"
import { addHall, createSpotlights, disposeTree, onFloor, onStaff, STAFF_START } from "./hall"
import { BOW_CELLS, BOW_RATE, COLUMNS, createLight, FLIGHT_S, ROWS } from "./light"
import { INSTRUMENTS, type Part, type Player, type Score } from "./score"

/**
 * The living orchestra. A bow moves once for each tool call an agent really made, a little late, and the light it
 * gives off runs up to the note on the staff. When nothing is going on, nothing is drawn. Names are HTML on top.
 */
export interface OrchestraPoints {
  sections: Array<{ x: number; y: number }>
  lines: Array<{ x: number; y: number }>
  absent: Array<{ x: number; y: number }>
}
interface OrchestraOptions {
  onLayout: (points: OrchestraPoints) => void
  onHover: (id: string | null, x: number, y: number) => void
  /** Null for a click beside everything. */
  onPick: (id: string | null) => void
  onLost: () => void
  /** Too slow to move even at the lowest detail. */
  onSlow: () => void
  /** A bow starts a stroke, as it is seen. */
  onStroke: (id: string) => void
}

/** What is shown happened this long ago: by then every source has been read, so no stroke comes late. */
const BEHIND_S = 16
/** The clock on the graphics card starts again after this: a whole number of flights and of rounds of the bows. */
const ROUND_S = 8640
const CALM_MS = 120_000
const MAX_NOTES = 200
const MAX_SPOTS = 12
const STEP = 32
const CONDUCTOR_COLUMN = COLUMNS - 1
const COLOUR: Record<WorkState, string> = {
  needsYou: "--monitor-needs-you",
  stuck: "--monitor-stuck",
  risk: "--monitor-risk",
  working: "--monitor-working",
  quiet: "--monitor-quiet",
}
/** Healthy players have the colour of their instrument; trouble has the colour it has everywhere. */
const WARMTH = ["#ffdcae", "#ffb27a", "#b9ecf2", "#ffd27a", "#ffb7a6", "#e9e4ff"]
const LEVEL: Record<Part, number> = { asks: 1, broken: 0.8, tangled: 0.95, astray: 0.95, plays: 0.85, waits: 0.42, rests: 0.16 }
/** Places in a player's numbers that change at once: the instrument, and whether the thread is dotted. */
const AT_ONCE = new Set([8, 31])

interface Seated {
  player: Player
  column: number
  bow: Bow
  now: number[] | null
  to: number[]
}
interface Placed {
  now: number[] | null
  to: number[]
}

/** Throws when the browser has no WebGL 2. */
export function createOrchestraScene(host: HTMLElement, options: OrchestraOptions) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" })
  const canvas = renderer.domElement
  host.prepend(canvas)
  const still = window.matchMedia("(prefers-reduced-motion: reduce)")
  const style = getComputedStyle(host)
  const colour = (name: string) => new THREE.Color(style.getPropertyValue(name).trim() || "#888888")
  const stateColour = Object.fromEntries(Object.entries(COLOUR).map(([state, name]) => [state, colour(name)])) as Record<WorkState, THREE.Color>
  const warmth = WARMTH.map((hex) => new THREE.Color(hex))

  const scene = new THREE.Scene()
  const light = createLight(scene, { notes: MAX_NOTES })
  addHall(scene, light.uniforms.px)
  const spotlights = createSpotlights(scene, MAX_SPOTS, stateColour.needsYou)
  const glow = createGlow(renderer)

  const seated = new Map<string, Seated>()
  const notes = new Map<string, Placed>()
  let score: Score | undefined
  let lit: (id: string) => boolean = () => true
  let selected: string | undefined
  let conducting = false
  let placed = false
  /** The names have to be put over the picture again. */
  let astray = true

  // ---------- What each player does ----------

  const target = (player: Player): number[] => {
    const { seat, part, instrument } = player
    const noteOf = (id: string) => {
      const note = score!.notes.find((one) => one.id === id)
      return note ? onStaff(note.angle, note.line) : new THREE.Vector3(0, 8, -9)
    }
    const at = onFloor(seat.angle, seat.radius, seat.floor)
    const note = noteOf(player.id)
    let from = TIPS[instrument]!.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -seat.angle).add(at)
    if (part === "asks") from.y += 0.36
    let first = new THREE.Vector3(from.x * 0.72, from.y + 2.1, from.z * 0.7)
    let second = new THREE.Vector3(note.x * 0.78, note.y - 0.3, note.z * 0.66)
    let end = note
    let tangle = 0
    if (player.tangledWith) {
      const other = noteOf(player.tangledWith)
      first = new THREE.Vector3((from.x + other.x * 0.3) * 0.6, from.y + 2.4, from.z * 0.62)
      second = new THREE.Vector3((note.x + other.x) * 0.42 + (player.id < player.tangledWith ? 0.5 : -0.5), (note.y + other.y) / 2 - 0.7, note.z * 0.6)
      tangle = 1
    }
    const awaited = player.waitsFor ? seated.get(player.waitsFor)?.player.seat : undefined
    if (awaited) {
      from = at.clone().add(new THREE.Vector3(0, 1.55, 0))
      end = onFloor(awaited.angle, awaited.radius, awaited.floor + 1.5)
      first = from.clone().lerp(end, 0.3).add(new THREE.Vector3(0, 0.9, 0))
      second = from.clone().lerp(end, 0.7).add(new THREE.Vector3(0, 0.9, 0))
    }
    if (part === "astray") {
      second = new THREE.Vector3(note.x * 0.5 + 2.6, note.y + 1.9, note.z * 0.42)
      tangle = 0.25
    }
    const quiet = part === "rests" || part === "waits"
    const tint = part === "plays" && player.state === "working" ? warmth[instrument]! : stateColour[player.state]
    return [
      at.x, at.y, at.z, -seat.angle,
      tint.r, tint.g, tint.b, LEVEL[part],
      instrument, 0, 0, part === "asks" ? 0.12 : part === "broken" ? 0.35 : 1,
      first.x, first.y, first.z, tangle,
      second.x, second.y, second.z, awaited ? 1 : quiet ? 0 : part === "asks" ? 0.55 : 1,
      end.x, end.y, end.z, part === "broken" ? 1 : 0,
      0, part === "asks" ? 1 : 0, part === "rests" ? 1 : part === "waits" ? 0.35 : 0, 1.16,
      from.x, from.y, from.z, awaited ? 1 : 0,
    ]
  }

  const put = (column: number, numbers: readonly number[]) => {
    for (let row = 0; row < ROWS; row++) for (let i = 0; i < 4; i++) light.players.data[(row * COLUMNS + column) * 4 + i] = numbers[row * 4 + i] ?? 0
  }
  const putConductor = () => {
    const top = onStaff(0, 4.9)
    const tip = new THREE.Vector3(-0.56, 1.98, -0.74).multiplyScalar(1.2)
    // Mistro turns to the player that is open.
    const seat = selected ? seated.get(selected)?.player.seat : undefined
    put(CONDUCTOR_COLUMN, [
      0, 0.16, 0, Math.PI - (seat?.angle ?? 0),
      1, 0.9, 0.74, conducting ? 0.95 : 0.5,
      6, 0, 0, conducting ? 1 : 0,
      -1.4, 4.2, 0.4, 0,
      1.6, 7.2, -3.2, conducting ? 1 : 0,
      top.x, top.y, top.z, 0,
      // Steps aside when the camera comes close.
      0, 0, 0, camera.camera.position.length() < 6 ? 0 : 1.2,
      tip.x, tip.y + 0.16, tip.z, 0,
    ])
  }

  /** Brings everything nearer to where it should be. True while something still moves. */
  const settle = (part: number): boolean => {
    let moving = false
    const ease = (thing: Placed, atOnce?: ReadonlySet<number>) => {
      const now = (thing.now ??= thing.to.slice())
      thing.to.forEach((to, i) => {
        now[i] = atOnce?.has(i) ? to : now[i]! + (to - now[i]!) * part
        if (Math.abs(to - now[i]!) > 0.004) moving = true
        else now[i] = to
      })
      return now
    }
    const calls: THREE.Vector3[] = []
    for (const [id, one] of seated) {
      const now = ease(one, AT_ONCE)
      put(one.column, now)
      if (!lit(id)) light.players.data[(COLUMNS + one.column) * 4 + 3]! *= 0.1
      else if (one.player.part === "asks") calls.push(new THREE.Vector3(now[0], now[1], now[2]))
    }
    putConductor()
    spotlights(calls.slice(0, MAX_SPOTS))
    let index = 0
    for (const [id, one] of notes) {
      const now = ease(one)
      light.notes.place.setXYZ(index, now[0]!, now[1]!, now[2]!)
      light.notes.size.setX(index, now[3]!)
      light.notes.light.setXYZW(index, now[4]!, now[5]!, now[6]!, now[7]! * (lit(id) ? 1 : 0.1) * (id === selected ? 1.8 : 1))
      index += 1
    }
    light.noteCount(index)
    light.players.texture.needsUpdate = true
    for (const attribute of Object.values(light.notes)) attribute.needsUpdate = true
    return moving
  }

  // ---------- Time: that of the server, a little behind ----------

  const began = Date.now() / 1000
  /** How far the server's clock is ahead of this one, as far as is known. */
  let ahead: number | undefined
  const live = () => Date.now() / 1000 - began + (ahead ?? 0) - BEHIND_S
  let clock = live()
  let written = -Infinity

  /** Writes down where the bows are, up to just after now. */
  const write = () => {
    const last = Math.floor(clock * BOW_RATE) + 2
    for (let cell = Math.max(written + 1, last - BOW_CELLS + 1); cell <= last; cell++) for (const one of seated.values()) writeCell(one, cell)
    if (last !== written) light.bows.texture.needsUpdate = true
    written = last
  }
  const writeCell = ({ column, bow }: Seated, cell: number) => {
    const { place, sound } = bow.at(cell / BOW_RATE)
    const at = (column * BOW_CELLS + (((cell % BOW_CELLS) + BOW_CELLS) % BOW_CELLS)) * 4
    light.bows.data[at] = place
    light.bows.data[at + 1] = sound
  }
  const jump = () => {
    clock = live()
    written = -Infinity
  }
  /** Something is in the air, or about to be. */
  const sounding = () => conducting || [...seated.values()].some(({ bow }) => bow.quietFrom(clock) + FLIGHT_S > clock || (bow.next(clock) ?? Infinity) < clock + 1)

  // ---------- Drawing, only while something moves ----------

  const camera = createCamera(host, canvas, { wake: () => wake(), onHover, onClick })
  let ratio = Math.min(window.devicePixelRatio || 1, 1.6)
  let share = 1
  let playing = true
  let seen = true
  let frame = 0
  let last = 0
  let pace = 0
  let frames = 0
  let slow = false
  let sleeping: ReturnType<typeof setTimeout> | undefined
  let touched = performance.now()

  const size = () => {
    const [width, height] = [host.clientWidth, host.clientHeight]
    if (!width || !height) return
    renderer.setPixelRatio(ratio)
    renderer.setSize(width, height)
    const [w, h] = [Math.floor(width * ratio), Math.floor(height * ratio)]
    glow.resize(w, h)
    light.uniforms.px.value = h / (2 * Math.tan((camera.camera.fov * Math.PI) / 360))
    camera.resize()
    astray = true
    wake()
  }

  /** Gives up sharpness first, then grains, and at last the movement. */
  const keepUp = (seconds: number) => {
    pace = pace ? pace * 0.95 + seconds * 0.05 : seconds
    frames += 1
    if (frames < 90 || pace < 0.034 || slow) return
    frames = 0
    if (ratio > 0.8) {
      ratio = Math.max(0.8, ratio - 0.25)
      size()
    } else if (share > 0.45) {
      share -= 0.25
      light.thin(share)
    } else if (pace > 0.15) {
      slow = true
      options.onSlow()
    }
  }

  const layout = () => {
    if (!score) return
    options.onLayout({
      sections: score.sections.map(({ seat }) => camera.screen(onFloor(seat.angle, seat.radius + 0.5, seat.floor + 2.3))),
      lines: [0, 1, 2, 3, 4].map((line) => camera.screen(onStaff(STAFF_START, line))),
      absent: score.absent.map(({ seat }) => camera.screen(onFloor(seat.angle, seat.radius, -0.1))),
    })
  }

  function draw(time: number) {
    frame = 0
    const since = (time - last) / 1000
    const calm = performance.now() - touched > CALM_MS
    // Nobody is there: half the frames, and the lamps go down a little.
    if (calm && since < 0.03) {
      frame = requestAnimationFrame(draw)
      return
    }
    last = time
    const step = Math.min(0.1, Math.max(0.001, since))
    if (playing) {
      const before = clock
      const gap = live() - clock
      // Catches up gently; after a sleep it is there at once.
      if (Math.abs(gap) > 4) jump()
      else clock += step * (1 + Math.max(-0.5, Math.min(0.5, gap - step)))
      if (clock > before && clock - before < 1) for (const [id, { bow }] of seated) for (let n = bow.begun(before, clock); n > 0; n--) options.onStroke(id)
    }
    write()
    light.uniforms.T.value = ((clock % ROUND_S) + ROUND_S) % ROUND_S
    const part = still.matches || !placed ? 1 : 1 - Math.exp(-step * 2.6)
    const settling = settle(part)
    const travelling = camera.step(still.matches || !placed ? 1 : 1 - Math.exp(-step * 2.8))
    if (travelling || astray) layout()
    astray = travelling
    placed = Boolean(score)
    glow.render(scene, camera.camera, calm ? 0.7 : 1)
    if (!calm) keepUp(Math.min(0.5, since))
    if (!seen || document.hidden) return
    if (settling || travelling || (playing && sounding())) frame = requestAnimationFrame(draw)
    else if (playing) {
      const next = Math.min(...[...seated.values()].map(({ bow }) => bow.next(clock) ?? Infinity))
      if (next < Infinity) sleeping = setTimeout(wake, Math.max(0, next - live() - 0.5) * 1000)
    }
  }
  function wake() {
    clearTimeout(sleeping)
    if (frame || !seen || document.hidden) return
    last = performance.now() - 16
    frame = requestAnimationFrame(draw)
  }

  // ---------- Pointing ----------

  /** The player or note nearest to the pointer, within reach of it. */
  const nearest = (x: number, y: number): string | null => {
    let best: string | null = null
    let reach = 30
    const near = (id: string, at: THREE.Vector3) => {
      const point = camera.screen(at)
      const distance = Math.hypot(point.x - x, point.y - y)
      if (distance < reach) [best, reach] = [id, distance]
    }
    for (const [id, { now }] of seated) if (now) for (const height of [1.1, 0.6]) near(id, new THREE.Vector3(now[0], now[1]! + height, now[2]))
    for (const [id, { now }] of notes) if (now) near(id, new THREE.Vector3(now[0], now[1], now[2]))
    return best
  }
  function onHover(at: { x: number; y: number } | null) {
    const id = at && nearest(at.x, at.y)
    canvas.style.cursor = id ? "pointer" : "grab"
    options.onHover(id, at?.x ?? 0, at?.y ?? 0)
  }
  function onClick(at: { x: number; y: number }) {
    options.onPick(nearest(at.x, at.y))
  }

  const onTouch = () => {
    touched = performance.now()
  }
  const onLost = (event: Event) => {
    event.preventDefault()
    options.onLost()
  }
  const onVisible = () => !document.hidden && wake()
  canvas.addEventListener("webglcontextlost", onLost)
  document.addEventListener("visibilitychange", onVisible)
  const TOUCHES = ["pointermove", "pointerdown", "keydown", "wheel"] as const
  for (const name of TOUCHES) document.addEventListener(name, onTouch, { passive: true })
  const resize = new ResizeObserver(size)
  resize.observe(host)
  const inView = new IntersectionObserver(([entry]) => {
    seen = entry?.isIntersecting ?? true
    if (seen) wake()
  })
  inView.observe(host)

  let looking: Look = { at: "hall" }
  const aim = () => {
    const player = selected ? seated.get(selected)?.player : undefined
    const note = selected ? score?.notes.find((one) => one.id === selected) : undefined
    if (player) camera.look({ at: "player", seat: player.seat })
    else if (note) camera.look({ at: "note", angle: note.angle, line: note.line })
    else camera.look(looking)
  }

  let drawn = ""
  return {
    /** `times`: when each used its tools, and `serverNow`, both by the server's clock, in milliseconds. */
    update(next: Score, times: (id: string) => readonly number[] | undefined, serverNow: number) {
      // A map is as old as it is at the least, so the freshest one tells best.
      ahead = Math.max(ahead ?? -Infinity, (serverNow - Date.now()) / 1000)
      const now = JSON.stringify(next)
      if (now !== drawn) {
        drawn = now
        score = next
        const here = new Set(next.players.map(({ id }) => id))
        for (const id of [...seated.keys()]) {
          if (here.has(id)) continue
          put(seated.get(id)!.column, [])
          seated.delete(id)
        }
        const taken = new Set([...seated.values()].map(({ column }) => column))
        const free = Array.from({ length: CONDUCTOR_COLUMN - next.absent.length }, (_, column) => column).filter((column) => !taken.has(column))
        for (const player of next.players) {
          const known = seated.get(player.id)
          if (known) known.player = player
          else seated.set(player.id, { player, column: free.shift()!, bow: new Bow(), now: null, to: [] })
        }
        for (const one of seated.values()) one.to = target(one.player)
        const cast = new Map<number, number[]>([[CONDUCTOR, [CONDUCTOR_COLUMN]]])
        const add = (shape: number, column: number) => cast.set(shape, [...(cast.get(shape) ?? []), column])
        for (const { player, column } of seated.values()) add(player.instrument + (player.part === "asks" ? INSTRUMENTS.length : 0), column)
        next.absent.forEach(({ seat }, index) => {
          const column = CONDUCTOR_COLUMN - 1 - index
          const at = onFloor(seat.angle, seat.radius, seat.floor)
          put(column, [at.x, at.y, at.z, -seat.angle, 0.6, 0.6, 0.65, 0.3, 0, 0, 0, 0, ...Array(STEP - 17).fill(0), 1.16, 0, 0, 0, 0])
          add(EMPTY_CHAIR, column)
        })
        light.cast(cast)

        const kept = next.notes.slice(0, MAX_NOTES)
        const staying = new Set(kept.map(({ id }) => id))
        for (const id of [...notes.keys()]) if (!staying.has(id)) notes.delete(id)
        for (const note of kept) {
          const at = onStaff(note.angle, note.line)
          const tint = stateColour[note.state]
          const to = [at.x, at.y, at.z, note.size, tint.r, tint.g, tint.b, note.state === "quiet" ? 0.5 : 1]
          const known = notes.get(note.id)
          if (known) known.to = to
          else notes.set(note.id, { now: null, to })
        }
        aim()
        astray = true
        // Held still, the hall is a photo: a new one for each change, not a film.
        if (!playing) jump()
      }
      for (const [id, one] of seated) {
        const heard = one.bow.next(-Infinity) !== undefined
        one.bow.hear((times(id) ?? []).map((at) => at / 1000 - began))
        // Someone new: what it did until now is in the air already.
        if (!heard && Number.isFinite(written)) for (let cell = written - BOW_CELLS + 1; cell <= written; cell++) writeCell(one, cell)
      }
      light.bows.texture.needsUpdate = true
      wake()
    },
    /** Dims all but some, and goes to one. */
    show(match: (id: string) => boolean, id: string | undefined) {
      lit = match
      const moved = id !== selected
      selected = id
      if (moved) aim()
      wake()
    },
    /** The whole hall, or the section at this angle. */
    visit(angle: number | undefined) {
      looking = angle === undefined ? { at: "hall" } : { at: "section", angle }
      aim()
      wake()
    },
    /** Mistro is at work on an answer. */
    conduct(on: boolean) {
      conducting = on
      wake()
    },
    play(on: boolean) {
      playing = on
      slow = false
      frames = 0
      wake()
    },
    dispose() {
      cancelAnimationFrame(frame)
      frame = 0
      seen = false
      clearTimeout(sleeping)
      resize.disconnect()
      inView.disconnect()
      canvas.removeEventListener("webglcontextlost", onLost)
      document.removeEventListener("visibilitychange", onVisible)
      for (const name of TOUCHES) document.removeEventListener(name, onTouch)
      camera.dispose()
      disposeTree(scene)
      light.dispose()
      glow.dispose()
      renderer.dispose()
      // Browsers keep only a few contexts; opening the view again must not use up another.
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
