import { smooth } from './Noise.ts'

/** Everything that varies over the fields is a short table of sine waves, read by both the sim and the shaders. */
export interface Wave { kx: number; kz: number; amp: number; phase: number }
const TAU = Math.PI * 2
const waves = (...rows: [length: number, degrees: number, amp: number][]): Wave[] => rows.map(([length, degrees, amp], i) => {
  const k = TAU / length, a = degrees * TAU / 360
  return { kx: Math.cos(a) * k, kz: Math.sin(a) * k, amp, phase: i * 1.7 }
})

/** The direction the wind usually blows, in radians from +x towards +z. */
export const PREVAILING = 0.6
export const HILLS = waves([720, 20, 9], [510, 95, 6], [370, 160, 4], [230, 50, 2], [140, 120, 0.9], [90, 10, 0.4])
/** Amplitudes add up to 1. The crests lie roughly across the prevailing wind, so gusts arrive as bands. */
export const GUSTS = waves([170, 34, 0.38], [104, 8, 0.27], [71, 62, 0.21], [43, 25, 0.14])
export const CLOUDS = waves([930, 15, 0.36], [610, 80, 0.29], [420, 140, 0.2], [270, 45, 0.15])
export const FLOWERS = waves([310, 70, 0.34], [190, 10, 0.28], [120, 125, 0.22], [67, 40, 0.16])

export const heightAt = (x: number, z: number) => sum(HILLS, x, z)
export function sum(list: Wave[], x: number, z: number) {
  let y = 0
  for (const w of list) y += w.amp * Math.sin(w.kx * x + w.kz * z + w.phase)
  return y
}
export function slopeAt(x: number, z: number): [number, number] {
  let sx = 0, sz = 0
  for (const w of HILLS) {
    const c = w.amp * Math.cos(w.kx * x + w.kz * z + w.phase)
    sx += c * w.kx; sz += c * w.kz
  }
  return [sx, sz]
}

/**
 * Each wave's phase at (x, z), wrapped to one turn. The shaders add positions relative to the camera to these, so they stay
 * exact however far you fly. GPU floats alone are only good to 8 mm at 100 km.
 */
export function phases(list: Wave[], x: number, z: number, out: Float32Array) {
  list.forEach((w, i) => { out[i] = (w.kx * x + w.kz * z + w.phase) % TAU })
  return out
}
/** The same sum in GLSL: `float name(vec2 p)`, where p is relative to the point given to `phases`. */
export const glsl = (name: string, list: Wave[]) => `
uniform float ${name}Phase[${list.length}];
float ${name}(vec2 p) {
  return ${list.map((w, i) => `${w.amp.toFixed(4)} * sin(${angle(w, i, name)})`).join('\n    + ')};
}
vec2 ${name}Slope(vec2 p) {
  return ${list.map((w, i) => `vec2(${(w.amp * w.kx).toFixed(8)}, ${(w.amp * w.kz).toFixed(8)}) * cos(${angle(w, i, name)})`).join('\n    + ')};
}`
const angle = (w: Wave, i: number, name: string) => `dot(p, vec2(${w.kx.toFixed(8)}, ${w.kz.toFixed(8)})) + ${name}Phase[${i}]`

export const WIND_MIN = 2
export const WIND_MAX = 6
/** How fast the gust bands travel, in m/s. Quicker than the wind itself, so you can watch them cross the fields. */
const GUST_SPEED = 9
/** The gust waves add up to -1..1. This sharpens them into bands; GUST_GLSL is the same line. */
export const GUST_EDGE = [0.3, 0.72] as const
export const GUST_GLSL = `float gust(vec2 p) { return smoothstep(${GUST_EDGE[0]}, ${GUST_EDGE[1]}, 0.5 + 0.5 * gusts(p)); }`

/** One wind for the bird, the grass, the clouds and the sound. */
export class Wind {
  time = 0
  /**
   * How far the wind has carried the gusts. They scroll by this running total. Turning the waves themselves as the wind veers
   * would make the pattern jump, because far from the origin a tiny turn is a big move.
   */
  x = 0
  z = 0
  step(dt: number) {
    this.time += dt
    this.x += Math.cos(this.angle) * GUST_SPEED * dt
    this.z += Math.sin(this.angle) * GUST_SPEED * dt
  }
  get angle() { return PREVAILING + 0.5 * Math.sin(this.time / 140) + 0.25 * Math.sin(this.time / 61) }
  /** 0 in a lull, 1 in a full gust. */
  gustAt(x: number, z: number) { return smooth(GUST_EDGE[0], GUST_EDGE[1], 0.5 + 0.5 * sum(GUSTS, x - this.x, z - this.z)) }
  strengthAt(x: number, z: number) { return WIND_MIN + (WIND_MAX - WIND_MIN) * this.gustAt(x, z) }
}
