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
  getBoundingClientRect: () => ({ width: 40 }),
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

beforeEach((t) => {
  [frames, clock, isReduced, drawn, fills, shown, finished, samples] = [new Map(), 1000, false, [], [], null, 0, 0]
  // The same particles in every run.
  let seed = 1
  t.mock.method(Math, 'random', () => (seed = (seed * 16807) % 2147483647) / 2147483647)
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
  run(500)
  // The value is not visible yet, but most of its particles are back in place on the right.
  assert.equal(shown, 0)
  const loose = visible().filter(isOutsideText)
  const [left, right] = [loose.filter(({ x }) => x < 0).length, loose.filter(({ x }) => x > 0).length]
  assert.ok(left > 10 && left > 2 * right, `${left} left, ${right} right`)
  run(300)
  // Nothing is left to draw, so the frames stop.
  assert.deepEqual([shown, drawn.length, frames.size], [1, 0, 0])

  spoiler.toggle(true)
  run(32)
  assert.ok(shown > 0 && shown < 1)
  assert.ok(visible().length > 100 && !visible().some(isOutsideText), 'it starts in the shape of the value')
  run(300)
  assert.equal(shown, 0)
  assert.ok(visible().some(isOutsideText))
  run(500)
  assert.ok(visible().some(({ x }) => x > 30))
  spoiler.stop()
})

test('the particles flow: they start and stop gently and never jump', () => {
  const spoiler = startSpoiler(canvas, text, false)
  // How far the particles are from the middle on average, frame by frame.
  const getSpread = () => {
    const total = drawn.reduce((sum, { alpha }) => sum + alpha, 0)
    return drawn.reduce((sum, { x, alpha }) => sum + alpha * Math.abs(x), 0) / total
  }
  for (const isHidden of [true, false]) {
    spoiler.toggle(isHidden)
    run(32)
    const spreads = []
    while (frames.size && spreads.length < 50) {
      if (drawn.length) spreads.push(getSpread())
      run(16)
    }
    const moves = spreads.slice(1).map((spread, index) => Math.abs(spread - spreads[index]))
    const fastest = Math.max(...moves)
    assert.ok(Math.abs(spreads.at(-1) - spreads[0]) > 7, 'from the value to the cloud or back')
    assert.ok(fastest < 1.5, `${fastest}`)
    for (const move of [...moves.slice(0, 2), ...moves.slice(-2)]) assert.ok(move < fastest / 2, `${move} of ${fastest}`)
  }
  spoiler.stop()
})

test('a tap before the first particles or without a readable text still works', () => {
  globalThis.ResizeObserver.prototype.observe = () => {}
  const spoiler = startSpoiler(canvas, text, true)
  spoiler.toggle(false)
  resize()
  run(200)
  assert.ok(visible().length > 0)
  run(900)
  assert.deepEqual([shown, frames.size], [1, 0])
})

test('in the header, where the card is small, the particles still gather into the digits', (t) => {
  const getDigits = (textScale, canvasScale) => {
    const digits = []
    t.mock.method(text, 'getBoundingClientRect', () => ({ width: 40 * textScale }))
    t.mock.method(canvas, 'getBoundingClientRect', () => ({ left: 10, top: 20, width: 112 * canvasScale, height: 52 * canvasScale }))
    t.mock.method(globalThis, 'getComputedStyle', () => ({ ...style, fontWeight: 800, fontSize: '38px', fontFamily: 'synthetic', visibility: 'visible' }))
    const { createElement } = globalThis.document
    t.mock.method(globalThis.document, 'createElement', () => ({
      getContext: () => ({
        ...createElement().getContext(), measureText: () => ({ fontBoundingBoxAscent: 0 }),
        fillText(data, x, y) { digits.push([data, Math.round(x), Math.round(y), Math.round(parseFloat(this.font.split(' ')[1]))]) },
      }),
    }))
    const nodes = [{ data: '7', parentElement: { closest: () => null } }]
    t.mock.method(globalThis.document, 'createTreeWalker', () => ({ nextNode() { return (this.currentNode = nodes.pop()) } }))
    t.mock.method(globalThis.document, 'createRange', () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ left: 10 + 40 * canvasScale, top: 20 + 10 * canvasScale }) }))
    startSpoiler(canvas, text, true).toggle(false)
    return digits
  }
  assert.deepEqual(getDigits(1, 1), [['7', 40, 10, 38]])
  assert.deepEqual(getDigits(0.45, 0.45), [['7', 40, 10, 38]])
  // The cloud over the change is smaller than its text, so the digits are larger on its canvas.
  assert.deepEqual(getDigits(0.8, 0.4), [['7', 40, 10, 76]])
})

test('a tap during the change turns back from where it is', () => {
  const spoiler = startSpoiler(canvas, text, false)
  assert.deepEqual([shown, drawn.length], [1, 0])
  spoiler.toggle(true)
  run(64)
  const before = shown
  assert.ok(before > 0 && before < 1)
  spoiler.toggle(false)
  run(48)
  assert.ok(shown > before)
  run(200)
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
