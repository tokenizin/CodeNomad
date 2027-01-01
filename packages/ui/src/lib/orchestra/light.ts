import * as THREE from "three"
import { buildShape, SHAPES, type Shape } from "./figures"

/**
 * Players, their streams of light, and the notes, drawn by the graphics card from one small table. Nothing is
 * simulated step by step: where a grain of light is follows from when the bow released it, so a stream carries the
 * real strokes along, looks the same after a pause, and costs the page almost nothing.
 */
export const COLUMNS = 64
/** Rows of the table, four numbers each: see `player` in `scene.ts`. */
export const ROWS = 8
/** The bows of the last 16 seconds, 8 looks a second, going round. */
export const BOW_CELLS = 128
export const BOW_RATE = 8
/** How long a grain is on its way, in seconds. */
export const FLIGHT_S = 9
const GRAINS = 2400

const table = (width: number, height: number) => {
  const data = new Float32Array(width * height * 4)
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType)
  texture.needsUpdate = true
  return { data, texture }
}

const COMMON = `
uniform sampler2D players, bows; uniform float T, px;
vec4 R(int row, float i){ return texelFetch(players, ivec2(int(i + .5), row), 0); }
vec3 rotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(c*p.x + s*p.z, p.y, c*p.z - s*p.x); }
vec2 cell(float c, float i){ return texelFetch(bows, ivec2(int(mod(c, ${BOW_CELLS}.) + .5), int(i + .5)), 0).rg; }
/* Where the bow was at time t, and how much it sounded. */
vec2 bow(float t, float i){ float x = t*${BOW_RATE}.; return mix(cell(floor(x), i), cell(floor(x) + 1., i), fract(x)); }
/* What the hand does, by instrument. */
vec3 stroke(float t, float s, vec4 m){
  int k = int(m.x + .5); s *= m.w;
  if (k == 0) return vec3(.26, -.12, -.10)*s;
  if (k == 1) return vec3(.34, .05, -.03)*s;
  if (k == 2) return vec3(.02, .07, .03)*s;
  if (k == 3) return vec3(.0, .09, .05)*s;
  if (k == 4) return vec3(0., .34*abs(s), -.04*s);
  if (k == 5) return vec3(.02, .22, .16)*s;
  float q = 1.5708*t; return vec3(.40*sin(q) + .12*sin(2.*q), .26*abs(sin(q)) + .13*cos(2.*q), .1*cos(q))*m.w;
}`
const ROUND = "float d = length(gl_PointCoord - .5)*2.; if (d > 1.) discard;"

const PLAYER = `
attribute vec3 facing; attribute vec2 look; attribute float who; uniform float mirror; varying vec3 col; varying float al;
void main(){
  float i = who, w = look.x, shine = look.y; vec4 seat = R(0, i), c = R(1, i), m = R(2, i), x = R(6, i); vec2 b = bow(T, i);
  vec3 p = position, k = facing;
  p += stroke(T, b.x, m)*w + vec3(.1, .62, .1)*w*x.y;
  float top = max(0., p.y - .55); p.z += top*(x.z*.34 + .05*b.x*m.w); p.y -= top*x.z*.16; p.x += top*.06*b.x*m.w;
  p = rotY(p, seat.w); k = rotY(k, seat.w); p *= x.w; p += seat.xyz;
  vec3 v = normalize(cameraPosition - p), lamp = normalize(vec3(0., 2.6, .6) - p), sky = normalize(vec3(-.4, 1., -.7));
  if (dot(k, k) < .01) k = v;
  float face = dot(k, v), gloss = pow(max(0., dot(reflect(-lamp, k), v)), 18.);
  float lit = .05 + .62*max(0., dot(k, lamp)) + .35*max(0., dot(k, sky)) + .8*pow(1. - clamp(abs(face), 0., 1.), 2.6) + .5*gloss;
  float level = c.a*(.75 + .35*b.y);
  col = mix(vec3(.85, .72, .6), c.rgb, .62)*lit*shine*(.16 + .95*level);
  if (w > .9 && shine > 1.9) col += c.rgb*.5*level;
  al = smoothstep(-.12, .12, face)*step(.001, x.w);
  if (mirror > .5) { al *= .22*exp(-p.y*.9); p.y = -p.y; }
  vec4 e = viewMatrix*vec4(p, 1.); gl_Position = projectionMatrix*e;
  col *= mix(.8, 1.7, smoothstep(5., 15., -e.z));
  gl_PointSize = al < .02 ? 0. : clamp(px*.011*x.w/-e.z, 1., 3.);
}`

const STREAM = `
attribute float who; varying vec4 col;
void main(){
  float i = who, a = fract(position.x + T/${FLIGHT_S}.), t = T - a*${FLIGHT_S}., strand = position.y, loose = position.z;
  vec4 seat = R(0, i), c = R(1, i), m = R(2, i), A = R(3, i), B = R(4, i), E = R(5, i), x = R(6, i), O = R(7, i); vec2 b = bow(t, i);
  float turb = A.w, broken = E.w, u = a*B.w, h = 1. - u;
  vec3 hand = rotY(stroke(t, b.x, m), seat.w);
  vec3 p = h*h*h*O.xyz + 3.*h*h*u*A.xyz + 3.*h*u*u*B.xyz + u*u*u*E.xyz;
  /* The stroke that released it travels with it, widens, and comes to rest on the note. */
  float env = (1. + 3.2*u)*pow(max(0., 1. - u), .55);
  p += hand*env*(1. + strand*.22) + vec3(strand*.035, strand*.05, 0.)*env;
  vec3 f = p*.55 + vec3(0., t*.05, 0.);
  vec3 curl = vec3(sin(f.y*2.1 + i) + sin(f.z*3.3 + T*.3), sin(f.z*1.9 + T*.25) + sin(f.x*2.7 + i), sin(f.x*2.3 + T*.2) + sin(f.y*3.1));
  p += curl*(.05 + .5*turb + loose*.16)*u*(1. - u)*2.;
  float fall = max(0., a - .36)*broken; p.y -= fall*fall*26.; p.x += fall*1.6*sin(position.x*91. + i); p.z += fall*1.6*cos(position.x*77.);
  float landed = step(p.y, .03); p.y = max(p.y, .03);
  /* A faint thread shows whose note it is; light comes only from real strokes. */
  float al = c.a*mix(b.y, 1., max(.13, broken*.55))*smoothstep(0., .03, a)*(1. - smoothstep(.9, 1., a))*(loose > .5 ? .5 : .85);
  al *= 1. - broken*smoothstep(.5, .95, a)*.8; al *= x.w*B.w;
  if (O.w > .5) al = .95*smoothstep(.06, .3, c.a)*step(.55, fract(position.x*26.))*(1. - loose);
  col = vec4(mix(c.rgb, vec3(1.), .28*(1. - u)), al);
  vec4 e = viewMatrix*vec4(p, 1.); gl_Position = projectionMatrix*e;
  gl_PointSize = al < .01 ? 0. : clamp(px*(loose > .5 ? .036 : .034)*(1. + .5*landed)/-e.z, 1.2, 12.);
}`

export function createLight(scene: THREE.Scene, most: { notes: number }) {
  const players = table(COLUMNS, ROWS)
  const bows = table(BOW_CELLS, COLUMNS)
  const uniforms = { players: { value: players.texture }, bows: { value: bows.texture }, T: { value: 0 }, px: { value: 1 } }

  const bodyMaterial = (kind: "grains" | "solid" | "mirror") =>
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, mirror: { value: kind === "mirror" ? 1 : 0 } },
      transparent: kind === "mirror",
      depthWrite: kind !== "mirror",
      side: THREE.DoubleSide,
      blending: kind === "mirror" ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: COMMON + PLAYER,
      fragmentShader: `varying vec3 col; varying float al; void main(){ ${
        kind === "grains" ? `${ROUND} if (al < .3) discard; gl_FragColor = vec4(col, 1.);` : `gl_FragColor = vec4(col*.5, ${kind === "mirror" ? "clamp(al, 0., 1.)*.8" : "1."});`
      } }`,
    })
  const materials = { grains: bodyMaterial("grains"), solid: bodyMaterial("solid"), mirror: bodyMaterial("mirror") }

  /** One geometry per shape, drawn once for each player that has it. Made when first needed. */
  const shapes: Array<{ who: THREE.InstancedBufferAttribute; drawn: THREE.InstancedBufferGeometry[]; objects: THREE.Object3D[] } | undefined> = Array(SHAPES)
  const shapeOf = (index: number) => {
    const known = shapes[index]
    if (known) return known
    const made: Shape = buildShape(index)
    const who = new THREE.InstancedBufferAttribute(new Float32Array(COLUMNS), 1)
    const shared = (from: THREE.BufferGeometry) => {
      const geometry = new THREE.InstancedBufferGeometry()
      for (const [name, attribute] of Object.entries(from.attributes)) geometry.setAttribute(name, attribute)
      geometry.setAttribute("who", who)
      return geometry
    }
    const [grains, body] = [shared(made.grains), shared(made.body)]
    const objects = [new THREE.Mesh(body, materials.solid), new THREE.Mesh(body, materials.mirror), new THREE.Points(grains, materials.grains)]
    objects.forEach((object, order) => {
      object.frustumCulled = false
      object.renderOrder = order
      scene.add(object)
    })
    return (shapes[index] = { who, drawn: [grains, body], objects })
  }

  // Shuffled, so that drawing only the first part of them thins every stream alike.
  const grains = new THREE.BufferGeometry()
  const place = new Float32Array(COLUMNS * GRAINS * 3)
  const who = new Float32Array(COLUMNS * GRAINS)
  const order = Array.from(who, (_, index) => index)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  order.forEach((at, index) => {
    const grain = index % GRAINS
    const strand = grain % 6
    place[at * 3] = (Math.floor(grain / 6) + Math.random() * 0.7) / (GRAINS / 6)
    place[at * 3 + 1] = strand === 5 ? Math.random() * 2 - 1 : strand / 2 - 1
    place[at * 3 + 2] = strand === 5 ? 1 : 0
    who[at] = Math.floor(index / GRAINS)
  })
  grains.setAttribute("position", new THREE.BufferAttribute(place, 3))
  grains.setAttribute("who", new THREE.BufferAttribute(who, 1))
  const streams = new THREE.Points(
    grains,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: COMMON + STREAM,
      fragmentShader: `varying vec4 col; void main(){ ${ROUND} gl_FragColor = vec4(col.rgb*col.a*(1. - d*d)*.95, 1.); }`,
    }),
  )
  streams.frustumCulled = false
  streams.renderOrder = 3
  scene.add(streams)

  const noteGeometry = new THREE.BufferGeometry()
  const notes = {
    place: new THREE.BufferAttribute(new Float32Array(most.notes * 3), 3),
    size: new THREE.BufferAttribute(new Float32Array(most.notes), 1),
    light: new THREE.BufferAttribute(new Float32Array(most.notes * 4), 4),
  }
  noteGeometry.setAttribute("position", notes.place)
  noteGeometry.setAttribute("size", notes.size)
  noteGeometry.setAttribute("light", notes.light)
  noteGeometry.setDrawRange(0, 0)
  const head = noteTexture()
  const noteHeads = new THREE.Points(
    noteGeometry,
    new THREE.ShaderMaterial({
      uniforms: { px: uniforms.px, head: { value: head } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 light; attribute float size; uniform float px; varying vec4 k; void main(){ k = light; vec4 e = viewMatrix*vec4(position, 1.); gl_Position = projectionMatrix*e; gl_PointSize = light.a < .01 ? 0. : px*size/-e.z; }`,
      fragmentShader: `uniform sampler2D head; varying vec4 k; void main(){ float a = texture2D(head, gl_PointCoord).a; gl_FragColor = vec4(k.rgb*a*k.a*1.25, 1.); }`,
    }),
  )
  noteHeads.frustumCulled = false
  noteHeads.renderOrder = 4
  scene.add(noteHeads)

  return {
    uniforms,
    players,
    bows,
    notes,
    noteCount: (count: number) => noteGeometry.setDrawRange(0, count),
    /** Which columns of the table have which shape. */
    cast(columnsOf: ReadonlyMap<number, number[]>) {
      for (let index = 0; index < SHAPES; index++) {
        const columns = columnsOf.get(index) ?? []
        if (columns.length === 0 && !shapes[index]) continue
        const shape = shapeOf(index)
        shape.who.array.set(columns)
        shape.who.needsUpdate = true
        for (const geometry of shape.drawn) geometry.instanceCount = columns.length
        for (const object of shape.objects) object.visible = columns.length > 0
      }
    },
    /** Draws only a part of the grains, for a slow graphics card. */
    thin: (share: number) => grains.setDrawRange(0, Math.floor(order.length * share)),
    /** What `disposeTree` does not find. */
    dispose() {
      for (const one of [players.texture, bows.texture, head]) one.dispose()
    },
  }
}

function noteTexture() {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 128
  const pen = canvas.getContext("2d")!
  pen.fillStyle = pen.shadowColor = "#fff"
  pen.shadowBlur = 9
  pen.translate(56, 82)
  pen.rotate(-0.42)
  pen.beginPath()
  pen.ellipse(0, 0, 25, 17, 0, 0, 7)
  pen.fill()
  pen.setTransform(1, 0, 0, 1, 0, 0)
  pen.fillRect(76, 16, 4.5, 60)
  const texture = new THREE.CanvasTexture(canvas)
  // Points are read from the top: the stem goes up.
  texture.flipY = false
  return texture
}
