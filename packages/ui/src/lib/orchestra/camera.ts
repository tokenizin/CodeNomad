import * as THREE from "three"
import { onStaff } from "./hall"
import type { Seat } from "./score"

/** Three distances: the hall, a section, a player. Dragging looks around; letting a new place be the aim brings it back. */
export type Look = { at: "hall" } | { at: "section"; angle: number } | { at: "player"; seat: Seat } | { at: "note"; angle: number; line: number }
interface CameraOptions {
  wake: () => void
  onHover: (at: { x: number; y: number } | null) => void
  onClick: (at: { x: number; y: number }) => void
}
/** What is looked at, from which side and height, and from how far. */
interface View {
  x: number
  y: number
  z: number
  side: number
  rise: number
  far: number
}
const DRAG_PX = 6

export function createCamera(host: HTMLElement, canvas: HTMLCanvasElement, options: CameraOptions) {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120)
  const aspect = () => host.clientWidth / Math.max(1, host.clientHeight)
  const viewOf = (look: Look): View => {
    if (look.at === "hall") return { x: 0, y: aspect() < 0.9 ? 4.6 : 4.35, z: -5, side: 0, rise: 0.2, far: 20.5 * Math.max(1, 1.62 / Math.max(aspect(), 0.7)) }
    if (look.at === "section") {
      return { x: Math.sin(look.angle) * 6.2, y: 2.9, z: -Math.cos(look.angle) * 6.2, side: -look.angle * 0.8, rise: 0.2, far: 11 * Math.max(1, 1.2 / aspect()) }
    }
    if (look.at === "note") {
      const { x, y, z } = onStaff(look.angle, look.line)
      return { x, y: y - 0.6, z, side: -look.angle * 0.6, rise: 0.06, far: 9 }
    }
    const { angle, radius, floor } = look.seat
    return { x: Math.sin(angle) * radius, y: floor + 1.25, z: -Math.cos(angle) * radius, side: 0.35 - angle, rise: 0.24, far: 4.9 * Math.max(1, 1 / aspect()) }
  }
  let look: Look = { at: "hall" }
  let to = viewOf(look)
  const now = { ...to }
  const turn = { side: 0, rise: 0 }
  let drag: { x: number; y: number; side: number; rise: number; far: number } | null = null

  const at = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }
  const onDown = (event: PointerEvent) => {
    drag = { x: event.clientX, y: event.clientY, ...turn, far: 0 }
  }
  const onMove = (event: PointerEvent) => {
    if (!drag) {
      if (event.target === canvas && event.pointerType !== "touch") options.onHover(at(event))
      return
    }
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y]
    drag.far = Math.max(drag.far, Math.hypot(dx, dy))
    if (drag.far <= DRAG_PX) return
    turn.side = THREE.MathUtils.clamp(drag.side - dx * 0.004, -1, 1)
    if (event.pointerType === "mouse") turn.rise = THREE.MathUtils.clamp(drag.rise + dy * 0.003, -0.14, 0.7)
    options.wake()
  }
  const onUp = (event: PointerEvent) => {
    if (drag && drag.far <= DRAG_PX && event.target === canvas) options.onClick(at(event))
    drag = null
  }
  const onCancel = () => {
    drag = null
  }
  const onLeave = () => options.onHover(null)
  canvas.style.touchAction = "pan-y"
  canvas.addEventListener("pointerdown", onDown)
  canvas.addEventListener("pointerleave", onLeave)
  window.addEventListener("pointermove", onMove)
  window.addEventListener("pointerup", onUp)
  window.addEventListener("pointercancel", onCancel)
  const point = new THREE.Vector3()

  return {
    camera,
    look(next: Look) {
      if (JSON.stringify(next) === JSON.stringify(look)) return
      look = next
      to = viewOf(next)
      turn.side = turn.rise = 0
    },
    resize() {
      camera.aspect = aspect()
      camera.updateProjectionMatrix()
      // A new size is not a change of place: no travel.
      to = viewOf(look)
      Object.assign(now, to)
    },
    /** True while it travels. */
    step(part: number): boolean {
      const aim = { ...to, side: to.side + turn.side, rise: to.rise + turn.rise }
      let moving = false
      for (const key of Object.keys(aim) as Array<keyof View>) {
        now[key] += (aim[key] - now[key]) * part
        if (Math.abs(aim[key] - now[key]) > 0.002) moving = true
        else now[key] = aim[key]
      }
      const level = Math.cos(now.rise) * now.far
      camera.position.set(now.x + Math.sin(now.side) * level, Math.max(0.5, now.y + Math.sin(now.rise) * now.far), now.z + Math.cos(now.side) * level)
      camera.lookAt(now.x, now.y, now.z)
      camera.updateMatrixWorld()
      return moving
    },
    /** Where a point is over the canvas, in pixels. */
    screen(place: THREE.Vector3) {
      point.copy(place).project(camera)
      if (point.z >= 1) return { x: -999, y: -999 }
      return { x: ((point.x + 1) / 2) * host.clientWidth, y: ((1 - point.y) / 2) * host.clientHeight }
    },
    dispose() {
      canvas.removeEventListener("pointerdown", onDown)
      canvas.removeEventListener("pointerleave", onLeave)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
    },
  }
}
