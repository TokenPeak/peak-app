import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spring } from '../src/quoteFlight.ts'

function run(motion, target, rate) {
  const values = []
  for (let step = 0; step < rate; step++) {
    motion = spring(motion, target, 1 / rate)
    values.push(motion.value)
  }
  return values
}

test('the header price follows the scroll position with one small bounce and comes to rest on it', () => {
  for (const [from, target] of [[0, 1], [1, 0], [0, 0.4]]) {
    const values = run({ value: from, speed: 0 }, target, 60).map((value) => (value - from) / (target - from))
    const peak = Math.max(...values)
    assert.ok(peak > 1.03 && peak < 1.08, `peak ${peak}`)
    assert.ok(values.slice(20).every((value) => Math.abs(value - 1) < 0.01), 'at rest after a third of a second')
  }
})

test('the motion does not depend on the frame rate', () => {
  const [slow, fast] = [30, 120].map((rate) => run({ value: 0, speed: 0 }, 1, rate))
  for (let index = 0; index < slow.length; index++) assert.ok(Math.abs(slow[index] - fast[index * 4 + 3]) < 1e-9)
})
