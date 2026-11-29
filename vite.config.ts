import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Stamps a unique build id into dist/sw.js so each deploy gets its own service worker cache. */
function swBuildId(): Plugin {
  let outDir = 'dist'
  let isBuild = false
  return {
    name: 'utter-sw-build-id',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
      isBuild = config.command === 'build'
    },
    closeBundle() {
      if (!isBuild) return
      const file = resolve(outDir, 'sw.js')
      if (!existsSync(file)) return
      const id = Date.now().toString(36)
      // Precache the hashed build assets so the very first visit already works offline.
      const assetsDir = resolve(outDir, 'assets')
      // The natural-voice engine (kokoro, ONNX runtime) is large and optional: it is cached when first used, not up front.
      const optional = /^(kokoro-|ort-wasm)/
      const assets = existsSync(assetsDir) ? readdirSync(assetsDir).filter((f) => !optional.test(f)).map((f) => `/assets/${f}`) : []
      writeFileSync(
        file,
        readFileSync(file, 'utf8')
          .replaceAll('__BUILD_ID__', id)
          .replace("'__ASSETS__'", assets.map((a) => JSON.stringify(a)).join(', ')),
      )
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), swBuildId()],
})
