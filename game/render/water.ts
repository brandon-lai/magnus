// Water that reflects the sky it sits under: Fresnel (Schlick, F0 = 0.02 for water, n = 1.33)
// between the sky table seen in the reflected ray and the water's own dim body colour, ripples
// from two drifting noise layers whose slope grows with the wind, and the sun's glint.

import * as THREE from "three/webgpu"
import { Fn, abs, cameraPosition, dot, float, max, mix, normalize, positionWorld, pow, reflect, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl"
import type { HoleSpec, P2, Shape } from "../types"
import { noiseTexture } from "./noise"
import type { SkyLight } from "./skydome"

function shapeBox(s: Shape): [number, number, number, number] {
  if (s.t === "blob") {
    const r = Math.max(s.rx, s.rz)
    return [s.c[0] - r, s.c[1] - r, s.c[0] + r, s.c[1] + r]
  }
  if (s.t === "cap") {
    return [Math.min(s.a[0], s.b[0]) - s.r, Math.min(s.a[1], s.b[1]) - s.r, Math.max(s.a[0], s.b[0]) + s.r, Math.max(s.a[1], s.b[1]) + s.r]
  }
  const xs = s.pts.map((p: P2) => p[0])
  const zs = s.pts.map((p: P2) => p[1])
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
}

export class Water {
  readonly group = new THREE.Group()
  readonly time = uniform(0)
  readonly wind = uniform(new THREE.Vector2(0, 0))
  /** Light falling on the water (sun on the level plus sky), per unit solar irradiance. */
  readonly light = uniform(new THREE.Vector3(1, 1, 1))

  constructor(spec: HoleSpec, sky: SkyLight, center: P2) {
    this.group.name = "water"
    for (const w of spec.water ?? []) {
      let geo: THREE.PlaneGeometry
      let cx: number
      let cz: number
      if (w.sea) {
        // The sea runs to the horizon.
        geo = new THREE.PlaneGeometry(16000, 16000, 1, 1)
        cx = center[0]
        cz = center[1]
      } else {
        const [x0, z0, x1, z1] = shapeBox(w.shape)
        geo = new THREE.PlaneGeometry(x1 - x0 + 8, z1 - z0 + 8, 1, 1)
        cx = (x0 + x1) / 2
        cz = (z0 + z1) / 2
      }
      geo.rotateX(-Math.PI / 2)
      const mesh = new THREE.Mesh(geo, this.material(sky, !!w.sea))
      mesh.position.set(cx, w.level, cz)
      mesh.receiveShadow = false
      mesh.name = w.sea ? "sea" : "pond"
      this.group.add(mesh)
    }
  }

  private material(sky: SkyLight, sea: boolean) {
    const m = new THREE.MeshBasicNodeMaterial()
    const noise = noiseTexture()
    const t = this.time
    const wind = this.wind
    const light = this.light
    m.colorNode = Fn(() => {
      const wp = positionWorld.xz
      const ws = wind.length()
      const drift = wind.mul(0.08)
      const s1 = sea ? 1 / 22 : 1 / 7
      const s2 = sea ? 1 / 6 : 1 / 2.2
      const a = texture(noise, wp.add(drift.mul(t)).mul(s1).add(vec2(t.mul(0.004), 0)))
      const b = texture(noise, wp.sub(drift.mul(t.mul(0.6))).mul(s2).add(vec2(0, t.mul(0.011))))
      const slope = float(0.03).add(ws.mul(sea ? 0.018 : 0.008))
      const gx = a.g.sub(0.5).add(b.r.sub(0.5).mul(0.6)).mul(slope.mul(2))
      const gz = a.b.sub(0.5).add(b.g.sub(0.5).mul(0.6)).mul(slope.mul(2))
      const n = normalize(vec3(gx.negate(), 1, gz.negate()))
      const v = normalize(positionWorld.sub(cameraPosition))
      const cosT = max(dot(n, v.negate()), 0.02)
      const F = float(0.02).add(float(0.98).mul(pow(float(1).sub(cosT), 5)))
      const r = reflect(v, n)
      const rr = normalize(vec3(r.x, max(abs(r.y), 0.015), r.z))
      const skyL = sky.radiance(rr)
      // Body: deep water sends back very little; a sea is a touch greener.
      const body = (sea ? vec3(0.006, 0.016, 0.017) : vec3(0.008, 0.012, 0.009)).mul(light)
      const shin = mix(float(1400), float(300), smoothstep(0, 1, ws.div(10)))
      const glint = sky.sunColor.mul(pow(max(dot(rr, sky.sunDir), 0), shin)).mul(shin.mul(0.06)).mul(F.mul(8))
      return mix(body, skyL, F).add(glint)
    })()
    return m
  }

  update(t: number, wx: number, wz: number, light: [number, number, number]) {
    this.time.value = t
    this.wind.value.set(wx, wz)
    this.light.value.set(...light)
  }
}
