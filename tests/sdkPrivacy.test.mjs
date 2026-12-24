import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { getWalletReturn } from '../src/telegram.ts'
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

test('the wallet returns to the app through a fixed address without launch data', (t) => {
  t.after(() => { delete globalThis.window })
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
  globalThis.window = { location: new URL('https://app.example.invalid/#tgWebAppData=synthetic') }
  assert.equal(getWalletReturn(iphone + ' CriOS/140.0 Mobile/15E148 Safari/604.1'), 'googlechrome://')
  assert.equal(getWalletReturn(iphone + ' FxiOS/140.0 Mobile/15E148 Safari/605.1.15'), 'firefox://')
  assert.equal(getWalletReturn(iphone + ' Version/18.0 Mobile/15E148 Safari/604.1'), 'none')
  globalThis.window.Telegram = { WebApp: { platform: 'ios', initData: 'synthetic', isVersionAtLeast: () => true } }
  assert.equal(getWalletReturn(iphone), 'tg://resolve')
})
