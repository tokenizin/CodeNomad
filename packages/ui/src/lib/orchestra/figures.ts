import * as THREE from "three"

/**
 * The players, built from simple solids: made of light, without faces, so that nobody takes a process for a person.
 * Every surface is made twice: a smooth body, and grains of light on it.
 */
export interface Shape {
  grains: THREE.BufferGeometry
  body: THREE.BufferGeometry
}
/** Shapes: one for each instrument sitting, then each standing, then these two. */
export const CONDUCTOR = 12
export const EMPTY_CHAIR = 13
export const SHAPES = 14

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const TURN = Math.PI * 2
const SIDES = [-1, 1] as const

/** Where the light leaves each instrument. */
export const TIPS = [V(-0.17, 1.24, 0.28), V(0.02, 0.58, 0.64), V(0.52, 1.27, 0.2), V(0, 1.3, 0.8), V(0, 0.95, 0.56), V(0.1, 1, 0.46)]

/** x, y, z, its normal, how far it goes with the hand, how much it shines. */
type Point = number[]
/** `hand`: how far a part moves with the hand, 0 to 1. `shine`: how much light it gives back. */
interface Look {
  hand?: number
  handEnd?: number
  shine?: number
}

class Figure {
  readonly grains: Point[] = []
  readonly body: Point[] = []

  private skin(at: (turn: number, along: number) => Point, around: number, steps: number) {
    const q = (u: number, v: number) => at((u / around) * TURN, v / steps)
    for (let u = 0; u < around; u++) for (let v = 0; v < steps; v++) this.body.push(q(u, v), q(u + 1, v), q(u, v + 1), q(u + 1, v), q(u + 1, v + 1), q(u, v + 1))
  }

  grain(at: THREE.Vector3, normal: THREE.Vector3, { hand = 0, shine = 1 }: Look = {}) {
    this.grains.push([at.x, at.y, at.z, normal.x, normal.y, normal.z, hand, shine])
  }

  ball(centre: THREE.Vector3, size: THREE.Vector3, grains: number, { hand = 0, shine = 1 }: Look = {}) {
    const point = (turn: number, y: number): Point => {
      const h = Math.sqrt(Math.max(0, 1 - y * y))
      const d = V(h * Math.cos(turn), y, h * Math.sin(turn))
      const normal = d.clone().divide(size).normalize()
      const at = d.multiply(size).add(centre)
      return [at.x, at.y, at.z, normal.x, normal.y, normal.z, hand, shine]
    }
    this.skin((turn, along) => point(turn, Math.cos(along * Math.PI)), 16, 10)
    for (let i = 0; i < grains * 1.9; i++) this.grains.push(point(Math.random() * TURN, Math.random() * 2 - 1))
  }

  limb(a: THREE.Vector3, b: THREE.Vector3, from: number, to: number, grains: number, { hand = 0, handEnd = hand, shine = 1 }: Look = {}) {
    const axis = b.clone().sub(a).normalize()
    const side = V(0, 1, 0.01).cross(axis)
    if (side.lengthSq() < 0.02) side.set(1, 0, 0)
    side.normalize()
    const other = axis.clone().cross(side)
    const point = (turn: number, along: number): Point => {
      const out = side.clone().multiplyScalar(Math.cos(turn)).addScaledVector(other, Math.sin(turn))
      const at = a.clone().lerp(b, along).addScaledVector(out, from + (to - from) * along)
      return [at.x, at.y, at.z, out.x, out.y, out.z, hand + (handEnd - hand) * along, shine]
    }
    const thick = Math.max(from, to) > 0.03
    this.skin(point, thick ? 14 : 6, 2)
    // Round ends, so that the joints of arms and legs close.
    if (thick && shine < 1) {
      this.ball(a, V(from, from, from), 0, { hand, shine })
      this.ball(b, V(to, to, to), 0, { hand: handEnd, shine })
    }
    for (let i = 0; i < grains * 1.9; i++) this.grains.push(point(Math.random() * TURN, Math.random()))
  }

  rod(a: THREE.Vector3, b: THREE.Vector3, grains: number, look: Look = {}, radius = 0.008) {
    this.limb(a, b, radius, radius, grains, { shine: 1.5, ...look })
  }

  /** One half of a kettledrum's pair, with its skin. */
  drum(x: number) {
    const wide = (along: number) => 0.29 * Math.sqrt(1 - along * along * 0.9)
    this.skin((turn, along) => [x + wide(along) * Math.cos(turn), 0.82 - along * 0.34, 0.56 + wide(along) * Math.sin(turn), Math.cos(turn) * 0.9, -0.35, Math.sin(turn) * 0.9, 0, 0.55], 22, 6)
    this.skin((turn, along) => [x + 0.29 * along * Math.cos(turn), 0.822, 0.56 + 0.29 * along * Math.sin(turn), 0, 1, 0, 0, 0.9], 22, 1)
    for (let i = 0; i < 420; i++) {
      const turn = Math.random() * TURN
      const along = Math.random()
      const r = wide(along) + 0.01
      this.grain(V(x + r * Math.cos(turn), 0.82 - along * 0.34, 0.56 + r * Math.sin(turn)), V(Math.cos(turn), -0.3, Math.sin(turn)).normalize(), { shine: 0.9 })
      if (i < 130) this.grain(V(x + 0.3 * Math.cos(turn), 0.83, 0.56 + 0.3 * Math.sin(turn)), V(0, 1, 0), { shine: 2 })
    }
  }
}

function chair(f: Figure, hip: number) {
  f.ball(V(0, hip - 0.1, 0.02), V(0.24, 0.03, 0.22), 50, { shine: 0.35 })
  for (const x of [-0.18, 0.18]) {
    f.rod(V(x, hip - 0.1, -0.14), V(x, 0.01, -0.18), 14, { shine: 0.3 }, 0.012)
    f.rod(V(x, hip - 0.1, 0.16), V(x, 0.01, 0.18), 14, { shine: 0.3 }, 0.012)
  }
}

function desk(f: Figure, z: number) {
  for (let i = 0; i < 170; i++) f.grain(V((Math.random() - 0.5) * 0.46, 0.74 + Math.random() * 0.26, z), V(0, 0.3, -1).normalize(), { shine: 0.55 })
  f.rod(V(0, 0.74, z), V(0, 0.02, z), 22, { shine: 0.4 })
}

type Arm = (side: 1 | -1, elbow: THREE.Vector3, hand: THREE.Vector3, moves: number) => void
/** `shoulder` and `head` are heights. */
type Play = (f: Figure, arm: Arm, shoulder: number, head: number, standing: boolean) => void

const violin: Play = (f, arm, shoulder) => {
  const centre = V(-0.13, shoulder + 0.05, 0.2)
  const neck = V(-0.55, -0.06, 0.83).normalize()
  for (const [along, r] of [[-0.07, 0.1], [0.07, 0.078]] as const) f.ball(centre.clone().addScaledVector(neck, along), V(r, 0.024, r), 130, { shine: 1.3 })
  const end = centre.clone().addScaledVector(neck, 0.42)
  f.rod(centre, end, 60, { shine: 1.6 }, 0.012)
  arm(-1, V(-0.36, shoulder - 0.27, 0.22), end.clone().add(V(0, -0.03, 0)), 0)
  const bridge = centre.clone().addScaledVector(neck, 0.08).add(V(0, 0.045, 0))
  const bow = V(0.84, -0.4, -0.32).normalize()
  const grip = bridge.clone().addScaledVector(bow, 0.42)
  f.rod(bridge.clone().addScaledVector(bow, -0.3), grip, 100, { hand: 1, shine: 2.2 }, 0.006)
  arm(1, V(0.4, shoulder - 0.22, 0.14), grip, 1)
}

const cello: Play = (f, arm, shoulder, _head, standing) => {
  const neck = V(-0.06, 0.94, -0.34).normalize()
  const centre = V(0.01, standing ? 0.72 : 0.5, 0.5)
  const along = (by: number) => centre.clone().addScaledVector(neck, by)
  f.ball(along(-0.14), V(0.2, 0.2, 0.085), 260, { shine: 1.2 })
  f.ball(along(0.16), V(0.155, 0.17, 0.08), 200, { shine: 1.2 })
  const top = along(0.86)
  f.rod(along(0.3), top, 70, {}, 0.018)
  f.ball(top, V(0.03, 0.04, 0.04), 20, { shine: 1.4 })
  for (const x of [-0.02, 0, 0.02]) f.rod(centre.clone().add(V(x, -0.08, 0.1)), top.clone().add(V(x * 0.5, 0, 0.03)), 40, { shine: 2.2 }, 0.002)
  f.rod(along(-0.34), V(0.03, 0.01, 0.62), 16)
  arm(-1, V(-0.36, shoulder - 0.2, 0.2), along(0.62).add(V(-0.01, 0, 0.05)), 0)
  f.rod(V(-0.34, 0.5, 0.64), V(0.44, 0.6, 0.6), 110, { hand: 1, shine: 2.2 }, 0.007)
  arm(1, V(0.43, shoulder - 0.28, 0.2), V(0.44, 0.61, 0.58), 1)
}

const flute: Play = (f, arm, shoulder, head) => {
  f.rod(V(-0.03, head - 0.05, 0.15), V(0.52, head - 0.1, 0.2), 170, { hand: 0.6, shine: 2.1 }, 0.014)
  arm(-1, V(-0.28, shoulder - 0.2, 0.28), V(0.14, head - 0.11, 0.2), 0.6)
  arm(1, V(0.42, shoulder - 0.18, 0.16), V(0.36, head - 0.13, 0.2), 0.6)
}

const trumpet: Play = (f, arm, shoulder, head) => {
  f.rod(V(0, head - 0.05, 0.15), V(0, head - 0.07, 0.66), 100, { hand: 0.7, shine: 1.8 }, 0.014)
  f.rod(V(0, head - 0.17, 0.28), V(0, head - 0.17, 0.54), 50, { hand: 0.7, shine: 1.8 }, 0.014)
  f.limb(V(0, head - 0.07, 0.6), V(0, head - 0.07, 0.78), 0.018, 0.1, 170, { hand: 0.7, shine: 1.9 })
  for (const side of SIDES) arm(side, V(side * 0.3, shoulder - 0.2, 0.24), V(side * 0.03, head - 0.13, side < 0 ? 0.36 : 0.4), 0.7)
}

const timpani: Play = (f, arm, shoulder) => {
  for (const side of SIDES) {
    const x = side * 0.3
    f.drum(x)
    const hand = V(x * 0.8, 1.02, 0.3)
    const head = V(x, 0.88, 0.56)
    f.rod(hand, head, 40, { hand: 1, shine: 2 })
    f.ball(head, V(0.03, 0.03, 0.03), 20, { hand: 1, shine: 2.2 })
    arm(side, V(x * 1.3, shoulder - 0.3, 0.08), hand, 0.8)
  }
}

const harp: Play = (f, arm, shoulder) => {
  const foot = V(0.1, 0.06, 0.42)
  const column = V(0.1, 1.5, 0.78)
  const back = V(0.1, 1.34, 0.14)
  f.rod(foot, column, 130, { shine: 1.6 }, 0.026)
  for (let i = 0; i < 130; i++) {
    const along = Math.random()
    const at = back.clone().lerp(column, along)
    at.y += Math.sin(along * TURN) * 0.07
    f.grain(at, V(0, 1, 0.2).normalize(), { shine: 1.6 })
  }
  f.limb(back, foot, 0.05, 0.1, 130, { shine: 1.1 })
  for (let string = 0; string < 15; string++) {
    const at = string / 14
    f.rod(back.clone().lerp(foot, 0.1 + at * 0.8), back.clone().lerp(column, 0.1 + at * 0.85), 12, { shine: 2 }, 0.002)
  }
  arm(-1, V(-0.28, shoulder - 0.24, 0.3), V(0.05, shoulder - 0.02, 0.48), 1)
  arm(1, V(0.36, shoulder - 0.24, 0.28), V(0.15, shoulder - 0.1, 0.5), 0.8)
}

const conductor: Play = (f, arm, shoulder) => {
  const hand = V(0.46, shoulder + 0.2, 0.46)
  arm(1, V(0.42, shoulder - 0.02, 0.22), hand, 1)
  f.rod(hand, V(0.56, shoulder + 0.5, 0.74), 90, { hand: 1, shine: 3 }, 0.007)
  arm(-1, V(-0.42, shoulder - 0.08, 0.2), V(-0.5, shoulder + 0.14, 0.44), 0.45)
  // The tails of the coat.
  f.limb(V(0, 0.9, -0.1), V(0, 0.62, -0.16), 0.13, 0.17, 90, { shine: 0.5 })
}

const PLAYS = [violin, cello, flute, trumpet, timpani, harp]
const TIMPANI = 4

function person(play: Play, standing: boolean): Figure {
  const f = new Figure()
  const hip = standing ? 0.92 : 0.56
  const shoulder = hip + 0.56
  const head = shoulder + 0.25
  f.ball(V(0, head, 0.04), V(0.105, 0.135, 0.12), 170)
  f.ball(V(0, head + 0.03, -0.01), V(0.118, 0.125, 0.125), 80, { shine: 0.45 })
  f.limb(V(0, head - 0.15, 0.02), V(0, shoulder - 0.02, 0), 0.05, 0.06, 24)
  f.limb(V(0, hip - 0.06, 0), V(0, shoulder - 0.1, 0), 0.15, 0.2, 300, { shine: 0.6 })
  f.ball(V(0, shoulder - 0.1, 0), V(0.225, 0.11, 0.115), 150, { shine: 0.6 })
  for (const x of [-0.11, 0.11]) {
    if (standing) f.limb(V(x, hip, 0), V(x * 1.2, 0.04, 0), 0.09, 0.05, 110, { shine: 0.5 })
    else {
      const knee = V(x * 1.6, 0.56, 0.44)
      f.limb(V(x, hip, 0), knee, 0.088, 0.07, 90, { shine: 0.5 })
      f.limb(knee, V(x * 1.6, 0.05, 0.4), 0.065, 0.045, 80, { shine: 0.5 })
    }
    f.ball(V(x * (standing ? 1.2 : 1.6), 0.03, standing ? 0.06 : 0.46), V(0.045, 0.035, 0.12), 24, { shine: 0.4 })
  }
  const arm: Arm = (side, elbow, hand, moves) => {
    f.limb(V(side * 0.215, shoulder - 0.06, 0), elbow, 0.056, 0.045, 85, { handEnd: moves * 0.45, shine: 0.65 })
    f.limb(elbow, hand, 0.043, 0.03, 85, { hand: moves * 0.45, handEnd: moves, shine: 0.7 })
    f.ball(hand, V(0.036, 0.04, 0.036), 34, { hand: moves })
  }
  play(f, arm, shoulder, head, standing)
  if (!standing) chair(f, hip)
  if (play !== conductor) desk(f, play === timpani ? 1.05 : 1.02)
  return f
}

const geometryOf = (points: Point[]) => {
  const geometry = new THREE.BufferGeometry()
  const pick = (from: number, size: number) => new THREE.BufferAttribute(new Float32Array(points.flatMap((point) => point.slice(from, from + size))), size)
  geometry.setAttribute("position", pick(0, 3))
  geometry.setAttribute("facing", pick(3, 3))
  geometry.setAttribute("look", pick(6, 2))
  return geometry
}

export function buildShape(shape: number): Shape {
  let figure: Figure
  if (shape === CONDUCTOR) figure = person(conductor, true)
  else if (shape === EMPTY_CHAIR) {
    figure = new Figure()
    chair(figure, 0.56)
    desk(figure, 1.02)
  } else {
    const instrument = shape % PLAYS.length
    figure = person(PLAYS[instrument]!, shape >= PLAYS.length || instrument === TIMPANI)
  }
  return { grains: geometryOf(figure.grains), body: geometryOf(figure.body) }
}
