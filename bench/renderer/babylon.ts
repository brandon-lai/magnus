import { Engine } from "@babylonjs/core/Engines/engine"
import { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine"
import { Scene } from "@babylonjs/core/scene"
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera"
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight"
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight"
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator"
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent"
import { Mesh } from "@babylonjs/core/Meshes/mesh"
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData"
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder"
import "@babylonjs/core/Meshes/thinInstanceMesh"
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial"
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color"
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector"
import { BLADE_IDX, BLADE_POS, blades, CAMERA, measure, SUN, terrain, trees } from "./scene"

async function main() {
  const webgpu = new URLSearchParams(location.search).get("b") !== "webgl2"
  const canvas = document.querySelector("canvas")!
  canvas.width = innerWidth
  canvas.height = innerHeight
  let engine: Engine | WebGPUEngine
  if (webgpu && (await WebGPUEngine.IsSupportedAsync)) {
    const e = new WebGPUEngine(canvas, { antialias: false })
    await e.initAsync()
    engine = e
  } else engine = new Engine(canvas, false)
  engine.setHardwareScalingLevel(1)
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  scene.clearColor = new Color4(0.55, 0.7, 0.9, 1)
  const camera = new FreeCamera("c", new Vector3(...CAMERA.pos), scene)
  camera.fov = (CAMERA.fov * Math.PI) / 180
  camera.fovMode = FreeCamera.FOVMODE_VERTICAL_FIXED
  camera.minZ = 0.1
  camera.maxZ = 2000
  camera.setTarget(new Vector3(...CAMERA.target))

  const t = terrain()
  const vd = new VertexData()
  vd.positions = t.pos
  vd.colors = t.col
  vd.indices = t.idx
  const normals: number[] = []
  VertexData.ComputeNormals(t.pos, t.idx, normals, { useRightHandedSystem: true })
  vd.normals = normals
  const ground = new Mesh("ground", scene)
  vd.applyToMesh(ground)
  const gm = new StandardMaterial("g", scene)
  gm.specularColor = new Color3(0.05, 0.05, 0.05)
  gm.backFaceCulling = false
  ground.material = gm
  ground.receiveShadows = true

  const bd = new VertexData()
  bd.positions = BLADE_POS
  bd.indices = BLADE_IDX
  const bn: number[] = []
  VertexData.ComputeNormals(BLADE_POS, BLADE_IDX, bn, { useRightHandedSystem: true })
  bd.normals = bn
  const grass = new Mesh("grass", scene)
  bd.applyToMesh(grass)
  const grm = new StandardMaterial("gr", scene)
  grm.diffuseColor = Color3.FromHexString("#3f7a2a")
  grm.specularColor = Color3.Black()
  grm.backFaceCulling = false
  grass.material = grm
  grass.receiveShadows = true
  grass.thinInstanceSetBuffer("matrix", blades(), 16, true)
  grass.alwaysSelectAsActiveMesh = true

  const tree = CreateCylinder("tree", { diameterTop: 0, diameterBottom: 8, height: 14, tessellation: 10 }, scene)
  tree.bakeTransformIntoVertices(Matrix.Translation(0, 9, 0))
  const tm = new StandardMaterial("t", scene)
  tm.diffuseColor = Color3.FromHexString("#1f4a22")
  tm.specularColor = Color3.Black()
  tm.backFaceCulling = false
  tree.material = tm
  tree.thinInstanceSetBuffer("matrix", trees(), 16, true)
  tree.thinInstanceRefreshBoundingInfo()
  tree.alwaysSelectAsActiveMesh = true
  tree.receiveShadows = true

  const hemi = new HemisphericLight("h", new Vector3(0, 1, 0), scene)
  hemi.intensity = 0.6
  hemi.diffuse = Color3.FromHexString("#bfd8ff")
  hemi.groundColor = Color3.FromHexString("#445522")
  const sun = new DirectionalLight("sun", new Vector3(...SUN), scene)
  sun.position = new Vector3(-SUN[0] * 300, -SUN[1] * 300, -SUN[2] * 300 - 100)
  sun.intensity = 2.5
  sun.shadowMinZ = 1
  sun.shadowMaxZ = 800
  const sg = new ShadowGenerator(2048, sun)
  sg.addShadowCaster(tree)

  const backend = engine instanceof WebGPUEngine ? "webgpu" : "webgl2"
  const sync =
    engine instanceof WebGPUEngine
      ? () => (engine as unknown as { _device: GPUDevice })._device.queue.onSubmittedWorkDone()
      : async () => {
          const gl = (engine as unknown as { _gl: WebGL2RenderingContext })._gl
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
        }
  ;(window as unknown as { __bench: () => Promise<unknown> }).__bench = () => measure("babylon " + backend, () => { engine.beginFrame(); scene.render(); engine.endFrame() }, sync)
  ;(window as unknown as { __ready: boolean }).__ready = true
}
main().catch((e) => ((window as unknown as { __error: string }).__error = String(e)))
