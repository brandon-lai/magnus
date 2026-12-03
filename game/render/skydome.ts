// The sky on the GPU: the Hillaire sky-view table from game/sky.ts as a texture, a dome
// that samples it with the sun disc on top, and the aerial perspective every lit material
// fades into with distance. Everything is per unit solar irradiance; exposure scales it.

import * as THREE from "three/webgpu"
import {
  Fn,
  abs,
  acos,
  asin,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalize,
  output,
  positionWorld,
  positionWorldDirection,
  sign,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl"
import { SKY_H, SKY_W, type Sky } from "../sky"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Vec3Node = any

export class SkyLight {
  readonly tex: THREE.DataTexture
  readonly sunDir = uniform(new THREE.Vector3(0, 1, 0))
  readonly sunColor = uniform(new THREE.Vector3(1, 1, 1))
  /** Ground extinction per metre, scaled by the course's haze. */
  readonly extinction = uniform(new THREE.Vector3(1e-5, 1e-5, 1e-5))
  readonly dome: THREE.Mesh
  sky: Sky | null = null

  constructor() {
    const data = new Uint16Array(SKY_W * SKY_H * 4)
    this.tex = new THREE.DataTexture(data, SKY_W, SKY_H, THREE.RGBAFormat, THREE.HalfFloatType)
    this.tex.magFilter = THREE.LinearFilter
    this.tex.minFilter = THREE.LinearFilter
    this.tex.wrapS = THREE.ClampToEdgeWrapping
    this.tex.wrapT = THREE.ClampToEdgeWrapping
    this.tex.generateMipmaps = false

    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false })
    const d = positionWorldDirection
    const sunCos = dot(d, this.sunDir)
    // The sun's disc is 0.53 degrees across; limb darkening after Neckel and Labs (u = 0.6).
    const cosR = float(Math.cos((0.265 * Math.PI) / 180))
    const r = clamp(float(1).sub(sunCos).div(float(1).sub(cosR)), 0, 1)
    const limb = float(1).sub(float(0.6).mul(float(1).sub(sqrt(float(1).sub(r)))))
    const disc = smoothstep(cosR.sub(0.000004), cosR.add(0.000004), sunCos).mul(limb)
    // Disc radiance = irradiance / solid angle (6.8e-5 sr); kept below half-float range.
    const sunL = this.sunColor.mul(disc).mul(14700).mul(smoothstep(-0.01, 0.01, d.y))
    m.colorNode = this.radiance(d).add(sunL)
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m)
    this.dome.frustumCulled = false
    this.dome.renderOrder = -10
    this.dome.name = "sky"
  }

  /** Sky radiance seen along a unit world direction (a TSL node). */
  radiance(d: Vec3Node) {
    const tex = this.tex
    const sunDir = this.sunDir
    const el = asin(clamp(d.y, -1, 1))
    const h = vec2(d.x, d.z)
    const s = vec2(sunDir.x, sunDir.z)
    const hl = max(length(h), 1e-5)
    const sl = max(length(s), 1e-5)
    const ca = clamp(dot(h, s).div(hl.mul(sl)), -1, 1)
    // When the sun is overhead, azimuth stops mattering; the table's first column serves.
    const u = mix(float(0.5 / SKY_W), acos(ca).div(Math.PI), smoothstep(0, 0.02, sl))
    const a = sqrt(abs(el).div(Math.PI / 2))
    const v = sign(el).mul(a).mul(0.5).add(0.5)
    const uu = clamp(u, 0.5 / SKY_W, 1 - 0.5 / SKY_W)
    const vv = clamp(v, 0.5 / SKY_H, 1 - 0.5 / SKY_H)
    return texture(tex, vec2(uu, vv)).rgb
  }

  update(sky: Sky, haze: number) {
    this.sky = sky
    const src = sky.view
    const dst = this.tex.image.data as Uint16Array
    for (let i = 0; i < src.length; i++) dst[i] = THREE.DataUtils.toHalfFloat(src[i])
    this.tex.needsUpdate = true
    this.sunDir.value.set(...sky.dir)
    this.sunColor.value.set(...sky.sun)
    this.extinction.value.set(sky.extinction[0] * haze, sky.extinction[1] * haze, sky.extinction[2] * haze)
  }

  /** Aerial perspective: distant ground fades toward the horizon sky in its own direction. */
  fogNode() {
    const ext = this.extinction
    return Fn(() => {
      const v = positionWorld.sub(cameraPosition)
      const dist = length(v)
      const dir = v.div(max(dist, 1e-3))
      const T = exp(vec3(ext).mul(dist).negate())
      // The in-scattered light of a long horizontal path tends to the horizon sky's colour.
      const hz = normalize(vec3(dir.x, max(dir.y, 0.012), dir.z))
      const L = this.radiance(hz)
      return vec4(output.rgb.mul(T).add(L.mul(vec3(1).sub(T))), output.a)
    })()
  }
}
