import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-page-cache-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'ai', 'aiPageCache.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--skipLibCheck',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const cache = require(path.join(outDir, 'src', 'lib', 'ai', 'aiPageCache.js'))

  const configA = { id: 'cfg-a', name: 'A', enabled: true, hasKey: true, keyLast4: '1234' }
  const configB = { id: 'cfg-b', name: 'B', enabled: false, hasKey: false, keyLast4: null }
  cache.setCachedAiConfigs('user-a', [configA])
  cache.setCachedAiConfigs('user-b', [configB])
  assert.deepEqual(cache.getCachedAiConfigs('user-a'), [configA])
  assert.deepEqual(cache.getCachedAiConfigs('user-b'), [configB])
  assert.equal(cache.getCachedAiConfigs('user-c'), null)

  const epoch1 = cache.beginAiConfigsLoad('user-a')
  assert.equal(cache.setCachedAiConfigsIfCurrent('user-a', [configA], epoch1), true)
  const epoch2 = cache.beginAiConfigsLoad('user-a')
  assert.equal(cache.setCachedAiConfigsIfCurrent('user-a', [configB], epoch1), false)
  assert.deepEqual(cache.getCachedAiConfigs('user-a'), [configA])
  assert.equal(cache.setCachedAiConfigsIfCurrent('user-a', [configB], epoch2), true)
  assert.deepEqual(cache.getCachedAiConfigs('user-a'), [configB])
  cache.setCachedAiConfigs('user-a', [configA])

  cache.setCachedChatStatus('user-a', true)
  cache.setCachedChatStatus('user-b', false)
  assert.equal(cache.getCachedChatStatus('user-a'), true)
  assert.equal(cache.getCachedChatStatus('user-b'), false)

  cache.setCachedAiModels('user-a', 'cfg-a', [{ id: 'model-a', label: 'Model A' }])
  cache.setCachedAiModels('user-a', 'cfg-b', [{ id: 'model-b', label: 'Model B' }])
  assert.deepEqual(cache.getCachedAiModels('user-a', 'cfg-a'), [{ id: 'model-a', label: 'Model A' }])
  assert.equal(cache.getCachedAiModels('user-b', 'cfg-a'), null)

  const messages = Array.from({ length: 60 }, (_, index) => ({ id: `m-${index}` }))
  cache.setCachedConversation('user-a', messages)
  const cachedMessages = cache.getCachedConversation('user-a')
  assert.equal(cache.AI_CACHED_MESSAGE_LIMIT, 50)
  assert.equal(cachedMessages.length, 50)
  assert.equal(cachedMessages[0].id, 'm-10')
  assert.equal(cachedMessages[49].id, 'm-59')
  assert.equal(messages.length, 60, 'server history array must not be truncated')

  const epochBeforeClear = cache.getAiCacheEpoch('user-a')
  const epochOtherUser = cache.getAiCacheEpoch('user-b')
  assert.equal(cache.isAiCacheEpochCurrent(epochBeforeClear), true)
  cache.planningSessions.set('user-a',{})
  cache.planningSessions.set('user-b',{})
  cache.clearAiPageCache('user-a')
  assert.equal(cache.planningSessions.has('user-a'),false)
  assert.equal(cache.planningSessions.has('user-b'),true)
  assert.equal(cache.isAiCacheEpochCurrent(epochBeforeClear), false)
  assert.equal(cache.isAiCacheEpochCurrent(epochOtherUser), true)
  if (cache.isAiCacheEpochCurrent(epochBeforeClear)) {
    cache.setCachedAiConfigs('user-a', [configA])
  }
  assert.equal(cache.getCachedAiConfigs('user-a'), null, 'stale request must not repopulate cache')
  assert.equal(cache.getCachedAiConfigs('user-a'), null)
  assert.equal(cache.getCachedAiModels('user-a', 'cfg-a'), null)
  assert.equal(cache.getCachedConversation('user-a'), null)
  assert.equal(cache.getCachedChatStatus('user-a'), null)
  assert.deepEqual(cache.getCachedAiConfigs('user-b'), [configB], 'other user cache must survive')

  const epochBeforeGlobalClear = cache.getAiCacheEpoch('user-b')
  cache.clearAiPageCache()
  assert.equal(cache.planningSessions.size,0)
  assert.equal(cache.isAiCacheEpochCurrent(epochBeforeGlobalClear), false)
  assert.equal(cache.getCachedAiConfigs('user-b'), null)
  assert.equal(cache.getCachedConversation('user-b'), null)

  console.log('PASS AI page cache is per-user, rejects stale epoch writes and caps conversations at 50')
  console.log('ALL AI PAGE CACHE TESTS PASSED')
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
