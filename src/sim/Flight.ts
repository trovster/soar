import { clamp, lerp, smooth } from './Noise.ts'
import { heightAt, slopeAt } from './World.ts'
import type { Wind } from './World.ts'

export const STEP = 1 / 60
export const CRUISE = 14
export const SLOWEST = 9
/** The bird never goes lower than this above the ground. */
export const FLOOR = 1.2
export const CEILING = 110
/** Seconds without input before the wind takes over. */
export const LET_GO = 3
const G = 9.81
const MAX_BANK = Math.PI / 4
const MAX_PITCH = 25 * Math.PI / 180
/** A held dive levels off at this height. The dive angle eases off on the way down by CUSHION radians per metre. */
const SKIM = 1.8
const CUSHION = 0.15
/** Seconds to look ahead at the ground, and at the bird's own descent. */
const LOOK = 0.5
const SINK = 0.2
const HOME = 16

export interface Steering { /** -1 left to 1 right */ steer: number; /** -1 dive to 1 climb */ lift: number; held: boolean }
export interface Pose { x: number; y: number; z: number; heading: number; pitch: number; bank: number }
const POSE = ['x', 'y', 'z', 'heading', 'pitch', 'bank'] as const
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

/** Units are metres and radians. Heading 0 faces +x, and a right turn increases it towards +z. */
export class Flight implements Pose {
  x: number
  y: number
  z: number
  heading: number
  pitch = 0
  bank = 0
  speed = CRUISE
  /** Seconds since the last input. A new flight starts with the wind in charge. */
  idle = Infinity
  /** 0 gliding to 1 beating hard, and the wing beat's phase in radians. */
  flap = 0
  beat = 0
  /** 0 wings spread to 1 folded back in a dive. */
  tuck = 0
  /** Height above the ground. */
  clearance = HOME
  private steer = 0
  private lift = 0
  private previous: Pose

  constructor(x: number, z: number, heading: number, clearance = HOME) {
    this.x = x; this.z = z; this.heading = heading; this.clearance = clearance
    this.y = heightAt(x, z) + clearance
    this.previous = this.snapshot()
  }
  private snapshot(): Pose { const { x, y, z, heading, pitch, bank } = this; return { x, y, z, heading, pitch, bank } }

  step(control: Steering, wind: Wind, dt = STEP) {
    this.previous = this.snapshot()
    this.idle = control.held ? 0 : this.idle + dt
    const t = wind.time, angle = wind.angle

    // The player's touch is eased here and the bird's response is eased again below, so nothing ever snaps.
    this.steer += (control.steer - this.steer) * ease(7, dt)
    this.lift += (control.lift - this.lift) * ease(7, dt)
    let bank = this.steer * MAX_BANK, pitch = this.lift * MAX_PITCH

    // Look ahead as well as down, so the bird rises before it reaches a slope.
    const reach = this.speed * LOOK
    const ahead = heightAt(this.x + Math.cos(this.heading) * reach, this.z + Math.sin(this.heading) * reach)
    const sinking = Math.min(0, Math.sin(this.pitch) * this.speed) * SINK
    const clear = this.y + sinking - Math.max(heightAt(this.x, this.z), ahead)

    // Let the wind decide: turn downwind with a slow weave, and drift back to a comfortable height.
    const adrift = smooth(LET_GO, LET_GO + 2, this.idle)
    if (adrift) {
      const off = Math.atan2(Math.sin(angle - this.heading), Math.cos(angle - this.heading))
      const weave = 0.16 * Math.sin(t * 0.21) + 0.09 * Math.sin(t * 0.53)
      const home = HOME + 3 * Math.sin(t * 0.09)
      bank = lerp(bank, clamp(off, -0.4, 0.4) + weave, adrift)
      pitch = lerp(pitch, clamp((home - clear) / 30, -0.2, 0.2), adrift)
    }
    pitch = Math.max(pitch, Math.min(0.45, (SKIM - clear) * CUSHION))
    if (this.clearance > CEILING) pitch = Math.min(pitch, (CEILING - this.clearance) / 60)

    this.bank += (bank - this.bank) * ease(3, dt)
    this.pitch += (pitch - this.pitch) * ease(3, dt)
    this.speed = Math.max(SLOWEST, this.speed + (-G * Math.sin(this.pitch) - 0.3 * (this.speed - CRUISE)) * dt)
    this.heading += G * Math.tan(this.bank) / this.speed * dt

    // The wind carries the bird along, and lifts it where it blows up a hillside.
    const strength = wind.strengthAt(this.x, this.z), wx = Math.cos(angle) * strength, wz = Math.sin(angle) * strength
    const [sx, sz] = slopeAt(this.x, this.z), ridge = Math.max(0, wx * sx + wz * sz)
    const flat = Math.cos(this.pitch) * this.speed
    this.x += (Math.cos(this.heading) * flat + wx) * dt
    this.z += (Math.sin(this.heading) * flat + wz) * dt
    this.y += (Math.sin(this.pitch) * this.speed + ridge) * dt
    const ground = heightAt(this.x, this.z)
    this.y = Math.max(this.y, ground + FLOOR)
    this.clearance = this.y - ground

    // Flap when slow or climbing, and now and then just because.
    const lazy = smooth(1.15, 1.4, Math.sin(t * 0.47) + Math.sin(t * 0.29)) * 0.55
    const effort = Math.max(smooth(12.2, 10, this.speed), smooth(0.07, 0.25, this.pitch), lazy)
    this.tuck += (smooth(0.16, 0.38, -this.pitch) - this.tuck) * ease(3, dt)
    this.flap += (effort * (1 - this.tuck) - this.flap) * ease(3, dt)
    this.beat += (7 + 6 * this.flap) * dt
  }

  /** The pose between the last two steps, for screens that don't refresh at 60 Hz. */
  pose(alpha: number): Pose {
    const pose = this.snapshot()
    for (const k of POSE) pose[k] = lerp(this.previous[k], this[k], alpha)
    return pose
  }
}
