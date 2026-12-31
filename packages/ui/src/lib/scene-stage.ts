import * as THREE from "three"

/**
 * What the 3D views share: a parallel view from one fixed angle, so equal things look equal and places can be learned.
 * It draws only when something changed, eases every change, and gives everything back when it is closed.
 */
export type Eased = { now: number; to: number }
export type Ease = (value: Eased, near: number) => void

interface StageOptions<Pick> {
  /** Degrees around and above. */
  azimuth: number
  elevation: number
  /** Room in pixels around what is shown. */
  padding: () => { top: number; right: number; bottom: number; left: number }
  /** Points that must be in view. */
  bounds: () => THREE.Vector3[]
  /** Moves things one step, before each drawing. */
  step: (ease: Ease) => void
  targets: () => THREE.Object3D[]
  onHover: (pick: Pick | null, event?: PointerEvent) => void
  onPick: (pick: Pick) => void
  /** The view stopped moving. */
  onStill: () => void
  /** The browser took the graphics context away. */
  onLost: () => void
}

const EASE_MS = 90

/** Throws when the browser has no WebGL. */
export function createStage<Pick>(host: HTMLElement, options: StageOptions<Pick>) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  const canvas = renderer.domElement
  canvas.setAttribute("aria-hidden", "true")
  host.prepend(canvas)

  const still = window.matchMedia("(prefers-reduced-motion: reduce)")
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400)
  const [around, above] = [options.azimuth, options.elevation].map(THREE.MathUtils.degToRad) as [number, number]
  camera.position.set(Math.sin(around) * Math.cos(above), Math.sin(above), Math.cos(around) * Math.cos(above))
  camera.lookAt(0, 0, 0)
  const toView = camera.quaternion.clone().invert()
  const view = { x: { now: 0, to: 0 }, y: { now: 0, to: 0 }, half: { now: 1, to: 1 } }
  let placed = false
  let frame = 0
  let last = 0

  const style = getComputedStyle(host)
  /** Colours are the panel's own. */
  const colour = (name: string) => new THREE.Color(style.getPropertyValue(name).trim() || "#888888")
  /** Faces are shaded by hand: the top is exactly the colour the flat view uses. */
  const faces = (base: THREE.Color, light = 1) =>
    [0.62, 0.45, 1, 0.3, 0.78, 0.3].map((shade) => new THREE.MeshBasicMaterial({ color: base.clone().multiplyScalar(shade * light) }))

  const aim = () => {
    const width = host.clientWidth
    const height = host.clientHeight
    const points = options.bounds()
    if (!width || !height || points.length === 0) return
    const bounds = new THREE.Box2()
    for (const point of points) {
      const at = point.clone().applyQuaternion(toView)
      bounds.expandByPoint(new THREE.Vector2(at.x, at.y))
    }
    const size = bounds.getSize(new THREE.Vector2())
    const centre = bounds.getCenter(new THREE.Vector2())
    const { top, right, bottom, left } = options.padding()
    const scale = Math.min(Math.max(1, width - left - right) / size.x, Math.max(1, height - top - bottom) / size.y)
    view.x.to = centre.x + (right - left) / 2 / scale
    view.y.to = centre.y + (top - bottom) / 2 / scale
    view.half.to = height / 2 / scale
    if (!placed) for (const value of Object.values(view)) value.now = value.to
    placed = true
  }

  const draw = () => {
    const half = view.half.now
    const aspect = host.clientWidth / Math.max(1, host.clientHeight)
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half })
    camera.position.set(view.x.now, view.y.now, 200).applyQuaternion(camera.quaternion)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    renderer.render(scene, camera)
  }

  const tick = (time: number) => {
    const part = still.matches ? 1 : 1 - Math.exp(-Math.min(64, time - last) / EASE_MS)
    last = time
    let moving = false
    const ease: Ease = (value, near) => {
      value.now += (value.to - value.now) * part
      if (Math.abs(value.to - value.now) > near) moving = true
      else value.now = value.to
    }
    for (const value of Object.values(view)) ease(value, 0.005)
    options.step(ease)
    draw()
    frame = moving ? requestAnimationFrame(tick) : 0
    if (!moving) options.onStill()
  }
  const wake = () => {
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  const ray = new THREE.Raycaster()
  const pickAt = (event: MouseEvent): Pick | null => {
    const rect = canvas.getBoundingClientRect()
    const at = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2)
    ray.setFromCamera(at, camera)
    return (ray.intersectObjects(options.targets(), false)[0]?.object.userData as Pick | undefined) ?? null
  }
  const onMove = (event: PointerEvent) => event.pointerType !== "touch" && options.onHover(pickAt(event), event)
  const onLeave = () => options.onHover(null)
  const onClick = (event: MouseEvent) => {
    const pick = pickAt(event)
    if (pick) options.onPick(pick)
  }
  const onLost = (event: Event) => {
    event.preventDefault()
    options.onLost()
  }
  canvas.addEventListener("pointermove", onMove)
  canvas.addEventListener("pointerleave", onLeave)
  canvas.addEventListener("click", onClick)
  canvas.addEventListener("webglcontextlost", onLost)

  const resize = new ResizeObserver(() => {
    if (!host.clientWidth || !host.clientHeight) return
    renderer.setSize(host.clientWidth, host.clientHeight)
    // A new size is not a change of place: no travel.
    placed = false
    aim()
    wake()
  })
  resize.observe(host)

  return {
    canvas,
    scene,
    colour,
    faces,
    /** Fits the view again. Call after what is in it changed. */
    aim,
    wake,
    /** Where a point is over the canvas, in pixels. */
    screen(point: THREE.Vector3) {
      const at = point.clone().project(camera)
      return { x: ((at.x + 1) / 2) * host.clientWidth, y: ((1 - at.y) / 2) * host.clientHeight }
    },
    dispose() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      canvas.removeEventListener("pointermove", onMove)
      canvas.removeEventListener("pointerleave", onLeave)
      canvas.removeEventListener("click", onClick)
      canvas.removeEventListener("webglcontextlost", onLost)
      renderer.dispose()
      // Browsers keep only a few contexts; opening the view again must not use up another.
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
