import { existsSync, readFileSync, writeFileSync } from 'node:fs'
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
      writeFileSync(file, readFileSync(file, 'utf8').replaceAll('__BUILD_ID__', id))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), swBuildId()],
})
