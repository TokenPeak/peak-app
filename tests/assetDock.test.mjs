import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitValue, makeArrival } from '../src/assetDock.ts'

// The header of a 390px screen: the address from 14 to 225, only its logo to 59, the buttons from 236; 6px between them.
const header = { center: 195, chipRight: 231, logoRight: 65, end: 230 }
const getEdges = ({ shift, scale }, { center }, width) => [center + shift - width * scale / 2, center + shift + width * scale / 2]

test('the total rests in the middle of the header, and the address makes room for it', () => {
  assert.deepEqual(fitValue({ ...header, width: 62 }), { isTight: true, scale: 1, shift: 0 })
  // A longer one moves left just as far as the buttons need.
  const longer = fitValue({ ...header, width: 100 })
  assert.deepEqual([longer.isTight, longer.scale, ...getEdges(longer, header, 100)], [true, 1, 130, 230])
})

test('a total that fits nowhere shrinks between the logo and the buttons', () => {
  const longest = fitValue({ ...header, width: 330 })
  assert.deepEqual(getEdges(longest, header, 330).map(Math.round), [65, 230])
  assert.equal(longest.scale, 0.5)
})

test('the address stays where the screen has room for both', () => {
  const wide = { center: 300, chipRight: 231, logoRight: 65, end: 440 }
  assert.deepEqual(fitValue({ ...wide, width: 100 }), { isTight: false, scale: 1, shift: 0 })
  assert.equal(fitValue({ ...wide, width: 150 }).isTight, true)
})

test('the card taps once when it is small and once when it has its size back', () => {
  const run = (...steps) => {
    const hasArrived = makeArrival()
    return steps.map((progress) => hasArrived(progress))
  }
  assert.deepEqual(run(0, 0.4, 1, 1, 0.6, 0), [false, false, true, false, false, true])
  // Trembling at an end and turning back halfway are no arrivals.
  assert.deepEqual(run(0, 0.01, 0, 0.5, 0, 0.9, 1, 0.98, 1), [false, false, false, false, false, false, true, false, false])
  // Neither is a jump, as when the page opens or changes; the next real change taps again.
  assert.deepEqual(run(0, 1, 0, 1, 0.5, 0), [false, false, false, false, false, true])
})
