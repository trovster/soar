import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { modules } from './harness.mjs'

const { server, result: [World, Flight, Input] } = await modules(['sim/World', 'sim/Flight', 'game/Input'])
after(() => server.close())
const { HILLS, GUSTS, Wind, WIND_MIN, WIND_MAX, heightAt, slopeAt, phases, sum } = World
const STEP = Flight.STEP, DEG = Math.PI / 180
const FAR = 100_000
const NONE = { steer: 0, lift: 0, held: false }

/** Fly for some seconds. `control` gets the time and returns the steering; `each` sees every step. */
function fly({ seconds, control = () => NONE, each = () => {}, seed = 1, clearance }) {
  const wind = new Wind(), bird = new Flight.Flight(seed * 1000, seed * -777, seed, clearance)
  for (let i = 0; i < seconds / STEP; i++) {
    wind.step(STEP); bird.step(control(i * STEP), wind); each(bird, wind, i * STEP)
  }
  return bird
}

test('the slope matches the measured change in height', () => {
  for (const [x, z] of [[0, 0], [123, -456], [FAR, -FAR]]) {
    const e = 0.01, [sx, sz] = slopeAt(x, z)
    assert.ok(Math.abs((heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e) - sx) < 1e-4)
    assert.ok(Math.abs((heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e) - sz) < 1e-4)
  }
})

test('hills are rolling, not steep', () => {
  for (let i = 0; i < 20_000; i++) assert.ok(Math.hypot(...slopeAt(i * 37.7, i * -91.3)) < Math.tan(14 * DEG))
})

test('heights relative to the camera match the direct ones, even 100 km out', () => {
  for (const [cx, cz] of [[0, 0], [FAR, -FAR], [-3 * FAR, FAR]]) {
    const at = phases(HILLS, cx, cz, new Float32Array(HILLS.length))
    for (const [dx, dz] of [[0, 0], [40, -9], [-900, 700]]) {
      const relative = HILLS.reduce((y, w, i) => y + w.amp * Math.sin(w.kx * dx + w.kz * dz + at[i]), 0)
      assert.ok(Math.abs(relative - heightAt(cx + dx, cz + dz)) < 1e-4)
    }
  }
})

test('gust waves add up to one', () => assert.ok(Math.abs(GUSTS.reduce((a, w) => a + w.amp, 0) - 1) < 1e-9))

test('the wind stays in range and never jumps while it veers, even 100 km out', () => {
  // The steepest the gusts can be while scrolling at 9 m/s. The pattern jumping would be a change of up to 4.
  const most = GUSTS.reduce((a, w) => a + w.amp * Math.hypot(w.kx, w.kz), 0) * 0.5 * (1.5 / 0.42) * 4 * 9 * STEP
  for (const x of [0, FAR]) {
    const wind = new Wind()
    let last = wind.strengthAt(x, -x), low = Infinity, high = 0
    for (let i = 0; i < 1800 / STEP; i++) {
      wind.step(STEP)
      const s = wind.strengthAt(x, -x)
      assert.ok(s >= WIND_MIN && s <= WIND_MAX)
      assert.ok(Math.abs(s - last) <= most, `jumped by ${s - last}`)
      last = s; low = Math.min(low, s); high = Math.max(high, s)
    }
    assert.ok(high - low > 3, 'gusts and lulls both happen')
  }
  assert.equal(sum([], 1, 1), 0)
})

test('hands off, the wind flies the bird safely for 30 minutes', () => {
  for (let seed = 0; seed < 6; seed++) {
    let downwind = 0, steps = 0
    fly({ seconds: 1800, seed, each: (b, w, t) => {
      assert.ok(Number.isFinite(b.x + b.y + b.z + b.heading + b.speed))
      assert.ok(b.clearance > 8 && b.clearance < 30, `clearance ${b.clearance} at ${t}`)
      if (t > 30) { steps++; if (Math.cos(w.angle - b.heading) > Math.cos(45 * DEG)) downwind++ }
    } })
    assert.ok(downwind / steps > 0.95, `downwind only ${downwind / steps}`)
  }
})

test('a dive never goes below the floor, and skims the grass', () => {
  for (let seed = 0; seed < 8; seed++) {
    let near = 0, steps = 0
    fly({ seconds: 300, seed, clearance: 100, control: () => ({ steer: Math.sin(seed), lift: -1, held: true }), each: (b, _, t) => {
      assert.ok(b.clearance > Flight.FLOOR, 'the cushion works before the hard floor does')
      if (t < 20) return
      steps++; if (b.clearance < 3.2) near++
    } })
    assert.ok(near / steps > 0.9, `near the grass only ${near / steps}`)
  }
})

test('a climb levels off at the ceiling, even while turning', () => {
  for (const steer of [0, 1]) {
    const bird = fly({ seconds: 300, control: () => ({ steer, lift: 1, held: true }), each: b => assert.ok(b.clearance < 125) })
    assert.ok(bird.clearance > 90)
  }
})

test('a full circle takes about nine seconds', () => {
  let start, seconds
  fly({ seconds: 20, control: () => ({ steer: 1, lift: 0, held: true }), each: (b, _, t) => {
    start ??= b.heading
    if (!seconds && b.heading - start > Math.PI * 2) seconds = t
  } })
  assert.ok(seconds > 8 && seconds < 11, `took ${seconds}`)
})

test('diving gains speed and climbing spends it', () => {
  const speed = lift => fly({ seconds: 5, clearance: 100, control: () => ({ steer: 0, lift, held: true }) }).speed
  assert.ok(speed(-1) > 22)
  assert.ok(speed(1) < 11 && speed(1) >= Flight.SLOWEST)
})

test('taking over from the wind and letting go again are both smooth', () => {
  let last
  fly({ seconds: 60, control: t => t > 20 && t < 40 ? { steer: -1, lift: 1, held: true } : NONE, each: b => {
    if (last) {
      assert.ok(Math.abs(b.bank - last.bank) < 0.03 && Math.abs(b.pitch - last.pitch) < 0.02)
    }
    last = { bank: b.bank, pitch: b.pitch }
  } })
})

test('holding still flies level instead of handing over to the wind', () => {
  const bird = fly({ seconds: 30, control: () => ({ steer: 0, lift: 0, held: true }) })
  assert.ok(Math.abs(bird.heading - 1) < 0.01)
  assert.ok(Math.abs(bird.bank) < 0.01)
})

test('tilt follows the hands, whichever way up the screen is', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`), { attitude, tipped } = Input
  // Upright: beta tips the top edge up, gamma tips the right edge down.
  near(attitude(45, 0).pitch, 45); near(attitude(45, 0).roll, 0); near(attitude(0, 20).roll, 20)
  // On its side either way, the same movements are read from the other axes.
  for (const [angle, side] of [[90, -1], [270, 1]]) {
    near(attitude(0, side * 45, angle).pitch, 45); near(attitude(0, side * 45, angle).roll, 0)
    near(attitude(side * -20, 0, angle).roll, 20)
  }
  // Gamma jumps from -90 to 90 as a phone on its side passes upright. The pitch must not.
  near(attitude(0, -89, 90).pitch, 89); near(attitude(180, 89, 90).pitch, 91)
  // Held about level is nothing at all, so the wind can take over. Past full it stops, and it goes the short way round.
  assert.equal(Math.abs(tipped(3)), 0); assert.equal(tipped(60), 1); assert.equal(tipped(-60), -1)
  assert.ok(tipped(15) > 0.4 && tipped(15) < 0.6); assert.ok(tipped(350) < 0)
})
