import * as THREE from "three"

/** Draws the scene with a soft glow around what is bright, and the tone of a dark hall. */
const SCREEN = `varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }`
const BLUR = `
uniform sampler2D from; uniform vec2 by; uniform float cut; varying vec2 u;
void main(){
  vec3 s = vec3(0.); float t = 0.;
  for (int i = -6; i <= 6; i++) { float w = exp(-float(i*i)/14.); s += max(texture2D(from, u + by*float(i)).rgb - cut, 0.)*w; t += w; }
  gl_FragColor = vec4(min(s/t, 4.), 1.);
}`
const MIX = `
uniform sampler2D sharp, near, wide; uniform float light; varying vec2 u;
void main(){
  vec3 c = (texture2D(sharp, u).rgb + texture2D(near, u).rgb*.55 + texture2D(wide, u).rgb*.6)*light;
  c = (c*(2.51*c + .03))/(c*(2.43*c + .59) + .14);
  c *= 1. - .6*smoothstep(.38, .8, length((u - .5)*vec2(1., .9)));
  c = pow(clamp(c, 0., 1.), vec3(1./2.2));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9, 78.2)))*43758.5) - .5)/200.;
  gl_FragColor = vec4(c, 1.);
}`

export function createGlow(renderer: THREE.WebGLRenderer) {
  // Without half floats the glow is a little banded, and everything else the same.
  const halves = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float")
  const target = (samples = 0) =>
    new THREE.WebGLRenderTarget(4, 4, { type: halves ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples })
  const main = target(4)
  const near = [target(), target()] as const
  const wide = [target(), target()] as const
  const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({ uniforms, vertexShader: SCREEN, fragmentShader, depthTest: false })
  const blur = material(BLUR, { from: { value: null }, by: { value: new THREE.Vector2() }, cut: { value: 0 } })
  const mix = material(MIX, { sharp: { value: main.texture }, near: { value: near[0].texture }, wide: { value: wide[0].texture }, light: { value: 1 } })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mix)
  quad.frustumCulled = false
  const flat = new THREE.Scene().add(quad)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  const pass = (by: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => {
    quad.material = by
    renderer.setRenderTarget(to)
    renderer.render(flat, camera)
  }
  const soften = (from: THREE.WebGLRenderTarget, [to, between]: readonly [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget], cut: number) => {
    const { uniforms } = blur
    uniforms.from!.value = from.texture
    uniforms.cut!.value = cut
    uniforms.by!.value.set(1.3 / to.width, 0)
    pass(blur, between)
    uniforms.from!.value = between.texture
    uniforms.cut!.value = 0
    uniforms.by!.value.set(0, 1.3 / to.height)
    pass(blur, to)
  }

  return {
    resize(width: number, height: number) {
      main.setSize(width, height)
      for (const one of near) one.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2))
      for (const one of wide) one.setSize(Math.max(1, width >> 4), Math.max(1, height >> 4))
    },
    /** `light`: 1 is full, less is a hall that has calmed down. */
    render(scene: THREE.Scene, view: THREE.Camera, light: number) {
      renderer.setRenderTarget(main)
      renderer.render(scene, view)
      soften(main, near, 0.12)
      soften(near[0], wide, 0)
      mix.uniforms.light!.value = light
      pass(mix, null)
    },
    dispose() {
      for (const one of [main, ...near, ...wide]) one.dispose()
      for (const one of [blur, mix]) one.dispose()
      quad.geometry.dispose()
    },
  }
}
