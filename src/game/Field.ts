import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector2,
} from 'three'
import { mulberry32 } from '../sim/Noise.ts'
import { AIR, LAND, shared } from './Paint.ts'

/** How much of the ground's colour comes from the tips when seen as a whole. Tufts fade to this as they shrink away. */
const MEAN = '0.6'
const EDGE = 2100
const BLADES = 5

/** Rings of triangles around the camera: small nearby and large far away. The shader sets the heights. */
function ground() {
  const rings = 104, sides = 160, positions = [0, 0, 0], index: number[] = []
  for (let r = 1; r <= rings; r++) {
    const radius = 1.5 * Math.pow(EDGE / 1.5, (r - 1) / (rings - 1))
    for (let s = 0; s < sides; s++) {
      const a = s / sides * Math.PI * 2
      positions.push(Math.cos(a) * radius, 0, Math.sin(a) * radius)
      const next = (s + 1) % sides, here = 1 + (r - 1) * sides
      if (r === 1) index.push(0, 1 + next, 1 + s)
      else index.push(here + s, here - sides + s, here + next, here + next, here - sides + s, here - sides + next)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(index)
  const mesh = new Mesh(geometry, new ShaderMaterial({
    uniforms: shared,
    vertexShader: `${AIR}${LAND}
      varying vec3 vRel;
      varying vec2 vSlope, vSlow;
      void main() {
        vec3 p = vec3(position.x, hills(position.xz), position.z);
        vRel = p - cameraPosition;
        // These change slowly enough to work out once per corner instead of once per pixel.
        vSlope = hillsSlope(p.xz);
        vSlow = vec2(cloudShadow(p.xz), drift(p.xz));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `${AIR}${LAND}
      varying vec3 vRel;
      varying vec2 vSlope, vSlow;
      void main() {
        vec2 p = vRel.xz + cameraPosition.xz;
        float d = length(vRel), broad = mottle(p, 32.0), patches = 0.5;
        // Dark between the tufts nearby, and the average colour of the grass further out.
        float t = mix(0.36, ${MEAN}, smoothstep(8.0, 90.0, d));
        // Brush strokes, from blades up to swathes. Each size fades out before it gets finer than a pixel and starts to shimmer.
        float pixel = max(length(dFdx(p)), length(dFdy(p)));
        if (pixel < 0.5) t += (mottle(p, 1.0) * 0.6 + mottle(p, 0.25) * 0.4 - 0.5) * 0.36 * smoothstep(0.5, 0.1, pixel);
        if (pixel < 2.0) t += (mottle(p, vec2(8.0, 2.0)) - 0.5) * 0.36 * smoothstep(2.0, 0.4, pixel);
        if (pixel < 8.0) t += (mottle(p, vec2(32.0, 8.0)) - 0.5) * 0.3 * smoothstep(8.0, 2.0, pixel) * smoothstep(20.0, 120.0, d);
        if (d < 600.0) patches = mix(0.5, mottle(p, 8.0), smoothstep(600.0, 300.0, d));
        vec3 c = field(p, vRel, vSlope, vSlow.x, gust(p), broad * 0.6 + patches * 0.4, t);
        // Flower drifts still show from high up, as a wash of colour.
        if (vSlow.y > 0.0) {
          float speckle = d < 300.0 ? mix(0.5, mottle(p, 2.0), smoothstep(300.0, 60.0, d)) : 0.5;
          c = mix(c, c * 0.45 + bloom(mottle(p, 64.0)) * 0.55, vSlow.y * 0.42 * speckle * smoothstep(20.0, 110.0, d));
        }
        gl_FragColor = vec4(haze(c, vRel), 1.0);
      }`,
  }))
  // After the grass, so the ground is only painted where no blade covers it.
  mesh.renderOrder = 1
  mesh.frustumCulled = false
  return mesh
}

/** One tuft: a fan of tapered blades. x is the side (-1 to 1), y is the height (0 to 1) and z is the blade's number. */
function tuft(rows: number[]) {
  const positions: number[] = [], index: number[] = []
  for (let b = 0; b < BLADES; b++) {
    const first = positions.length / 3
    for (const y of rows) positions.push(-1, y, b, 1, y, b)
    positions.push(0, 1, b)
    rows.forEach((_, i) => {
      const k = first + i * 2
      if (i < rows.length - 1) index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3)
      else index.push(k, k + 1, k + 2)
    })
  }
  return { positions, index }
}

const grassShader = `${AIR}${LAND}
  uniform float uPatch, uReach, uScale;
  uniform vec2 uCentre, uWrap;
  attribute vec4 seed;
  varying vec3 vColour;
  void main() {
    // Tufts live on an endless repeating square. One that leaves behind you comes back in front.
    vec2 p = mod(seed.xy * uPatch - uWrap, uPatch) - 0.5 * uPatch + uCentre;
    float y = hills(p);
    vec3 rel = vec3(p.x, y, p.y) - cameraPosition;
    vec2 edge = abs(p - uCentre) / (0.5 * uPatch);
    float size = smoothstep(1.0, 0.72, max(edge.x, edge.y)) * smoothstep(uReach, uReach * 0.55, length(rel));
    if (size < 0.01) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vColour = vec3(0.0); return; }

    float t = position.y, blade = position.z;
    float r1 = fract(seed.z * 7.31 + blade * 0.379), r2 = fract(seed.w * 5.17 + blade * 0.617);
    float turn = 6.2832 * (seed.z + blade * 0.2 + r2 * 0.1);
    vec2 out2 = vec2(cos(turn), sin(turn));
    vec2 slope = hillsSlope(p);
    float wind = gust(p), cloud = cloudShadow(p), clump = mottle(p, 8.0), flowering = drift(p);
    float height = uScale * size * (0.5 + 0.35 * r1 + 0.45 * clump);

    // A flower is one of the tuft's first two blades, taller and with a wide tip.
    float grows = flowering * step(0.3 + 0.4 * blade, seed.w) * step(blade, 1.5);
    height *= 1.0 + 0.22 * grows;

    // Lean outwards and with the wind. Quick ripples ride on the slow gusts.
    float ripple = sin(uTime * 3.1 + dot(p, uWind) * -0.9 + seed.z * 5.0) * (0.06 + 0.16 * wind);
    vec2 lean = out2 * (0.22 + 0.3 * r2) + uWind * (0.12 + 0.85 * wind + ripple);
    // Part around the bird and along its wake.
    vec2 path = uWake - uBird.xz;
    vec2 off = p - uBird.xz - path * clamp(dot(p - uBird.xz, path) / max(dot(path, path), 0.01), 0.0, 1.0);
    float press = smoothstep(1.9, 0.0, length(off)) * smoothstep(4.5, 1.6, uBird.y);
    lean = mix(lean, normalize(off + 1e-4) * 0.75 + normalize(path + 1e-4) * 0.35, press * 0.75);

    float bend = min(length(lean), 1.6);
    vec2 spread = out2 * uScale * (0.05 + 0.13 * r1) + lean * height * t * t * 0.62;
    float head = grows * smoothstep(0.7, 0.86, t);
    float width = uScale * (0.045 + 0.03 * r2) * (1.0 - t * t * 0.75) * (0.4 + 0.6 * size) + head * uScale * 0.1 * size;
    vec2 side = vec2(-out2.y, out2.x);
    vec3 at = vec3(p.x, y, p.y);
    at.xz += spread + side * position.x * width;
    at.y += height * t * (1.0 - 0.3 * bend * t) + dot(spread, slope) - 0.03;

    // Contrast fades with distance, so tufts melt into the painted ground before they shrink away.
    float crisp = size * mix(0.35, 1.0, smoothstep(uReach, 12.0, length(rel)));
    vec3 c = field(p, rel, slope, cloud, wind, mottle(p, 32.0) * 0.6 + clump * 0.4, mix(${MEAN}, mix(0.14, 1.12, t) + (r1 - 0.5) * 0.3 * t, crisp));
    c = mix(c, bloom(fract(mottle(p, 64.0) + (seed.z - 0.5) * 0.35)) * mix(uShade, uLight, 0.35 + 0.65 * uSun * (1.0 - cloud)), head);
    vColour = haze(c, rel);
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }`

interface Lawn { count: number; patch: number; reach: number; scale: number; rows: number[] }
function lawn({ count, patch, reach, scale, rows }: Lawn, random: () => number) {
  const { positions, index } = tuft(rows), geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('seed', new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4))
  geometry.setIndex(index)
  geometry.instanceCount = count
  const own = {
    uPatch: { value: patch }, uReach: { value: reach }, uScale: { value: scale },
    uCentre: { value: new Vector2() }, uWrap: { value: new Vector2() },
  }
  const mesh = new Mesh(geometry, new ShaderMaterial({
    uniforms: { ...shared, ...own }, side: DoubleSide, vertexShader: grassShader,
    fragmentShader: 'varying vec3 vColour; void main() { gl_FragColor = vec4(vColour, 1.0); }',
  }))
  mesh.frustumCulled = false
  return { mesh, own, patch }
}

export class Field {
  readonly root = new Group()
  private density = 1
  private lawns: ReturnType<typeof lawn>[]

  /** `tufts` is the total for both lawns: short, fine grass up close, and a wider, sparser one beyond it. */
  constructor(tufts: number) {
    const random = mulberry32(7)
    this.lawns = [
      lawn({ count: Math.round(tufts * 0.4), patch: 46, reach: 44, scale: 0.8, rows: [0, 0.35, 0.7] }, random),
      lawn({ count: Math.round(tufts * 0.6), patch: 190, reach: 170, scale: 1.5, rows: [0, 0.55] }, random),
    ]
    this.root.add(ground(), ...this.lawns.map(l => l.mesh))
  }
  /** Drop two fifths of the tufts, evenly. Returns false once there's nothing left to spare. */
  thin() {
    if (this.density < 0.4) return false
    this.density *= 0.6
    for (const { mesh } of this.lawns) mesh.geometry.instanceCount = Math.floor(mesh.geometry.instanceCount * 0.6)
    return true
  }
  /** (x, z) is the camera in the world and (dx, dz) is the way it faces. Most of each square goes in front, where you can see it. */
  update(x: number, z: number, dx: number, dz: number) {
    for (const { own, patch } of this.lawns) {
      const cx = dx * patch * 0.38, cz = dz * patch * 0.38, wrap = (v: number) => ((v % patch) + patch) % patch
      own.uCentre.value.set(cx, cz)
      own.uWrap.value.set(wrap(x + cx), wrap(z + cz))
    }
  }
}
