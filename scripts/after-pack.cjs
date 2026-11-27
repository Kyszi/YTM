// electron-builder afterPack hook: drop files of the Electron runtime this app never uses.
//
//  - dxcompiler.dll (24.6 MB, ~7 MB in the installer) is the DirectX shader compiler used only by WebGPU. YouTube Music
//    does not use WebGPU, and removing it was verified to leave GPU compositing, rasterization, hardware video decode and
//    playback working. If a page ever did ask for WebGPU the request would simply fail; nothing else depends on it.
//
// Everything else (ffmpeg, ICU data, SwiftShader/Vulkan fallbacks, licenses) stays: those are needed for correctness on
// machines with unusual GPUs, or by licence. Add files here only after checking GPU status and playback on a packaged copy.
const { existsSync, rmSync } = require('node:fs')
const { join } = require('node:path')

const OPTIONAL = ['dxcompiler.dll']

exports.default = async function afterPack(context) {
  for (const name of OPTIONAL) {
    const file = join(context.appOutDir, name)
    if (existsSync(file)) {
      rmSync(file)
      console.log(`  - removed unused runtime file ${name}`)
    }
  }
}
