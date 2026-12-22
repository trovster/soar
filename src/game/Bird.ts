import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, ShaderMaterial, SphereGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clamp, lerp, smooth } from '../sim/Noise.ts'
import type { Flight, Pose } from '../sim/Flight.ts'
import { AIR, shared } from './Paint.ts'

const WHITE: RGB = [1, 0.965, 0.9], INK: RGB = [0.23, 0.24, 0.32], CREAM: RGB = [0.93, 0.82, 0.68], BEAK: RGB = [0.95, 0.6, 0.25]
type RGB = [number, number, number]
const SPANS = 18, CHORDS = 5, SPAN = 1.25

const material = () => new ShaderMaterial({
  uniforms: shared, side: DoubleSide,
  vertexShader: `attribute vec3 paint; varying vec3 vPaint, vNormal, vRel;
    void main() {
      vPaint = paint; vNormal = mat3(modelMatrix) * normal;
      vec4 p = modelMatrix * vec4(position, 1.0);
      vRel = p.xyz - cameraPosition;
      gl_Position = projectionMatrix * viewMatrix * p;
    }`,
  fragmentShader: `${AIR}
    uniform vec3 uLight, uShade;
    varying vec3 vPaint, vNormal, vRel;
    void main() {
      vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0), v = normalize(vRel);
      float lit = uSun * smoothstep(-0.35, 0.75, dot(n, uSunDirection)), up = 0.5 + 0.5 * n.y;
      vec3 c = vPaint * mix(mix(uShade, uLight, 0.25 + 0.35 * up), uLight, lit);
      // Sunlight glows through thin feathers and catches the edges.
      c = mix(c, uGlow, 0.3 * uSun * pow(max(dot(v, uSunDirection), 0.0), 2.0) * vPaint.r);
      c = mix(c, uGlow, 0.4 * pow(1.0 - abs(dot(n, v)), 3.0) * (0.3 + 0.7 * uSun));
      gl_FragColor = vec4(c, 1.0);
    }`,
})

/** Colour a shape by position, so everything can share one material and one draw. */
function painted(geometry: BufferGeometry, colour: (x: number, y: number, z: number) => RGB) {
  const p = geometry.attributes.position!, paint: number[] = []
  for (let i = 0; i < p.count; i++) paint.push(...colour(p.getX(i), p.getY(i), p.getZ(i)))
  geometry.setAttribute('paint', new Float32BufferAttribute(paint, 3))
  geometry.deleteAttribute('uv')
  return geometry
}

/** A teardrop with a round head, a small beak and two dots for eyes. It faces +x. */
function body() {
  const drop = new SphereGeometry(1, 28, 18), p = drop.attributes.position!
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), back = clamp(-x, 0, 1), front = smooth(0.2, 0.9, x)
    const girth = 0.128 * (1 - back ** 1.5 * 0.8) * (1 + front * 0.1)
    p.setXYZ(i, x * (x > 0 ? 0.36 : 0.66), p.getY(i) * girth + front * 0.05 - back * 0.01, p.getZ(i) * girth)
  }
  drop.computeVertexNormals()
  painted(drop, (_x, y) => { const t = smooth(-0.02, -0.12, y); return WHITE.map((c, i) => lerp(c, CREAM[i]!, t)) as RGB })
  const beak = new SphereGeometry(1, 10, 8)
  beak.scale(0.085, 0.026, 0.034).translate(0.385, 0.03, 0)
  const eyes = [-1, 1].map(side => painted(new SphereGeometry(0.017, 8, 6).translate(0.27, 0.078, side * 0.084), () => INK))
  return mergeGeometries([drop, painted(beak, () => BEAK), ...eyes])
}

/** A flat sheet of quads, bent into shape every frame. */
function sheet(rows: number, columns: number, colour: (row: number, column: number) => RGB) {
  const geometry = new BufferGeometry(), index: number[] = [], paint: number[] = []
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= columns; c++) {
    paint.push(...colour(r / rows, c / columns))
    if (r && c) {
      const n = r * (columns + 1) + c
      index.push(n, n - 1, n - columns - 2, n, n - columns - 2, n - columns - 1)
    }
  }
  geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(paint.length), 3))
  geometry.setAttribute('paint', new Float32BufferAttribute(paint, 3))
  geometry.setIndex(index)
  return geometry
}
const wing = () => sheet(SPANS, CHORDS, (s, c) => {
  const ink = Math.max(smooth(0.66, 0.8, s + c * 0.1), smooth(0.8, 0.95, c) * smooth(0.15, 0.4, s) * 0.55)
  return WHITE.map((v, i) => lerp(v, INK[i]!, ink)) as RGB
})

export class Bird {
  readonly root = new Group()
  private wings = [-1, 1].map(side => ({ side, geometry: wing() }))
  private tail = sheet(8, 8, (r, c) => WHITE.map((v, i) => lerp(v, INK[i]!, smooth(0.72, 0.95, r) * smooth(0.25, 0.4, Math.abs(c - 0.5)))) as RGB)
  private bend = 0

  constructor() {
    const paint = material()
    for (const geometry of [body(), this.tail, ...this.wings.map(w => w.geometry)]) {
      const mesh = new Mesh(geometry, paint)
      mesh.frustumCulled = false
      this.root.add(mesh)
    }
    this.root.rotation.order = 'YZX'
  }

  /** `gust` flexes the wings, so you can see the wind arrive. */
  update(flight: Flight, pose: Pose, gust: number, time: number, dt: number) {
    this.root.rotation.set(pose.bank, -pose.heading, pose.pitch)
    this.bend += (gust - this.bend) * (1 - Math.exp(-2.5 * dt))
    const flutter = Math.sin(time * 11) * 0.012 * (1 + 2 * this.bend)
    for (const { side, geometry } of this.wings) {
      // Lean on the outside wing a little in a turn, like a hand on the air.
      this.poseWing(geometry, side, flight.flap, flight.beat, flight.tuck, 0.1 + 0.16 * this.bend + flutter * side - side * pose.bank * 0.12)
    }
    this.poseTail(pose.bank, flight.tuck, pose.pitch)
  }

  /** Walk out along the wing, turning a little at each step, so it flexes in one smooth curve. */
  private poseWing(geometry: BufferGeometry, side: number, flap: number, beat: number, tuck: number, raise: number) {
    const p = geometry.attributes.position!, reach = SPAN * (1 - 0.42 * tuck), step = reach / SPANS
    let y = 0.04, z = 0.05
    for (let s = 0; s <= SPANS; s++) {
      const u = s / SPANS
      // The tip trails the root through each beat. At rest the wing rises, then levels off.
      const angle = raise + 0.24 * (1 - u * 1.5) + flap * (0.78 * Math.sin(beat) * (1 - 0.25 * u) + 0.62 * Math.sin(beat - 1.15) * u) - tuck * 0.2
      if (s) { y += Math.sin(angle) * step; z += Math.cos(angle) * step }
      const wrist = Math.exp(-(((u - 0.4) / 0.2) ** 2))
      const front = 0.2 + 0.085 * wrist - (0.62 + 0.55 * tuck) * Math.max(0, u - 0.36) ** 1.35 - 0.2 * tuck * u
      const width = (0.4 - 0.13 * u) * Math.pow(Math.max(0, 1 - u ** 3.2), 0.62) + 0.012
      for (let c = 0; c <= CHORDS; c++) {
        const v = c / CHORDS
        p.setXYZ(s * (CHORDS + 1) + c, front - v * width, y + 0.035 * Math.sin(v * Math.PI) * (1 - 0.6 * u), z * side)
      }
    }
    p.needsUpdate = true
    geometry.computeVertexNormals()
  }

  /** A forked tail that fans out to brake or turn, and closes in a dive. */
  private poseTail(bank: number, tuck: number, pitch: number) {
    const p = this.tail.attributes.position!, fan = 0.11 + 0.1 * Math.abs(bank) + 0.08 * smooth(0, 0.3, pitch) - 0.07 * tuck
    for (let r = 0; r <= 8; r++) for (let c = 0; c <= 8; c++) {
      const u = r / 8, v = c / 4 - 1, edge = Math.abs(v)
      const long = 0.3 + 0.4 * edge ** 1.8
      const z = v * (0.035 + u * fan * (1 - 0.3 * edge * u))
      p.setXYZ(r * 9 + c, -0.46 - u * long, 0.005 + 0.02 * u + v * Math.sin(bank) * -0.12 * u - 0.03 * edge * u, z)
    }
    p.needsUpdate = true
    this.tail.computeVertexNormals()
  }
}

