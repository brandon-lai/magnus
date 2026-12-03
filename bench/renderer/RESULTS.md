# Renderer bench, 3 December 2026

The PRD leaves the renderer open for Phase 0: three.js WebGPU, Babylon.js or custom. This
bench draws the same scene with three.js r187 (`WebGPURenderer`) and Babylon.js 9.38,
each on WebGPU and on WebGL2:

- a 600 m square of terrain at 512 × 512 vertices (522k triangles);
- 250,000 instanced grass blades (750k triangles);
- 400 trees casting shadows into a 2048 shadow map;
- a hemisphere light and a sun, standard lit materials, a golfer's-eye camera.

Standard materials only, so it measures the engines, not my shaders. Run it with
`node bench/renderer/run.mjs`.

**Machine:** MacBook Pro, Apple M3 Pro (14-core GPU), macOS 26.3, Chrome 158 headless
with the real GPU through ANGLE Metal. This GPU is several times faster than the PRD's
"2022 laptop with integrated graphics", so read these as a comparison between engines,
not as the budget check. The game's own frame-time measurements are in the README.

**Method:** "GPU-synced" renders one frame and waits until the GPU has finished it
(WebGPU `onSubmittedWorkDone`, WebGL2 a 1-pixel `readPixels`), 200 frames after 30 of
warm-up. "4 batched" submits four frames back to back before one wait, so CPU and GPU
overlap the way a real frame loop does. Headless `requestAnimationFrame` with vsync off
doesn't present, so it measured nothing and was dropped. Every run was screenshotted to
check that the engine drew the whole scene.


| Engine | Asked for | Ran on | Viewport | Frame, GPU-synced (median / p95 ms) | Frame, 4 batched (median / p95 ms) |
| --- | --- | --- | --- | --- | --- |
| three | webgpu | three webgpu | 1920x1080 | 2.2 / 2.4 | 1.7 / 1.8 |
| three | webgl2 | three webgl2 | 1920x1080 | 2.6 / 2.7 | 1.93 / 1.97 |
| babylon | webgpu | babylon webgpu | 1920x1080 | 2.4 / 2.7 | 2.05 / 2.2 |
| babylon | webgl2 | babylon webgl2 | 1920x1080 | 2.8 / 2.9 | 2.02 / 2.1 |
| three | webgpu | three webgpu | 390x844 | 1.9 / 2.1 | 1.47 / 1.55 |
| three | webgl2 | three webgl2 | 390x844 | 2.2 / 3.1 | 1.65 / 1.7 |
| babylon | webgpu | babylon webgpu | 390x844 | 2 / 2.2 | 1.58 / 1.63 |
| babylon | webgl2 | babylon webgl2 | 390x844 | 2.3 / 2.5 | 1.75 / 1.77 |

| Engine | Bench bundle, minified | gzipped |
| --- | --- | --- |
| three | 806 kB | 219 kB |
| babylon | 1939 kB | 456 kB |

The bundle is the bench page minified by esbuild: engine, scene, instancing, shadows and
standard materials.

**Decision: three.js `WebGPURenderer` with TSL node materials.**
- Frame time is a near tie. three.js is 0.35 ms faster on WebGPU at 1080p and level on
  WebGL2, so speed doesn't decide it.
- three.js is half the download (219 kB against 456 kB gzipped), and the first-tee budget
  is 40 MB with 15 s to first swing.
- TSL compiles one shader source to WGSL on WebGPU and to GLSL on the WebGL2 fallback.
  The grass, terrain, water and sky shaders are custom, so this is the deciding point. In
  Babylon each would be written twice, or built as a node graph.
- The fallback is automatic: `WebGPURenderer` drops to its WebGL2 backend when WebGPU is
  missing, with the same materials.
