import { clamp } from '../sim/Noise.ts'
import type { Steering } from '../sim/Flight.ts'

type Direction = 'left' | 'right' | 'up' | 'down'
const KEYS: Record<string, Direction> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
}
/** Drag this many pixels for full tilt. */
const FULL = 90

/** Drag anywhere, like a joystick centred on wherever you press, or use the keys. */
export class Input implements Steering {
  private keys = new Set<string>()
  private drag?: { id: number; x: number; y: number; dx: number; dy: number }
  private controller = new AbortController()

  constructor(surface: HTMLElement, act: { press(): void; pause(): void; mute(): void; photo(): void }) {
    const options = { signal: this.controller.signal }
    addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (KEYS[e.code]) { e.preventDefault(); this.keys.add(e.code); if (!e.repeat) act.press() }
      else if (e.repeat) return
      else if (e.code === 'KeyP' || e.code === 'Escape') act.pause()
      else if (e.code === 'KeyM') act.mute()
      else if (e.code === 'KeyC') act.photo()
      // Space and Enter already press whichever button has the focus.
      else if ((e.code === 'Space' || e.code === 'Enter') && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); act.press() }
    }, options)
    addEventListener('keyup', e => this.keys.delete(e.code), options)
    addEventListener('blur', () => this.clear(), options)
    document.addEventListener('visibilitychange', () => document.hidden && this.clear(), options)

    surface.addEventListener('pointerdown', e => {
      if (this.drag || e.button) return
      surface.setPointerCapture(e.pointerId)
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }
      act.press()
    }, options)
    surface.addEventListener('pointermove', e => {
      if (this.drag?.id !== e.pointerId) return
      this.drag.dx = e.clientX - this.drag.x; this.drag.dy = e.clientY - this.drag.y
    }, options)
    const end = (e: PointerEvent) => { if (this.drag?.id === e.pointerId) this.drag = undefined }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, end, options)
    surface.addEventListener('contextmenu', e => e.preventDefault(), options)
  }

  private axis(less: Direction, more: Direction) {
    let v = 0
    for (const k of this.keys) v += KEYS[k] === more ? 1 : KEYS[k] === less ? -1 : 0
    return clamp(v, -1, 1)
  }
  get steer() { return this.drag ? clamp(this.drag.dx / FULL, -1, 1) : this.axis('left', 'right') }
  get lift() { return this.drag ? clamp(-this.drag.dy / FULL, -1, 1) : this.axis('down', 'up') }
  get held() { return !!this.drag || this.keys.size > 0 }
  clear() { this.keys.clear(); this.drag = undefined }
  dispose() { this.controller.abort(); this.clear() }
}
