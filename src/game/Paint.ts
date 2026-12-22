import { Vector2, Vector3 } from 'three'
import { CLOUDS, FLOWERS, GUSTS, GUST_GLSL, HILLS, glsl, phases } from '../sim/World.ts'
import type { Wave, Wind } from '../sim/World.ts'
import type { Light } from './Palette.ts'

/** Fine noise repeats after this many metres, so it can be anchored to the camera without losing precision. */
const REPEAT = 256
const paint = () => ({ value: new Vector3() })
const wave = (list: Wave[]) => ({ value: new Float32Array(list.length) })

/** Every material shares these uniform objects, so the land, the grass, the sky and the bird always agree. */
export const shared = {
  hillsPhase: wave(HILLS), gustsPhase: wave(GUSTS), cloudsPhase: wave(CLOUDS), flowersPhase: wave(FLOWERS),
  uAnchor: { value: new Vector2() },
  uTime: { value: 0 },
  uWind: { value: new Vector2(1, 0) },
  uSky: paint(), uHorizon: paint(), uTip: paint(), uRoot: paint(), uLight: paint(), uShade: paint(), uGlow: paint(),
  uPeak: paint(), uSnow: paint(), uCloud: paint(), uUnder: paint(),
  uSunDirection: paint(),
  uSun: { value: 1 },
  uStars: { value: 0 },
  /** The bird, relative to the camera's ground position: x, height above the ground, z. And the start of its wake. */
  uBird: { value: new Vector3() },
  uWake: { value: new Vector2() },
}
const wrap = (v: number, by: number) => ((v % by) + by) % by

/** Call once a frame with the camera's position. The scene is drawn around it, so nothing far away loses precision. */
export function place(x: number, z: number, wind: Wind) {
  const s = shared
  phases(HILLS, x, z, s.hillsPhase.value)
  phases(FLOWERS, x, z, s.flowersPhase.value)
  phases(GUSTS, x - wind.x, z - wind.z, s.gustsPhase.value)
  phases(CLOUDS, x - wind.x * 1.3, z - wind.z * 1.3, s.cloudsPhase.value)
  s.uAnchor.value.set(wrap(x, REPEAT), wrap(z, REPEAT))
  s.uTime.value = wind.time % 3600
  s.uWind.value.set(Math.cos(wind.angle), Math.sin(wind.angle))
}
export function light(l: Light) {
  const s = shared
  s.uSky.value.set(...l.sky); s.uHorizon.value.set(...l.horizon); s.uTip.value.set(...l.tip); s.uRoot.value.set(...l.root)
  s.uLight.value.set(...l.light); s.uShade.value.set(...l.shade); s.uGlow.value.set(...l.glow)
  s.uPeak.value.set(...l.peak); s.uSnow.value.set(...l.snow); s.uCloud.value.set(...l.cloud); s.uUnder.value.set(...l.under)
  s.uSunDirection.value.set(...l.sunDirection)
  s.uSun.value = l.sun; s.uStars.value = l.stars
}

export const AIR = /* glsl */`
uniform vec3 uSky, uHorizon, uGlow, uSunDirection;
uniform float uSun;
/** The clear sky. The land fades into this at the horizon, so the two always meet cleanly. */
vec3 skyAt(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uSky, smoothstep(0.0, 0.5, sqrt(h) * 0.72));
  float s = max(dot(d, uSunDirection), 0.0);
  c = mix(c, uGlow, 0.38 * pow(s, 5.0) + 0.45 * pow(s, 48.0));
  return c;
}
vec3 haze(vec3 c, vec3 rel) {
  float d = length(rel);
  return mix(c, skyAt(normalize(vec3(rel.x, 0.001, rel.z))), 1.0 - exp(-pow(d / 700.0, 1.5)));
}`

export const LAND = /* glsl */`
uniform vec2 uAnchor, uWind, uWake;
uniform vec3 uTip, uRoot, uLight, uShade, uBird;
uniform float uTime;
${glsl('hills', HILLS)}
${glsl('gusts', GUSTS)}
${glsl('clouds', CLOUDS)}
${glsl('flowers', FLOWERS)}
${GUST_GLSL}
float cloudShadow(vec2 p) { return smoothstep(0.55, 0.72, 0.5 + 0.5 * clouds(p)); }
/** Which flowers grow here: up to 1 inside a drift. */
float drift(vec2 p) { return smoothstep(0.16, 0.5, flowers(p)); }
vec3 bloom(float pick) {
  vec3 c = mix(vec3(0.91, 0.30, 0.20), vec3(1.0, 0.95, 0.82), smoothstep(0.36, 0.46, pick));
  return mix(c, vec3(0.43, 0.52, 0.90), smoothstep(0.58, 0.68, pick));
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** Smooth noise that repeats every ${REPEAT} m. Both scales must divide ${REPEAT}. */
float mottle(vec2 p, vec2 scale) {
  vec2 q = (p + uAnchor) / scale, i = floor(q), f = fract(q);
  vec2 n = ${REPEAT}.0 / scale;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(mod(i, n)), hash(mod(i + vec2(1, 0), n)), f.x),
    mix(hash(mod(i + vec2(0, 1), n)), hash(mod(i + 1.0, n)), f.x), f.y);
}
float mottle(vec2 p, float scale) { return mottle(p, vec2(scale)); }
/**
 * The colour of the field, from 0 at the roots to 1 at the tips. The ground and the grass both use it, so they blend.
 * cloud and wind are cloudShadow(p) and gust(p), and patches is 0 to 1.
 */
vec3 field(vec2 p, vec3 rel, vec2 slope, float cloud, float wind, float patches, float t) {
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 c = mix(uRoot, uTip, clamp(t * (0.62 + 0.5 * patches), 0.0, 1.0));
  // Gusts turn the blades over and show their pale side.
  c = mix(c, mix(uTip, vec3(1.0), 0.45), wind * 0.78 * t);
  float lit = uSun * (1.0 - 0.85 * cloud) * clamp(0.62 + 1.5 * (dot(n, uSunDirection) - uSunDirection.y * 0.72), 0.0, 1.0);
  c *= mix(uShade, uLight, lit);
  // Low sun shines through the grass when you look towards it.
  vec2 towards = normalize(uSunDirection.xz + 1e-5);
  float back = max(dot(normalize(rel.xz + 1e-5), towards), 0.0);
  c = mix(c, uGlow, 0.5 * t * pow(back, 2.5) * uSun * (1.0 - cloud) * (1.0 - uSunDirection.y));
  // A soft round shadow under the bird shows how high it is.
  float size = 1.0 + uBird.y * 0.06;
  c *= mix(vec3(1.0), 0.35 + 0.45 * uShade, 0.8 * exp(-uBird.y / 45.0) * smoothstep(size * 1.5, 0.0, distance(p, uBird.xz)));
  return c;
}`
