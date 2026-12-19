import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { protectTonConnect } from '../vite.config.ts'

for (const name of ['sdk', 'ui']) {
  test(`TON Connect ${name} ESM keeps wallet diagnostics and caches out of the browser`, async () => {
    const file = new URL(import.meta.resolve('@tonconnect/' + name))
    const source = await readFile(file, 'utf8')
    for (const id of [file.pathname, file.pathname + '?v=offline']) {
      const guarded = protectTonConnect(source, id)
      assert.ok(guarded && !/\bconsole\./.test(guarded))
      if (name === 'sdk') {
        assert.ok(!guarded.includes('setItem(LAUNCH_PARAMS_STORAGE_KEY'))
        assert.ok(guarded.includes('return initParams;'))
      } else {
        assert.ok(!guarded.includes('return localStorage;'))
        assert.ok(guarded.includes('return InMemoryStorage.getInstance();'))
      }
    }
    assert.throws(() => protectTonConnect('changed storage implementation', file.pathname))
  })
}

test('TON Connect guards leave application diagnostics and theme storage alone', () => {
  assert.equal(protectTonConnect('console.warn("offline")', '/src/theme.ts'), undefined)
})
