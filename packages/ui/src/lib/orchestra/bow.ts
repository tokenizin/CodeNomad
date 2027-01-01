/** Turns the times at which an agent used its tools into the strokes of a bow: one pull for each, and rest in between. */

/** How long an unhurried stroke takes, in seconds. The next one cuts it short. */
const STROKE_S = 1.5
/** Calls closer together than this are one stroke: an agent may start several at once. */
const TOGETHER_S = 0.3
const RISE_S = 0.12
const FADE_S = 0.6
/** Strokes older than this have left the air. */
const KEEP_S = 30

interface Stroke {
  at: number
  /** The bow goes up, then down. */
  towards: 1 | -1
}

export class Bow {
  private strokes: Stroke[] = []

  /** Takes in the times it does not know yet, in seconds. */
  hear(times: readonly number[]): void {
    for (const at of times) {
      const last = this.strokes[this.strokes.length - 1]
      if (!last || at - last.at >= TOGETHER_S) this.strokes.push({ at, towards: last?.towards === 1 ? -1 : 1 })
    }
    const newest = this.strokes[this.strokes.length - 1]?.at ?? 0
    while (this.strokes.length > 1 && newest - this.strokes[0]!.at > KEEP_S) this.strokes.shift()
  }

  /** Where the bow is, from -1 to 1, and how much it sounds, from 0 to 1. */
  at(time: number): { place: number; sound: number } {
    const index = this.latest(time)
    if (index < 0) return { place: this.strokes[0] ? -this.strokes[0].towards : 0, sound: 0 }
    const { at, towards } = this.strokes[index]!
    const part = Math.min(1, (time - at) / this.length(index))
    const before = index > 0 ? this.sound(index - 1, time) : 0
    return { place: towards * (2 * part * part * (3 - 2 * part) - 1), sound: Math.max(before, this.sound(index, time)) }
  }

  /** How many strokes began after one moment and by another. */
  begun(after: number, until: number): number {
    return this.strokes.filter(({ at }) => at > after && at <= until).length
  }

  /** The first stroke after a moment. */
  next(after: number): number | undefined {
    return this.strokes.find(({ at }) => at > after)?.at
  }

  /** When the last stroke that has begun fades away. */
  quietFrom(time: number): number {
    const index = this.latest(time)
    return index < 0 ? -Infinity : this.strokes[index]!.at + this.length(index) + 3 * FADE_S
  }

  /** Which stroke began last, or -1. */
  private latest(time: number): number {
    let index = this.strokes.length - 1
    while (index >= 0 && this.strokes[index]!.at > time) index -= 1
    return index
  }

  private length(index: number): number {
    const next = this.strokes[index + 1]
    return next ? Math.min(STROKE_S, next.at - this.strokes[index]!.at) : STROKE_S
  }

  private sound(index: number, time: number): number {
    const since = time - this.strokes[index]!.at
    return Math.min(1, since / RISE_S) * Math.min(1, Math.exp((this.length(index) - since) / FADE_S))
  }
}
