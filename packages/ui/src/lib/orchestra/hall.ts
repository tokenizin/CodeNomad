import * as THREE from "three"
import { HALL, STAFF_RADIUS } from "./score"

/** The room: floor, risers, the five lines of the staff, and the balconies behind it. */
const STAFF = { y: 5.3, gap: 0.82, width: 0.86 }

/** A place on the staff. Line 0 is an idea, line 4 is done. */
export const onStaff = (angle: number, line: number) =>
  new THREE.Vector3(Math.sin(angle) * STAFF_RADIUS, STAFF.y + line * STAFF.gap + Math.cos(angle) * 0.9, -Math.cos(angle) * STAFF_RADIUS * 0.86)
export const onFloor = (angle: number, radius: number, y: number) => new THREE.Vector3(Math.sin(angle) * radius, y, -Math.cos(angle) * radius)
/** Where the name of a line stands. */
export const STAFF_START = -HALL.half * 0.87

const WOOD = (alpha: string) => `
varying vec3 w; varying vec3 up;
float h(float x){ return fract(sin(x*91.7)*437.5); }
void main(){
  float a = atan(w.x, -w.z)*26., r = length(w.xz), plank = floor(a), e = fract(a);
  float g = .8 + .4*h(plank) + .1*sin(r*40. + h(plank)*9.);
  g *= smoothstep(0., .05, e)*smoothstep(1., .95, e)*.35 + .65;
  float pool = 1./(1. + .05*r*r) + .35*exp(-pow(abs(r - 6.5), 2.)*.06);
  vec3 c = vec3(.17, .075, .04)*g*pool*(abs(up.y) > .5 ? 1. : .45);
  c += vec3(.5, .3, .15)*.05*exp(-r*.25);
  gl_FragColor = vec4(c*smoothstep(20., 9., r), ${alpha});
}`

/** Adds the room to the scene. Everything in it is thrown away with `disposeTree`. */
export function addHall(scene: THREE.Scene, pixels: { value: number }) {
  const wood = (alpha: string) =>
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      transparent: alpha !== "1.",
      vertexShader: `varying vec3 w; varying vec3 up; void main(){ vec4 p = modelMatrix*vec4(position, 1.); w = p.xyz; up = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*p; }`,
      fragmentShader: WOOD(alpha),
    })
  const risers = wood("1.")
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number, order = 0) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.y = y
    mesh.renderOrder = order
    scene.add(mesh)
  }
  // The floor lets the mirrored players through a little, as polished wood does.
  add(new THREE.CircleGeometry(20, 90).rotateX(-Math.PI / 2), wood(".86"), 0, 1.5)
  const arc = HALL.half * 2 + 0.4
  for (let row = 1; row < HALL.rows.length; row++) {
    const near = HALL.rows[row]! - 0.95
    const far = row < HALL.rows.length - 1 ? HALL.rows[row + 1]! - 0.95 : HALL.rows[row]! + 1.3
    const [below, here] = [HALL.floors[row - 1]!, HALL.floors[row]!]
    add(new THREE.RingGeometry(near, far, 90, 1, Math.PI / 2 - arc / 2, arc).rotateX(-Math.PI / 2), risers, here)
    add(new THREE.CylinderGeometry(near, near, here - below, 90, 1, true, Math.PI - arc / 2, arc), risers, (here + below) / 2)
  }

  /** x, y, z, red, green, blue, strength. */
  const dots = (list: number[][], size: number) => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(list.flatMap((dot) => dot.slice(0, 3)), 3))
    geometry.setAttribute("light", new THREE.Float32BufferAttribute(list.flatMap((dot) => dot.slice(3)), 4))
    const points = new THREE.Points(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: { px: pixels, size: { value: size } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `attribute vec4 light; uniform float px, size; varying vec4 k; void main(){ k = light; vec4 e = viewMatrix*vec4(position, 1.); gl_Position = projectionMatrix*e; gl_PointSize = clamp(px*size/-e.z, 1., 60.); }`,
        fragmentShader: `varying vec4 k; void main(){ float d = length(gl_PointCoord - .5)*2.; if (d > 1.) discard; gl_FragColor = vec4(k.rgb*k.a*pow(1. - d, 1.6), 1.); }`,
      }),
    )
    points.frustumCulled = false
    scene.add(points)
  }
  const range = (count: number) => Array.from({ length: count }, (_, index) => index)
  dots(
    range(5).flatMap((line) =>
      range(900).map((i) => {
        const half = HALL.half * STAFF.width
        const angle = half * ((2 * (i + Math.random())) / 900 - 1)
        const { x, y, z } = onStaff(angle, line)
        return [x, y, z, 0.85, 0.68, 0.44, (line === 4 ? 0.95 : 0.6) * (1 - (Math.abs(angle) / half) ** 6)]
      }),
    ),
    0.06,
  )
  dots(
    range(4).flatMap((floor) =>
      range(64).flatMap((i) => {
        const angle = -1.75 + (3.5 * i) / 63
        const radius = 24 + floor * 1.5
        const at = (turn: number, y: number) => [Math.sin(turn) * radius, y + floor * 3.5, -Math.cos(turn) * radius * 0.9]
        return [[...at(angle, 3.4), 1, 0.6, 0.3, 0.2 - floor * 0.03], ...range(9).map((j) => [...at(angle + j * 0.0061, 3), 0.4, 0.1, 0.07, 0.045])]
      }),
    ),
    0.46,
  )
}

/** A cone of light for each player that needs the person. */
export function createSpotlights(scene: THREE.Scene, count: number, colour: THREE.Color) {
  const material = new THREE.ShaderMaterial({
    uniforms: { tint: { value: colour } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `varying float y; varying vec3 n, v; void main(){ y = uv.y; vec4 e = modelViewMatrix*vec4(position, 1.); n = normalize(normalMatrix*normal); v = normalize(-e.xyz); gl_Position = projectionMatrix*e; }`,
    fragmentShader: `uniform vec3 tint; varying float y; varying vec3 n, v; void main(){ float f = pow(abs(dot(n, v)), 2.2); gl_FragColor = vec4(tint*f*(.03 + .30*y*y)*.34, 1.); }`,
  })
  const geometry = new THREE.CylinderGeometry(0.1, 0.95, 11, 40, 1, true).translate(0, 5.5, 0)
  const beams = Array.from({ length: count }, () => {
    const beam = new THREE.Mesh(geometry, material)
    beam.visible = false
    beam.renderOrder = 2.5
    scene.add(beam)
    return beam
  })
  return (places: THREE.Vector3[]) =>
    beams.forEach((beam, index) => {
      beam.visible = index < places.length
      if (places[index]) beam.position.copy(places[index])
    })
}

/** Frees everything a scene holds. */
export function disposeTree(scene: THREE.Scene) {
  scene.traverse((object) => {
    const { geometry, material } = object as THREE.Mesh
    geometry?.dispose()
    for (const one of [material ?? []].flat()) one.dispose()
  })
}
