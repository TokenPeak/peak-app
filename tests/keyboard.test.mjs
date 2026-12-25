import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watchKeyboard } from '../src/keyboard.ts'

// Synthetic visual viewport and page: whether a phone reports these numbers needs a check on a phone.
test('the visible area follows the keyboard, a shrinking or pushed page and pinch zoom', (t) => {
  const style = new Map()
  const viewport = Object.assign(new EventTarget(), { height: 823, offsetTop: 0, scale: 1 })
  const area = { offsetHeight: 823 }
  let reportResize
  globalThis.window = { visualViewport: viewport }
  globalThis.document = {
    documentElement: {
      style: { setProperty: (name, value) => style.set(name, value), removeProperty: (name) => style.delete(name) },
    },
    createElement: () => area,
    body: { append() {} },
  }
  globalThis.ResizeObserver = class {
    constructor(callback) { reportResize = callback }
    observe(element) { assert.equal(element, area) }
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
    delete globalThis.ResizeObserver
  })
  watchKeyboard()

  const read = (next, event = 'resize') => {
    Object.assign(viewport, next)
    viewport.dispatchEvent(new Event(event))
    return [style.get('--visible'), style.get('--covered')]
  }
  assert.deepEqual(read({ height: 502 }), ['502px', '321px'], 'the keyboard covers the page')
  // Telegram for iOS then shrinks the page. The visible height stays, so the visual viewport reports nothing.
  area.offsetHeight = 502
  reportResize()
  assert.deepEqual([style.get('--visible'), style.get('--covered')], ['502px', '0px'], 'the sheet must not be lifted twice')
  // The keyboard closes: the page grows first, then the visible height.
  area.offsetHeight = 823
  reportResize()
  assert.deepEqual(read({ height: 823 }), ['823px', '0px'])

  assert.deepEqual(read({ height: 502, offsetTop: 321 }, 'scroll'), ['502px', '0px'], 'the browser pushed the page up')
  assert.deepEqual(read({ height: 823, offsetTop: 60 }), ['823px', '-60px'], 'the page stays pushed after the keyboard is gone')
  assert.deepEqual(read({ scale: 2, height: 411, offsetTop: 0 }), [undefined, undefined], 'pinch zoom is not a keyboard')

  globalThis.window.visualViewport = null
  assert.doesNotThrow(watchKeyboard)
})
