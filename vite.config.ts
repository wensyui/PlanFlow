import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'planflow-sw-build-version',
      closeBundle() {
        try {
          const dist = resolve('dist')
          const index = readFileSync(resolve(dist, 'index.html'))
          const version = createHash('sha256').update(index).digest('hex').slice(0, 10)
          const swPath = resolve(dist, 'sw.js')
          const sw = readFileSync(swPath, 'utf8').replace(
            /const CACHE = '[^']+'/,
            `const CACHE = 'planflow-static-${version}'`,
          )
          writeFileSync(swPath, sw)
        } catch {
          // The static service worker is optional for non-Pages builds.
        }
      },
    },
  ],
})
