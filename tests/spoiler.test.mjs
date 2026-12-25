import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { startSpoiler } from '../src/spoiler.ts'

// A stand-in for the browser: one canvas of 100 × 40 pixels at (10, 20), and frames that run only when a test asks for them.
let frames, clock, isReduced, drawn, properties, resize
const canvas = {
  clientWidth: 100, clientHeight: 40, offsetLeft: -4, offsetTop: 0,
  getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 40 }),
  getContext: () => ({ clearRect() { drawn = [] }, setTransform() {}, fillRect(x, y) { drawn.push({ x, y, alpha: this.globalAlpha, color: this.fillStyle }) } }),
}
const text = { style: { setProperty: (name, value) => { properties[name] = value } } }
const run = (ms) => {
  for (const end = clock + ms; clock < end;) {
    clock += 16
    const due = [...frames.values()]
    frames.clear()
    due.forEach((callback) => callback(clock))
  }
}
const visible = () => drawn.filter(({ alpha }) => alpha > 0.01)

beforeEach(() => {
  [frames, clock, isReduced, drawn, properties] = [new Map(), 1000, false, [], {}]
  let id = 0
  globalThis.window = {
    devicePixelRatio: 2,
    matchMedia: () => ({ matches: isReduced }),
    requestAnimationFrame: (callback) => { frames.set(++id, callback); return id },
    cancelAnimationFrame: (key) => frames.delete(key),
  }
  globalThis.getComputedStyle = () => ({ color: 'synthetic' })
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback }
    observe() { resize() }
    disconnect() { resize = null }
  }
})
afterEach(() => {
  delete globalThis.window
  delete globalThis.getComputedStyle
  delete globalThis.ResizeObserver
})

test('particles cover the value, clear from the tap and return', () => {
  const spoiler = startSpoiler(canvas, text, true)
  run(200)
  assert.equal(properties['--radius'], '0px')
  assert.ok(visible().length > 300)
  assert.ok(drawn.every(({ color }) => color === 'synthetic'))
  // A tap at the left end: the circle starts there, and halfway the right end is still covered.
  spoiler.toggle(false, { x: 0, y: 40 })
  run(160)
  assert.deepEqual([properties['--x'], properties['--y']], ['-4px', '20px'])
  assert.ok(parseFloat(properties['--radius']) > 24)
  assert.ok(!visible().some(({ x }) => x < 10) && visible().some(({ x }) => x > 90))
  run(500)
  // Nothing is left to draw, so the frames stop and a longer value is not cut off.
  assert.equal(properties['--radius'], '200vmax')
  assert.deepEqual([drawn.length, frames.size], [0, 0])
  spoiler.toggle(true, null)
  run(160)
  assert.deepEqual([properties['--x'], properties['--y']], ['46px', '20px'])
  assert.ok(visible().length > 0)
  run(500)
  assert.equal(properties['--radius'], '0px')
  assert.ok(visible().length > 300)
  spoiler.stop()
  assert.equal(frames.size, 0)
})

test('a tap during the change turns back on the same circle', () => {
  const spoiler = startSpoiler(canvas, text, true)
  run(100)
  spoiler.toggle(false, { x: 10, y: 20 })
  run(200)
  const radius = parseFloat(properties['--radius'])
  spoiler.toggle(true, { x: 110, y: 60 })
  run(32)
  assert.equal(properties['--x'], '-4px')
  assert.ok(parseFloat(properties['--radius']) < radius && parseFloat(properties['--radius']) > radius / 2)
  run(500)
  assert.equal(properties['--radius'], '0px')
})

test('reduced motion switches at once and never moves the particles', () => {
  isReduced = true
  const spoiler = startSpoiler(canvas, text, true)
  assert.ok(visible().length > 300)
  assert.equal(properties['--radius'], '0px')
  spoiler.toggle(false, null)
  assert.deepEqual([properties['--radius'], drawn.length], ['200vmax', 0])
  spoiler.toggle(true, null)
  assert.equal(properties['--radius'], '0px')
  assert.equal(frames.size, 0)
})
