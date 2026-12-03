import * as THREE from "three/webgpu"
import { BLADE_IDX, BLADE_POS, BLADES, blades, CAMERA, measure, SUN, terrain, TREES, trees } from "./scene"

async function main() {
  const forceWebGL = new URLSearchParams(location.search).get("b") === "webgl2"
  const canvas = document.querySelector("canvas")!
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL })
  await renderer.init()
  renderer.setPixelRatio(1)
  renderer.setSize(innerWidth, innerHeight)
  renderer.shadowMap.enabled = true
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0.55, 0.7, 0.9)
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, innerWidth / innerHeight, 0.1, 2000)
  camera.position.set(...CAMERA.pos)
  camera.lookAt(...CAMERA.target)

  const t = terrain()
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(t.pos, 3))
  g.setAttribute("color", new THREE.BufferAttribute(t.col, 4))
  g.setIndex(new THREE.BufferAttribute(t.idx, 1))
  g.computeVertexNormals()
  const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }))
  ground.receiveShadow = true
  scene.add(ground)

  const bg = new THREE.BufferGeometry()
  bg.setAttribute("position", new THREE.BufferAttribute(BLADE_POS, 3))
  bg.setIndex(new THREE.BufferAttribute(BLADE_IDX, 1))
  bg.computeVertexNormals()
  const grass = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0x3f7a2a, side: THREE.DoubleSide }), BLADES)
  grass.instanceMatrix.array.set(blades())
  grass.receiveShadow = true
  grass.frustumCulled = false
  scene.add(grass)

  const tg = new THREE.ConeGeometry(4, 14, 10).translate(0, 9, 0)
  const forest = new THREE.InstancedMesh(tg, new THREE.MeshStandardMaterial({ color: 0x1f4a22 }), TREES)
  forest.instanceMatrix.array.set(trees())
  forest.castShadow = true
  forest.receiveShadow = true
  scene.add(forest)

  scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x445522, 0.6))
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.5)
  sun.position.set(-SUN[0] * 300, -SUN[1] * 300, -SUN[2] * 300 - 100)
  sun.target.position.set(0, 0, -100)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 1, far: 800 })
  scene.add(sun, sun.target)

  const backend = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "webgpu" : "webgl2"
  const sync =
    backend === "webgpu"
      ? () => (renderer.backend as unknown as { device: GPUDevice }).device.queue.onSubmittedWorkDone()
      : async () => {
          const gl = (renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
        }
  ;(window as unknown as { __bench: () => Promise<unknown> }).__bench = () =>
    measure("three " + backend, () => renderer.render(scene, camera), sync)
  ;(window as unknown as { __ready: boolean }).__ready = true
}
main().catch((e) => ((window as unknown as { __error: string }).__error = String(e)))
