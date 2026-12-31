import * as THREE from "three"
import type { MonitorState } from "./monitor-overview"
import { createStage, type Eased } from "./scene-stage"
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

/** The corners of what one plate takes up, blocks included. */
const CORNERS = [-1, 1].flatMap((x) =>
  [-0.3, HEIGHT.needsYou].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3(x * (PLATE_COLUMNS / 2 + 0.3), y, z * (PLATE_ROWS / 2 + 0.3)))),
)

interface Plate {
  group: THREE.Group
  base: THREE.Mesh
  edge: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>
  blocks: Map<string, { mesh: THREE.Mesh; state: MonitorState; height: Eased }>
}

/** Throws when the browser has no WebGL. */
export function createMonitorScene(host: HTMLElement, options: SceneOptions) {
  const plates = new Map<string, Plate>()
  let focus: string | undefined
  let hovered: string | null = null

  const stage = createStage<ScenePick>(host, {
    azimuth: 12,
    elevation: 52,
    // Room under the plates for their names.
    padding: () => ({ top: EDGE_PX, right: EDGE_PX, left: EDGE_PX, bottom: EDGE_PX + (focus ? 0 : LABEL_PX) }),
    bounds: () =>
      [...plates].filter(([source]) => !focus || source === focus).flatMap(([, { group }]) => CORNERS.map((corner) => corner.clone().add(group.position))),
    step(ease) {
      for (const plate of plates.values()) {
        for (const block of plate.blocks.values()) {
          ease(block.height, 0.005)
          block.mesh.scale.y = Math.max(0.01, block.height.now)
        }
      }
    },
    targets: () => [...plates.values()].flatMap((plate) => [plate.base, ...[...plate.blocks.values()].map((block) => block.mesh)]),
    onHover(pick, event) {
      const id = pick?.id ?? null
      if (id !== hovered) {
        paint(hovered, false)
        paint(id, true)
        hovered = id
        stage.wake()
      }
      stage.canvas.style.cursor = pick && (pick.id || !focus) ? "pointer" : ""
      const rect = stage.canvas.getBoundingClientRect()
      options.onHover(pick, (event?.clientX ?? 0) - rect.left, (event?.clientY ?? 0) - rect.top)
    },
    onPick: (pick) => (pick.id || !focus) && options.onPick({ ...pick }),
    onStill: () =>
      options.onLayout(
        new Map([...plates].map(([source, { group }]) => [source, stage.screen(new THREE.Vector3(PLATE_COLUMNS / 2 + 0.3, -0.3, PLATE_ROWS / 2 + 0.3).add(group.position))])),
      ),
    onLost: () => options.onLost(),
  })
  const { scene, colour, faces } = stage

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

  const paint = (id: string | null, on: boolean) => {
    for (const { blocks } of plates.values()) {
      const block = id ? blocks.get(id) : undefined
      if (block) block.mesh.material = (on ? lit : plain)[block.state]
    }
  }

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
      stage.aim()
      stage.wake()
    },
    dispose() {
      for (const [source, plate] of [...plates]) removePlate(source, plate)
      for (const material of [...Object.values(plain), ...Object.values(lit), plateFaces].flat()) material.dispose()
      for (const geometry of [box, plateBox, plateEdges]) geometry.dispose()
      stage.dispose()
    },
  }
}
