import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-features-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--skipLibCheck',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { AI_FEATURES, AI_USAGE_FEATURES } = require(path.join(outDir, 'src', 'lib', 'ai', 'types.js'))
  assert.deepEqual([...AI_USAGE_FEATURES], ['query', 'mutate'])
  assert.deepEqual([...AI_FEATURES], ['query', 'review', 'risk', 'breakdown', 'daily-plan', 'mutate', 'config_test'])
  console.log('PASS current usage features are query/mutate; legacy enum remains readable')
  console.log('ALL AI FEATURE TESTS PASSED')
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
