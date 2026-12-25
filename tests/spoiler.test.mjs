import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { startSpoiler } from '../src/spoiler.ts'

// A stand-in for the browser: a cloud of 80 × 20 pixels on a canvas with 16 more on each side, a text of 40 × 10 pixels in
// its middle, and frames that run only when a test asks for them.
const style = { color: 'synthetic', getPropertyValue: (name) => ({ '--cloud-width': '80px', '--cloud-height': '20px' })[name] }
let frames, clock, isReduced, drawn, fills, shown, resize, finished, samples
const canvas = {
  clientWidth: 112, clientHeight: 52,
  getBoundingClientRect: () => ({ left: 10, top: 20, width: 112, height: 52 }),
  getContext: () => ({
    clearRect() { drawn = [] }, setTransform() {},
    drawImage(image, x, y, size) { drawn.push({ x: x + size / 2, y: y + size / 2, alpha: this.globalAlpha }) },
  }),
}
const text = {
  offsetWidth: 40,
  style: { setProperty: (name, value) => { if (name === '--shown') shown = Number(value) } },
  getAnimations: () => [{ finish: () => { finished += 1 } }],
}
// The small picture of the text: opaque pixels where the text is.
const readPixels = (left, top, width, height) => {
  samples += 1
  const data = new Uint8ClampedArray(4 * width * height)
  for (let index = 0; index < width * height; index += 1) {
    const [x, y] = [(index % width + 0.5) * 1.5 - 56, (Math.floor(index / width) + 0.5) * 1.5 - 26]
    if (Math.abs(x) < 20 && Math.abs(y) < 5) data[4 * index + 3] = 255
  }
  return { data }
}
const run = (ms) => {
  for (const end = clock + ms; clock < end;) {
    clock += 16
    const due = [...frames.values()]
    frames.clear()
    due.forEach((callback) => callback(clock))
  }
}
const visible = () => drawn.filter(({ alpha }) => alpha > 0.02)
const isOutsideText = ({ x, y }) => Math.abs(x) > 21 || Math.abs(y) > 6

beforeEach(() => {
  [frames, clock, isReduced, drawn, fills, shown, finished, samples] = [new Map(), 1000, false, [], [], null, 0, 0]
  let id = 0
  globalThis.window = {
    devicePixelRatio: 2,
    matchMedia: () => ({ matches: isReduced }),
    requestAnimationFrame: (callback) => { frames.set(++id, callback); return id },
    cancelAnimationFrame: (key) => frames.delete(key),
  }
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ clearRect() {}, beginPath() {}, arc() {}, fill() { fills.push(this.fillStyle) }, scale() {}, getImageData: readPixels }),
    }),
    createRange: () => ({}),
    createTreeWalker: () => ({ nextNode: () => null }),
  }
  globalThis.NodeFilter = { SHOW_TEXT: 4 }
  globalThis.getComputedStyle = () => style
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback }
    observe() { resize() }
    disconnect() { resize = null }
  }
})
afterEach(() => {
  for (const name of ['window', 'document', 'NodeFilter', 'getComputedStyle', 'ResizeObserver']) delete globalThis[name]
})

test('a cloud with round ends hides the value, whatever its length', () => {
  const spoiler = startSpoiler(canvas, text, true)
  assert.equal(shown, 0, 'hidden from the first moment')
  for (let round = 0; round < 20; round += 1) {
    run(200)
    assert.ok(visible().length > 100)
    assert.ok(visible().some(({ x }) => x < -30) && visible().some(({ x }) => x > 30), 'as wide as the cloud, not as the text')
    assert.ok(visible().every(({ x, y }) => Math.abs(x) < 46 && Math.abs(y) < 16), 'nothing reaches the edge of the canvas')
    assert.ok(!visible().some(({ x, y }) => Math.abs(x) > 41 && Math.abs(y) > 11), 'no corners')
  }
  assert.deepEqual([fills, samples], [['synthetic'], 0])
  spoiler.stop()
  assert.equal(frames.size, 0)
})

test('the particles gather into the value and scatter again, the left end last and first', () => {
  const spoiler = startSpoiler(canvas, text, true)
  run(100)
  spoiler.toggle(false)
  assert.equal(finished, 1, 'digits that still bounce are taken where they come to rest')
  run(420)
  // The value is not visible yet, but its particles are back in place on the right.
  assert.equal(shown, 0)
  const isLoose = ({ y }) => Math.abs(y) > 5.5
  const loose = visible().filter(({ alpha }) => alpha > 0.5).filter(isLoose)
  assert.ok(loose.every(({ x }) => x < 5))
  run(200)
  // Nothing is left to draw, so the frames stop.
  assert.deepEqual([shown, drawn.length, frames.size], [1, 0, 0])

  spoiler.toggle(true)
  run(32)
  assert.ok(shown > 0 && shown < 1)
  assert.ok(visible().length > 100 && !visible().some(isOutsideText), 'it starts in the shape of the value')
  run(300)
  assert.equal(shown, 0)
  assert.ok(visible().some(isOutsideText))
  run(400)
  assert.ok(visible().some(({ x }) => x > 30))
  spoiler.stop()
})

test('a tap during the change turns back from where it is', () => {
  const spoiler = startSpoiler(canvas, text, false)
  assert.deepEqual([shown, drawn.length], [1, 0])
  spoiler.toggle(true)
  run(32)
  const before = shown
  spoiler.toggle(false)
  run(16)
  assert.ok(shown > before)
  run(100)
  assert.deepEqual([shown, frames.size, samples], [1, 0, 1])
})

test('reduced motion switches at once and never moves the particles', () => {
  isReduced = true
  const spoiler = startSpoiler(canvas, text, true)
  assert.ok(visible().length > 100)
  assert.equal(shown, 0)
  spoiler.toggle(false)
  assert.deepEqual([shown, drawn.length], [1, 0])
  spoiler.toggle(true)
  assert.equal(shown, 0)
  assert.ok(visible().length > 100)
  assert.deepEqual([frames.size, samples], [0, 0])
})
