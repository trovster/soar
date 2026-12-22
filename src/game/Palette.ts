import { clamp, lerp, smooth } from '../sim/Noise.ts'
import { PREVAILING } from '../sim/World.ts'

/** Colours are mixed as they appear on screen (sRGB), like paint, so the shaders write them straight out. */
interface Look {
  /** Overhead, and where the land fades out. */
  sky: string; horizon: string
  tip: string; root: string
  /** Multiplies the land in sunlight and in shade. */
  light: string; shade: string
  /** Around the sun, and through backlit grass. */
  glow: string
  peak: string; snow: string
  cloud: string; under: string
  /** Sun height and compass angle in degrees. The angle is measured from the prevailing wind, so golden hour starts in view. */
  up: number; around: number
  /** Strength of direct sunlight, and of the stars. */
  sun: number; stars: number
}
export const TIMES = ['morning', 'midday', 'golden', 'dusk', 'dawn'] as const
export type Time = typeof TIMES[number]

/** Dawn is only a bridge: dusk's colours, while the hidden sun travels round to rise again. */
const LOOKS: Record<Time, Look> = {
  morning: {
    sky: '#8fc7e8', horizon: '#fde8d0', tip: '#c9dc8e', root: '#55875a', light: '#fff6e4', shade: '#8fa8bd', glow: '#fff0cf',
    peak: '#8aa4bd', snow: '#fff4ea', cloud: '#fffaf2', under: '#cfd9e6', up: 20, around: -125, sun: 0.85, stars: 0,
  },
  midday: {
    sky: '#4fa6dc', horizon: '#d9eef2', tip: '#b9da70', root: '#46844a', light: '#fffdf2', shade: '#86a5b0', glow: '#fffbe6',
    peak: '#7398b8', snow: '#ffffff', cloud: '#ffffff', under: '#c4dbe8', up: 58, around: -50, sun: 1, stars: 0,
  },
  golden: {
    sky: '#6fa3c9', horizon: '#ffd19a', tip: '#f8d873', root: '#7f9744', light: '#fff4d6', shade: '#b7a6b4', glow: '#ffe7a8',
    peak: '#8f8bab', snow: '#ffd9b8', cloud: '#fff0d6', under: '#d9a9a0', up: 9, around: 31, sun: 1, stars: 0,
  },
  dusk: {
    sky: '#2e3f73', horizon: '#e59a9a', tip: '#8a93a8', root: '#2f4559', light: '#e8d5e0', shade: '#8189ab', glow: '#ffb59a',
    peak: '#5a5c88', snow: '#a99ab8', cloud: '#c98fa5', under: '#59588a', up: -3, around: 46, sun: 0, stars: 1,
  },
  dawn: {
    sky: '#3b5288', horizon: '#eeb0a4', tip: '#93a19f', root: '#345059', light: '#f0dcdc', shade: '#8a96b5', glow: '#ffc7a6',
    peak: '#666c96', snow: '#c2b0c4', cloud: '#dba9b0', under: '#6b6f9c', up: -3, around: 235, sun: 0, stars: 0.6,
  },
}

/** A whole day, in seconds. */
export const DAY = 20 * 60
export const START: Time = 'golden'

export type RGB = [number, number, number]
const rgb = (hex: string): RGB => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB
const mixed = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const COLOURS = ['sky', 'horizon', 'tip', 'root', 'light', 'shade', 'glow', 'peak', 'snow', 'cloud', 'under'] as const
const NUMBERS = ['up', 'around', 'sun', 'stars'] as const
const PAINTS = Object.fromEntries(TIMES.map(t => [t, Object.fromEntries(COLOURS.map(c => [c, rgb(LOOKS[t][c])]))])) as
  Record<Time, Record<typeof COLOURS[number], RGB>>

export type Light = Record<typeof COLOURS[number], RGB> & { sunDirection: RGB; sun: number; stars: number }

/** The colours at a point in the day: 0 is morning, 1 midday, 2 golden hour and so on. Each time holds a while, then blends. */
export function lightAt(day: number): Light {
  const n = TIMES.length, i = ((Math.floor(day) % n) + n) % n, t = smooth(0.35, 1, day - Math.floor(day))
  const a = TIMES[i]!, b = TIMES[(i + 1) % n]!
  const paint = Object.fromEntries(COLOURS.map(c => [c, mixed(PAINTS[a][c], PAINTS[b][c], t)])) as Record<typeof COLOURS[number], RGB>
  // The last sun angle is already most of the way round, so step on to the next morning instead of rewinding the day.
  const next = { ...LOOKS[b], around: LOOKS[b].around + (i === n - 1 ? 360 : 0) }
  const [up, around, sun, stars] = NUMBERS.map(k => lerp(LOOKS[a][k], next[k], t)) as [number, number, number, number]
  const height = up * Math.PI / 180, turn = PREVAILING + around * Math.PI / 180
  return {
    ...paint, sun: clamp(sun, 0, 1), stars,
    sunDirection: [Math.cos(turn) * Math.cos(height), Math.sin(height), Math.sin(turn) * Math.cos(height)],
  }
}
