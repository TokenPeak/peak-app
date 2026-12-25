import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watchKeyboard } from '../src/keyboard.ts'

// Synthetic visual viewport: whether a phone reports these numbers needs a check on a phone.
test('the visible area follows the keyboard, a pushed page and pinch zoom', (t) => {
  const style = new Map()
  const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 })
  globalThis.window = { innerHeight: 844, visualViewport: viewport }
  globalThis.document = {
    documentElement: {
      style: { setProperty: (name, value) => style.set(name, value), removeProperty: (name) => style.delete(name) },
    },
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  watchKeyboard()
  assert.equal(style.size, 0, 'nothing changes before the visible area does')

  const read = (next, event = 'resize') => {
    Object.assign(viewport, next)
    viewport.dispatchEvent(new Event(event))
    return [style.get('--visible'), style.get('--covered')]
  }
  assert.deepEqual(read({ height: 508 }), ['508px', '336px'], 'the keyboard covers the page')
  assert.deepEqual(read({ offsetTop: 336 }, 'scroll'), ['508px', '0px'], 'the browser pushed the page up')
  assert.deepEqual(read({ height: 844, offsetTop: 60 }), ['844px', '-60px'], 'the page stays pushed after the keyboard is gone')
  assert.deepEqual(read({ scale: 2, height: 422, offsetTop: 0 }), [undefined, undefined], 'pinch zoom is not a keyboard')
  // Telegram shrinks the whole page instead.
  globalThis.window.innerHeight = 508
  assert.deepEqual(read({ scale: 1, height: 508 }), ['508px', '0px'])

  globalThis.window.visualViewport = null
  assert.doesNotThrow(watchKeyboard)
})
