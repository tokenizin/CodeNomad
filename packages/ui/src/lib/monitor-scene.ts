import * as THREE from "three"
import type { MonitorState } from "./monitor-overview"
import { PLATE_COLUMNS, PLATE_ROWS, type SceneBlock } from "./monitor-slots"

/**
 * The channels as plates with a block per session. A parallel view from one fixed angle, so equal blocks look equal and
 * places can be learned. Height and colour both say the state. It draws only when something changed, and has no text:
 * names are HTML on top, put where `onLayout` says.
 */
export interface SceneChannel {
  source: string
  offline: boolean
  blocks: SceneBlock[]
}

export interface ScenePick {
  source: string
  id?: string
}

interface SceneOptions {
  /** The front right corner of each plate, its lowest point, in pixels, once the view is still. */
  onLayout: (points: Map<string, { x: number; y: number }>) => void
  onHover: (pick: ScenePick | null, x: number, y: number) => void
  onPick: (pick: ScenePick) => void
  /** The browser took the graphics context away. */
  onLost: () => void
}

const HEIGHT: Record<MonitorState, number> = { needsYou: 1.3, stuck: 0.85, working: 0.5, quiet: 0.12 }
const COLOR: Record<MonitorState, string> = {
  needsYou: "--monitor-needs-you",
  stuck: "--monitor-stuck",
  working: "--monitor-working",
  quiet: "--monitor-quiet",
}
const ACROSS = 3
const GAP = { x: 2, z: 7 }
const BLOCK = 0.72
const SMALL_BLOCK = 0.42
const LABEL_PX = 56
const EDGE_PX = 24
const AZIMUTH = THREE.MathUtils.degToRad(12)
const ELEVATION = THREE.MathUtils.degToRad(52)
const EASE_MS = 90

type Eased = { now: number; to: number }
interface Plate {
  group: THREE.Group
  base: THREE.Mesh
  edge: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>
  blocks: Map<string, { mesh: THREE.Mesh; state: MonitorState; height: Eased }>
}

/** Throws when the browser has no WebGL. */
export function createMonitorScene(host: HTMLElement, options: SceneOptions) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  const canvas = renderer.domElement
  canvas.setAttribute("aria-hidden", "true")
  host.prepend(canvas)

  const still = window.matchMedia("(prefers-reduced-motion: reduce)")
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400)
  camera.position.set(Math.sin(AZIMUTH) * Math.cos(ELEVATION), Math.sin(ELEVATION), Math.cos(AZIMUTH) * Math.cos(ELEVATION))
  camera.lookAt(0, 0, 0)
  const toView = camera.quaternion.clone().invert()
  const view = { x: { now: 0, to: 0 }, y: { now: 0, to: 0 }, half: { now: 1, to: 1 } }

  // Colours are the panel's own. Faces are shaded by hand: the top is exactly the colour the flat view uses.
  const style = getComputedStyle(host)
  const colour = (name: string) => new THREE.Color(style.getPropertyValue(name).trim() || "#888888")
  const faces = (base: THREE.Color, light = 1) =>
    [0.62, 0.45, 1, 0.3, 0.78, 0.3].map((shade) => new THREE.MeshBasicMaterial({ color: base.clone().multiplyScalar(shade * light) }))
  const perState = <T,>(make: (state: MonitorState) => T): Record<MonitorState, T> => ({
    needsYou: make("needsYou"),
    stuck: make("stuck"),
    working: make("working"),
    quiet: make("quiet"),
  })
  // Quiet blocks step back.
  const plain = perState((state) => faces(colour(COLOR[state]), state === "quiet" ? 0.45 : 1))
  const lit = perState((state) => faces(colour(COLOR[state]).lerp(new THREE.Color("#ffffff"), 0.45), state === "quiet" ? 0.7 : 1))
  const plateFaces = faces(colour("--sw-surface"))
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const plateBox = new THREE.BoxGeometry(PLATE_COLUMNS + 0.6, 0.3, PLATE_ROWS + 0.6).translate(0, -0.15, 0)
  const plateEdges = new THREE.EdgesGeometry(plateBox)
  const edgeColour = { normal: colour("--sw-text-muted").multiplyScalar(0.5), offline: colour(COLOR.stuck) }

  const plates = new Map<string, Plate>()
  let focus: string | undefined
  let hovered: string | null = null
  let placed = false
  let frame = 0
  let last = 0

  const addPlate = (source: string): Plate => {
    const group = new THREE.Group()
    const base = new THREE.Mesh(plateBox, plateFaces)
    base.userData = { source }
    const edge = new THREE.LineSegments(plateEdges, new THREE.LineBasicMaterial())
    group.add(base, edge)
    scene.add(group)
    const plate = { group, base, edge, blocks: new Map() }
    plates.set(source, plate)
    return plate
  }

  const removePlate = (source: string, plate: Plate) => {
    scene.remove(plate.group)
    plate.edge.material.dispose()
    plates.delete(source)
  }

  /** Fits the plates in view, with room under them for their names. */
  const aim = () => {
    const width = host.clientWidth
    const height = host.clientHeight
    const shown = [...plates].filter(([source]) => !focus || source === focus)
    if (!width || !height || shown.length === 0) return
    const bounds = new THREE.Box2()
    const x = PLATE_COLUMNS / 2 + 0.3
    const z = PLATE_ROWS / 2 + 0.3
    for (const [, { group }] of shown) {
      for (const [dx, dy, dz] of [-x, x].flatMap((a) => [-0.3, HEIGHT.needsYou].flatMap((b) => [-z, z].map((c) => [a, b, c] as const)))) {
        const point = new THREE.Vector3(dx, dy, dz).add(group.position).applyQuaternion(toView)
        bounds.expandByPoint(new THREE.Vector2(point.x, point.y))
      }
    }
    const size = bounds.getSize(new THREE.Vector2())
    const centre = bounds.getCenter(new THREE.Vector2())
    const under = focus ? 0 : LABEL_PX
    const scale = Math.min((width - EDGE_PX * 2) / size.x, Math.max(1, height - EDGE_PX * 2 - under) / size.y)
    view.x.to = centre.x
    view.y.to = centre.y - under / 2 / scale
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

  const layout = () => {
    const points = new Map<string, { x: number; y: number }>()
    for (const [source, { group }] of plates) {
      const at = new THREE.Vector3(PLATE_COLUMNS / 2 + 0.3, -0.3, PLATE_ROWS / 2 + 0.3).add(group.position).project(camera)
      points.set(source, { x: ((at.x + 1) / 2) * host.clientWidth, y: ((1 - at.y) / 2) * host.clientHeight })
    }
    options.onLayout(points)
  }

  const tick = (time: number) => {
    const part = still.matches ? 1 : 1 - Math.exp(-Math.min(64, time - last) / EASE_MS)
    last = time
    let moving = false
    const ease = (value: Eased, near: number) => {
      value.now += (value.to - value.now) * part
      if (Math.abs(value.to - value.now) > near) moving = true
      else value.now = value.to
    }
    for (const value of Object.values(view)) ease(value, 0.005)
    for (const plate of plates.values()) {
      for (const block of plate.blocks.values()) {
        ease(block.height, 0.005)
        block.mesh.scale.y = Math.max(0.01, block.height.now)
      }
    }
    draw()
    frame = moving ? requestAnimationFrame(tick) : 0
    if (!moving) layout()
  }
  const wake = () => {
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  const paint = (id: string | null, on: boolean) => {
    for (const { blocks } of plates.values()) {
      const block = id ? blocks.get(id) : undefined
      if (block) block.mesh.material = (on ? lit : plain)[block.state]
    }
  }

  const ray = new THREE.Raycaster()
  const pickAt = (event: MouseEvent): ScenePick | null => {
    const rect = canvas.getBoundingClientRect()
    const at = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2)
    ray.setFromCamera(at, camera)
    const targets = [...plates.values()].flatMap((plate) => [plate.base, ...[...plate.blocks.values()].map((block) => block.mesh)])
    return (ray.intersectObjects(targets, false)[0]?.object.userData as ScenePick | undefined) ?? null
  }
  const hover = (pick: ScenePick | null, event?: PointerEvent) => {
    const id = pick?.id ?? null
    if (id !== hovered) {
      paint(hovered, false)
      paint(id, true)
      hovered = id
      wake()
    }
    canvas.style.cursor = pick && (pick.id || !focus) ? "pointer" : ""
    const rect = canvas.getBoundingClientRect()
    options.onHover(pick, (event?.clientX ?? 0) - rect.left, (event?.clientY ?? 0) - rect.top)
  }
  const onMove = (event: PointerEvent) => event.pointerType !== "touch" && hover(pickAt(event), event)
  const onLeave = () => hover(null)
  const onClick = (event: MouseEvent) => {
    const pick = pickAt(event)
    if (pick && (pick.id || !focus)) options.onPick({ ...pick })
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
    update(channels: SceneChannel[], focused: string | undefined) {
      const listed = new Set(channels.map((channel) => channel.source))
      for (const [source, plate] of [...plates]) if (!listed.has(source)) removePlate(source, plate)

      channels.forEach((channel, index) => {
        const fresh = !plates.has(channel.source)
        const plate = plates.get(channel.source) ?? addPlate(channel.source)
        plate.group.position.set((index % ACROSS) * (PLATE_COLUMNS + GAP.x), 0, Math.floor(index / ACROSS) * (PLATE_ROWS + GAP.z))
        plate.group.visible = !focused || !listed.has(focused) || channel.source === focused
        plate.edge.material.color.copy(channel.offline ? edgeColour.offline : edgeColour.normal)

        const ids = new Set(channel.blocks.map((block) => block.id))
        for (const [id, block] of [...plate.blocks]) {
          if (ids.has(id)) continue
          plate.group.remove(block.mesh)
          plate.blocks.delete(id)
        }
        for (const { id, slot, state, small } of channel.blocks) {
          let block = plate.blocks.get(id)
          if (!block) {
            const mesh = new THREE.Mesh(box)
            mesh.userData = { source: channel.source, id }
            block = { mesh, state, height: { now: fresh ? HEIGHT[state] : 0, to: 0 } }
            plate.blocks.set(id, block)
            plate.group.add(mesh)
          }
          block.state = state
          block.height.to = HEIGHT[state]
          block.mesh.material = (id === hovered ? lit : plain)[state]
          block.mesh.scale.x = block.mesh.scale.z = small ? SMALL_BLOCK : BLOCK
          block.mesh.position.set((slot % PLATE_COLUMNS) - (PLATE_COLUMNS - 1) / 2, 0, Math.floor(slot / PLATE_COLUMNS) - (PLATE_ROWS - 1) / 2)
        }
      })
      focus = focused && listed.has(focused) ? focused : undefined
      aim()
      wake()
    },
    dispose() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      canvas.removeEventListener("pointermove", onMove)
      canvas.removeEventListener("pointerleave", onLeave)
      canvas.removeEventListener("click", onClick)
      canvas.removeEventListener("webglcontextlost", onLost)
      for (const [source, plate] of [...plates]) removePlate(source, plate)
      for (const material of [...Object.values(plain), ...Object.values(lit), plateFaces].flat()) material.dispose()
      for (const geometry of [box, plateBox, plateEdges]) geometry.dispose()
      renderer.dispose()
      // Browsers keep only a few contexts; opening the view again must not use up another.
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
