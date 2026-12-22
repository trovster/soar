import { BackSide, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, ShaderMaterial, SphereGeometry, Vector2 } from 'three'
import { fbm, noise, smooth } from '../sim/Noise.ts'
import { AIR, shared } from './Paint.ts'

const drift = { uDrift: { value: new Vector2() } }

const dome = () => new Mesh(new SphereGeometry(1000, 48, 24), new ShaderMaterial({
  uniforms: { ...shared, ...drift }, side: BackSide, depthWrite: false,
  vertexShader: 'varying vec3 ray; void main() { ray = position; gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww; }',
  fragmentShader: `${AIR}
    uniform vec3 uCloud, uUnder;
    uniform vec2 uDrift;
    uniform float uStars;
    varying vec3 ray;
    float hash(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
    }
    float billows(vec2 p) { return noise(p) * 0.5 + noise(2.04 * p) * 0.27 + noise(4.1 * p) * 0.14 + noise(8.2 * p) * 0.07 + noise(16.7 * p) * 0.035; }
    void main() {
      vec3 d = normalize(ray);
      float h = max(d.y, 0.0), s = max(dot(d, uSunDirection), 0.0);
      vec3 c = skyAt(d);
      // A few stars, each a soft dot in its own cell of the sky.
      if (uStars > 0.0) {
        vec2 q = vec2(atan(d.z, d.x) * 26.0, d.y * 34.0), i = floor(q);
        float pick = hash(i);
        vec2 at = 0.25 + 0.5 * vec2(hash(i + 7.3), hash(i + 19.1));
        float dot2 = smoothstep(0.075, 0.0, length((fract(q) - at) * vec2(sqrt(1.0 - d.y * d.y), 1.0)));
        c = mix(c, vec3(1.0, 0.97, 0.9), dot2 * step(0.72, pick) * uStars * smoothstep(0.12, 0.45, h) * (0.4 + 0.6 * fract(pick * 17.0)));
      }
      c = mix(c, vec3(1.0, 0.985, 0.93), smoothstep(0.99946, 0.99968, dot(d, uSunDirection)) * uSun);
      // Clouds lie on a flat sheet overhead, squeezed together towards the horizon.
      vec2 uv = d.xz / (h + 0.11) * 1.15 - uDrift;
      float v = billows(uv), body = smoothstep(0.52, 0.66, v) * smoothstep(0.015, 0.14, h);
      if (body > 0.0) {
        float towards = billows(uv - uSunDirection.xz * 0.16);
        vec3 cloud = mix(uUnder, uCloud, clamp(0.55 + (v - towards) * 4.5 - smoothstep(0.6, 0.85, v) * 0.35, 0.0, 1.0));
        cloud = mix(cloud, uGlow, 0.5 * pow(s, 7.0) * uSun);
        c = mix(c, mix(skyAt(d), cloud, smoothstep(0.0, 0.3, h) * 0.35 + 0.6), body * 0.92);
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
}))

/** Three layers of ridges, far to near. They always sit around the camera, so they never come any closer. From Backcountry Run. */
function mountains() {
  const positions: number[] = [], look: number[] = [], index: number[] = [], samples = 1100, rows = 16
  for (let layer = 0; layer < 3; layer++) {
    const base = positions.length / 3
    for (let i = 0; i <= samples; i++) {
      const a = i / samples * Math.PI * 2, x = Math.sin(a), z = Math.cos(a)
      const ridge = (scale: number) => noise(x * scale, z * scale, 12 + layer * 773)
      // Two tall massifs give the skyline a shape. The first stands to the left of the opening view.
      const summit = Math.max(0, 1 - Math.min(Math.hypot(x - 0.24, z - 0.97), Math.hypot(x + 0.687, z + 0.727)) * 2.3)
      // Folding the noise back on itself turns its smooth bumps into sharp crests.
      const crest = (scale: number) => 0.5 - 2 * Math.abs(ridge(scale))
      const rough = crest(5) * 0.04 + crest(13) * 0.026 + crest(31) * 0.011 + ridge(90) * 0.004
      const peak = Math.max(0.012, layer === 0 ? 0.108 + rough + 0.1 * summit : layer === 1 ? 0.072 + rough * 0.75 : 0.036 + rough * 0.42)
      for (let j = 0; j <= rows; j++) {
        const t = j / rows, y = peak * t - 0.05 * (1 - t) ** 2
        positions.push(x * 900, y * 900, z * 900)
        const fold = fbm(x * 19 + t * 1.7, z * 19 - t * 1.2, 15 + layer), veins = fbm(x * 43 + t * t * 3, z * 43 + t * 4, 193 + layer)
        const light = smooth(-0.5, 0.6, fold * 0.95 + veins * 0.6 + ridge(9) * 0.3)
        const snow = layer ? 0 : smooth(0.118, 0.15, y + veins * 0.045 + light * 0.014)
        look.push(layer, light, snow)
        if (i && j) {
          const n = base + i * (rows + 1) + j
          index.push(n - 1, n, n - rows - 1, n - rows - 1, n - rows - 2, n - 1)
        }
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('look', new Float32BufferAttribute(look, 3))
  geometry.setIndex(index)
  return new Mesh(geometry, new ShaderMaterial({
    uniforms: shared, side: DoubleSide,
    vertexShader: `attribute vec3 look; varying vec3 vLook, ray;
      void main() {
        vLook = look; ray = position;
        // Behind all the land and just in front of the sky, with a depth of its own for each layer.
        gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
        gl_Position.z *= 0.99999 - 0.00001 * look.x;
      }`,
    fragmentShader: `${AIR}
      uniform vec3 uPeak, uSnow;
      varying vec3 vLook, ray;
      void main() {
        vec3 d = normalize(ray), air = skyAt(normalize(vec3(d.x, 0.001, d.z)));
        vec3 rock = mix(uPeak * 0.88, mix(uPeak, uHorizon, 0.32), vLook.y);
        rock = mix(rock, mix(mix(uSnow, uPeak, 0.4), uSnow, vLook.y), vLook.z * 0.85);
        // Paler with distance, and lost in haze at the foot.
        float near = mix(0.46, 0.72, vLook.x * 0.5);
        gl_FragColor = vec4(mix(air, rock, near * smoothstep(-0.012, 0.085 - 0.022 * vLook.x, d.y)), 1.0);
      }`,
  }))
}

/** Behind everything, centred on the camera. Drawn last, so no sky is painted where the land will cover it. */
export function createSky() {
  const root = new Group(), parts = [dome(), mountains()]
  parts.forEach((part, i) => { part.renderOrder = 3 - i; part.frustumCulled = false; root.add(part) })
  return { root, update(windX: number, windZ: number) { drift.uDrift.value.set(windX, windZ).multiplyScalar(0.0011) } }
}
