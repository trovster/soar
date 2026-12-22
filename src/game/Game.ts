import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three'
import { Flight, STEP } from '../sim/Flight.ts'
import type { Pose } from '../sim/Flight.ts'
import { mulberry32, smooth } from '../sim/Noise.ts'
import { PREVAILING, Wind, heightAt } from '../sim/World.ts'
import { Bird } from './Bird.ts'
import { Field } from './Field.ts'
import { Input } from './Input.ts'
import { light, place, shared } from './Paint.ts'
import { DAY, START, TIMES, lightAt } from './Palette.ts'
import type { Time } from './Palette.ts'
import { createSky } from './Sky.ts'
import { Sound, readMuted, saveMuted } from './Sound.ts'

export interface Options { seed: number; time?: Time; height?: number; stats: boolean }
type State = 'title' | 'flying' | 'paused'
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)
/** Seconds before the buttons fade while you fly. */
const QUIET = 3

export class Game {
  readonly renderer: WebGLRenderer
  readonly wind = new Wind()
  readonly flight: Flight
  state: State = 'title'
  /** The time of day, counted in palettes: 0 is morning, 1 midday and so on. */
  day: number
  sound?: Sound
  private scene = new Scene()
  private camera = new PerspectiveCamera(56, 1, 0.1, 2200)
  private bird = new Bird()
  private field: Field
  private sky = createSky()
  private input: Input
  private root: HTMLElement
  private fixed: boolean
  private muted = readMuted()
  private calm = matchMedia('(prefers-reduced-motion: reduce)')
  private view = { yaw: 0, y: 0, roll: 0, fov: 56 }
  private drawn = false
  private accumulator = 0
  private last = 0
  private quiet = 0
  private width = 1
  private height = 1
  private ratio: number
  private slow = { time: 0, frames: 0 }
  private stats?: HTMLElement
  private lock?: WakeLockSentinel
  private controller = new AbortController()

  constructor(root: HTMLElement, options: Options) {
    this.root = root
    const canvas = root.querySelector('canvas')!, coarse = matchMedia('(pointer: coarse)').matches
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.ratio = Math.min(devicePixelRatio, coarse ? 1.5 : 2)
    this.field = new Field(coarse ? 24_000 : 80_000)

    // The seed only picks where in this endless world you start.
    const random = mulberry32(options.seed), spot = () => (random() - 0.5) * 100_000
    this.flight = new Flight(spot(), spot(), PREVAILING, options.height)
    this.view.yaw = this.flight.heading; this.view.y = this.flight.y + 2
    this.fixed = !!options.time
    this.day = TIMES.indexOf(options.time ?? START)

    this.scene.add(this.sky.root, this.field.root, this.bird.root)
    const { signal } = this.controller
    const button = (id: string, act: () => void) => document.getElementById(id)!.addEventListener('click', act, { signal })
    button('start', () => this.play()); button('pause', () => this.pause()); button('mute', () => this.mute()); button('photo', () => this.photo())
    button('tilt', () => void this.input.toggleTilt())
    this.input = new Input(root.querySelector<HTMLElement>('#sky')!, { press: () => this.play(), pause: () => this.pause(), mute: () => this.mute(), photo: () => this.photo(), tilt: on => this.showTilt(on) })
    for (const type of ['pointermove', 'pointerdown', 'keydown'] as const) addEventListener(type, () => { this.quiet = 0 }, { signal, passive: true })
    // Losing focus is fine, so it can play on a second screen. Hiding the tab stops the picture by itself, and this stops the sound.
    document.addEventListener('visibilitychange', () => {
      this.sound?.setActive(!document.hidden && this.state === 'flying')
      if (!document.hidden) this.stayAwake()
    }, { signal })
    if (options.stats) { this.stats = document.createElement('output'); this.stats.className = 'stats'; root.append(this.stats) }
    this.showMuted()

    const sizer = new ResizeObserver(() => { this.resize(); if (this.state === 'paused') this.draw(this.flight.pose(1), 0) })
    sizer.observe(canvas); signal.addEventListener('abort', () => sizer.disconnect())
    this.resize()
    this.last = performance.now()
    this.renderer.setAnimationLoop(now => this.frame(now))
  }

  private show(state: State) { this.state = state; this.root.dataset.state = state }
  private play() {
    if (this.state === 'flying') return
    this.show('flying')
    this.quiet = 0
    this.input.level()
    ;(document.activeElement as HTMLElement | null)?.blur()
    try { this.sound ??= new Sound(this.muted); this.sound.setActive(true) } catch { /* Sound is optional. */ }
    this.stayAwake()
  }
  private pause() {
    if (this.state === 'paused') return this.play()
    if (this.state !== 'flying') return
    this.show('paused')
    this.root.classList.remove('quiet')
    this.root.classList.add('again') // From here on the title is the pause screen, even while it fades away.
    this.input.clear()
    this.sound?.setActive(false)
    void this.lock?.release()
    document.getElementById('start')!.focus({ preventScroll: true })
  }
  private mute() {
    this.muted = !this.muted
    saveMuted(this.muted); this.sound?.setMuted(this.muted); this.showMuted()
  }
  private showMuted() {
    const b = document.getElementById('mute')!
    b.setAttribute('aria-pressed', String(this.muted))
  }
  private showTilt(on: boolean) {
    document.getElementById('tilt')!.setAttribute('aria-pressed', String(on))
    this.root.classList.toggle('tilt', on)
  }
  /** Saves the view. The lettering and buttons aren't on the canvas, so they stay out of the picture. */
  private photo() {
    // Draw the same frame again, because the browser empties the canvas once it has been shown.
    this.renderer.render(this.scene, this.camera)
    this.renderer.domElement.toBlob(blob => { if (blob) void save(blob) })
  }
  /** Without this an iPad dims while the wind does the flying. */
  private stayAwake() {
    if (this.state !== 'flying' || (this.lock && !this.lock.released)) return
    navigator.wakeLock?.request('screen').then(lock => { this.lock = lock }, () => {})
  }

  private resize() {
    const { clientWidth, clientHeight } = this.renderer.domElement
    this.width = clientWidth || 1; this.height = clientHeight || 1
    const ratio = Math.min(this.ratio, 2560 / this.width)
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(this.width, this.height, false)
    this.camera.aspect = this.width / this.height
  }
  /** If the device can't keep up, thin the grass, then draw fewer pixels. */
  private pace(ms: number) {
    const s = this.slow
    if (ms > 250) { s.time = s.frames = 0; return }
    s.time += ms; s.frames++
    if (s.time < 3000) return
    const mean = s.time / s.frames
    if (mean > 21 && !this.field.thin() && this.ratio > 1) { this.ratio = Math.max(1, this.ratio - 0.25); this.resize() }
    s.time = s.frames = 0
  }

  private frame(now: number) {
    const ms = now - this.last, dt = Math.min(0.1, ms / 1000)
    this.last = now
    if (this.state === 'paused') return
    this.pace(ms)
    this.accumulator += dt
    while (this.accumulator >= STEP) {
      this.wind.step(STEP)
      this.flight.step(this.input, this.wind)
      this.accumulator -= STEP
    }
    if (!this.fixed) this.day += dt / DAY * TIMES.length
    this.quiet += dt
    this.root.classList.toggle('quiet', this.state === 'flying' && this.quiet > QUIET)
    this.draw(this.flight.pose(this.accumulator / STEP), dt)
    const f = this.flight
    this.sound?.update({
      speed: f.speed, gust: this.wind.gustAt(f.x, f.z), clearance: f.clearance, flap: f.flap, beat: f.beat, dusk: shared.uStars.value,
    })
    if (this.stats) {
      const { triangles, calls } = this.renderer.info.render
      this.stats.textContent = `${(1000 / ms).toFixed(0)} fps  ${this.renderer.domElement.width}×${this.renderer.domElement.height}  ${(triangles / 1000).toFixed(0)}k tris  ${calls} calls\n`
        + `${f.speed.toFixed(1)} m/s  ${f.clearance.toFixed(1)} m up  wind ${this.wind.strengthAt(f.x, f.z).toFixed(1)} m/s  day ${(this.day % TIMES.length).toFixed(2)}`
    }
  }

  private draw(pose: Pose, dt: number) {
    const { view, camera, flight } = this, first = !this.drawn, narrow = smooth(1.1, 0.5, camera.aspect)
    const rush = smooth(CRUISING, 27, flight.speed), calm = this.calm.matches
    // Turn after the bird rather than with it, so it moves around the frame.
    view.yaw += (pose.heading - view.yaw) * (first ? 1 : ease(2.1, dt))
    const dx = Math.cos(view.yaw), dz = Math.sin(view.yaw), back = 5.4 + narrow * 2.2 + rush * 0.9
    const x = pose.x - dx * back, z = pose.z - dz * back
    const up = pose.y + 1.55 + narrow * 0.5 - Math.sin(pose.pitch) * 1.6
    view.y += (up - view.y) * (first ? 1 : ease(5, dt))
    view.y = Math.max(view.y, heightAt(x, z) + 1)
    view.roll += ((calm ? 0 : pose.bank * 0.22) - view.roll) * ease(3, dt)
    view.fov += ((calm ? 0 : rush * 9) + 54 + narrow * 20 - view.fov) * (first ? 1 : ease(2, dt))

    // The scene is drawn around the camera's spot on the ground, so nothing loses precision however far you fly.
    camera.position.set(0, view.y, 0)
    camera.up.set(-dz * Math.sin(view.roll), Math.cos(view.roll), dx * Math.sin(view.roll))
    camera.lookAt(AIM.set(dx * (back + 9), pose.y + 0.35 + Math.sin(pose.pitch) * 3.2, dz * (back + 9)))
    camera.fov = view.fov
    camera.updateProjectionMatrix()

    const wake = flight.speed * 0.7
    shared.uBird.value.set(pose.x - x, pose.y - heightAt(pose.x, pose.z), pose.z - z)
    shared.uWake.value.set(pose.x - x - Math.cos(pose.heading) * wake, pose.z - z - Math.sin(pose.heading) * wake)
    this.bird.root.position.set(pose.x - x, pose.y, pose.z - z)
    this.bird.update(flight, pose, this.wind.gustAt(pose.x, pose.z), this.wind.time, dt)
    this.sky.root.position.copy(camera.position)
    this.sky.update(this.wind.x, this.wind.z)
    place(x, z, this.wind)
    light(lightAt(this.day))
    this.field.update(x, z, dx, dz)
    this.renderer.render(this.scene, camera)
    if (first) { this.drawn = true; this.root.classList.add('ready') }
  }

  dispose() {
    this.controller.abort(); this.renderer.setAnimationLoop(null)
    this.input.dispose(); this.sound?.dispose(); void this.lock?.release(); this.stats?.remove(); this.renderer.dispose()
  }
}
async function save(blob: Blob) {
  const file = new File([blob], 'soar.png', { type: blob.type })
  // On an iPhone or iPad only the share sheet can save to Photos.
  if ('standalone' in navigator && navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }) } catch (error) { if ((error as Error).name === 'AbortError') return }
  }
  const url = URL.createObjectURL(file)
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
const CRUISING = 15
const AIM = new Vector3()
