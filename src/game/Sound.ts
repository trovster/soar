import { clamp, lerp, smooth } from '../sim/Noise.ts'

const KEY = 'soar:muted'
const LOUD = 1.2
export function readMuted() { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export function saveMuted(muted: boolean) { try { localStorage.setItem(KEY, muted ? '1' : '0') } catch { /* Storage may be disabled. */ } }

export interface Air {
  speed: number
  /** 0 in a lull to 1 in a full gust. */
  gust: number
  clearance: number
  /** 0 gliding to 1 beating hard, and the beat's phase in radians. */
  flap: number
  beat: number
  /** 0 by day to 1 at dusk. */
  dusk: number
}
const between = (a: number, b: number) => a + Math.random() * (b - a)

/** Wind, wings and birdsong, all synthesised. There are no recordings to download. */
export class Sound {
  readonly ctx: BaseAudioContext
  private master: GainNode
  private world: GainNode
  private song: GainNode
  private pink: AudioBuffer
  private wind: { filter: BiquadFilterNode; gain: GainNode }
  private hush: { filter: BiquadFilterNode; gain: GainNode }
  private grass: { filter: BiquadFilterNode; gain: GainNode }
  private nextSong = 0
  private nextCricket = 0
  private lastBeat = 0

  /** Create this inside the first press: iOS only lets sound start from a touch. */
  constructor(muted = false, ctx: BaseAudioContext = new AudioContext()) {
    this.ctx = ctx
    this.master = ctx.createGain(); this.master.gain.value = muted ? 0 : LOUD
    // Catches the rare moment when a gust, a wing beat and a song all land together.
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -10; limit.ratio.value = 6
    this.master.connect(limit).connect(ctx.destination)
    this.world = ctx.createGain(); this.world.gain.value = 0; this.world.connect(this.master)
    this.world.gain.setTargetAtTime(1, ctx.currentTime, 1.2)
    this.song = ctx.createGain(); this.song.connect(this.world)
    this.echo(this.song, this.world)
    this.pink = this.pinkNoise()
    this.wind = this.layer('lowpass', 300, 0.4)
    this.hush = this.layer('bandpass', 900, 0.7, 0.83)
    this.grass = this.layer('bandpass', 3400, 0.5, 1.31)
    this.nextSong = ctx.currentTime + 1.5
    this.nextCricket = ctx.currentTime + 1
  }

  private layer(type: BiquadFilterType, frequency: number, q: number, rate = 1) {
    const { ctx } = this, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain()
    source.buffer = this.pink; source.loop = true; source.playbackRate.value = rate
    filter.type = type; filter.frequency.value = frequency; filter.Q.value = q; gain.gain.value = 0
    source.connect(filter).connect(gain).connect(this.world)
    source.start(0, Math.random() * 4)
    return { filter, gain }
  }
  /** A short, soft echo puts the birds out in the open instead of inside your head. */
  private echo(from: AudioNode, to: AudioNode) {
    const { ctx } = this, wet = ctx.createGain(), delay = ctx.createDelay(1), back = ctx.createGain(), dull = ctx.createBiquadFilter()
    wet.gain.value = 0.22; delay.delayTime.value = 0.19; back.gain.value = 0.38; dull.type = 'lowpass'; dull.frequency.value = 2600
    from.connect(wet).connect(delay).connect(dull).connect(to)
    dull.connect(back).connect(delay)
  }
  /** Paul Kellet's pink noise filter. */
  private pinkNoise() {
    const { ctx } = this, buffer = ctx.createBuffer(1, ctx.sampleRate * 7, ctx.sampleRate), data = buffer.getChannelData(0)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
    for (let i = 0; i < data.length; i++) {
      const w = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
      b6 = w * 0.115926
    }
    // Blend the end into the start, so the loop has no click.
    const fade = Math.floor(ctx.sampleRate / 4)
    for (let i = 0; i < fade; i++) data[data.length - fade + i] = lerp(data[data.length - fade + i]!, data[i]!, i / fade)
    return buffer
  }

  setMuted(muted: boolean) { this.master.gain.setTargetAtTime(muted ? 0 : LOUD, this.ctx.currentTime, 0.05) }
  /** Stops the clock too, so nothing piles up while the tab is hidden or the game is paused. */
  setActive(active: boolean) {
    if (!(this.ctx instanceof AudioContext)) return
    void (active ? this.ctx.resume() : this.ctx.suspend()).catch(() => {})
  }

  update(air: Air) {
    const t = this.ctx.currentTime, rush = clamp((air.speed - 9) / 18, 0, 1), low = smooth(5, 1.6, air.clearance)
    this.wind.gain.gain.setTargetAtTime(0.1 + 0.16 * air.gust + 0.34 * rush, t, 0.35)
    this.wind.filter.frequency.setTargetAtTime(220 + 260 * air.gust + 900 * rush, t, 0.35)
    this.hush.gain.gain.setTargetAtTime(0.02 + 0.1 * air.gust * (1 - 0.6 * smooth(20, 90, air.clearance)) + 0.05 * rush, t, 0.5)
    this.hush.filter.frequency.setTargetAtTime(700 + 500 * air.gust, t, 0.5)
    this.grass.gain.gain.setTargetAtTime(low * (0.1 + 0.2 * rush), t, 0.12)
    // A whoosh on each downstroke.
    const beat = Math.floor((air.beat - Math.PI / 2) / (Math.PI * 2))
    if (beat !== this.lastBeat && air.flap > 0.12) this.whoosh(air.flap)
    this.lastBeat = beat

    // Songbirds live in the grass, so they fade as you climb. Crickets take over at dusk.
    const near = 1 - 0.9 * smooth(12, 85, air.clearance)
    this.song.gain.setTargetAtTime(near, t, 0.6)
    if (t > this.nextSong) {
      if (Math.random() > air.dusk * 0.92) this.phrase(t + 0.05)
      this.nextSong = t + between(1.4, 6.5)
    }
    if (t > this.nextCricket) {
      if (air.dusk > 0.4) this.cricket(t + 0.05, air.dusk)
      this.nextCricket = t + between(0.9, 2.6)
    }
  }

  private whoosh(strength: number) {
    const { ctx } = this, t = ctx.currentTime, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain()
    source.buffer = this.pink; filter.type = 'bandpass'; filter.Q.value = 0.9
    filter.frequency.setValueAtTime(260, t); filter.frequency.linearRampToValueAtTime(620, t + 0.09); filter.frequency.linearRampToValueAtTime(220, t + 0.3)
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.34 * strength, t + 0.08); gain.gain.linearRampToValueAtTime(0, t + 0.3)
    source.connect(filter).connect(gain).connect(this.world)
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect() }
    source.start(t, Math.random() * 6); source.stop(t + 0.32)
  }

  /** One sliding whistle. */
  private note(to: AudioNode, t: number, from: number, end: number, length: number, level: number, type: OscillatorType = 'sine') {
    const osc = this.ctx.createOscillator(), gain = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(from, t); osc.frequency.exponentialRampToValueAtTime(end, t + length)
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(level, t + Math.min(0.02, length * 0.3)); gain.gain.linearRampToValueAtTime(0, t + length)
    osc.connect(gain).connect(to)
    osc.onended = () => { osc.disconnect(); gain.disconnect() }
    osc.start(t); osc.stop(t + length + 0.01)
  }
  /** Somewhere to sing from: a side, and a distance that softens the sound. */
  private perch(level: number, until: number) {
    const { ctx } = this, pan = ctx.createStereoPanner(), far = ctx.createBiquadFilter(), gain = ctx.createGain(), away = Math.random()
    pan.pan.value = between(-0.85, 0.85); far.type = 'lowpass'; far.frequency.value = lerp(8000, 3200, away); gain.gain.value = level * lerp(1, 0.3, away)
    far.connect(gain).connect(pan).connect(this.song)
    setTimeout(() => { far.disconnect(); gain.disconnect(); pan.disconnect() }, Math.max(0, until - ctx.currentTime) * 1000 + 500)
    return far
  }
  private phrase(t: number) {
    const kind = Math.random(), pitch = between(0.86, 1.16)
    if (kind < 0.34) {
      // A skylark: a long, bubbling run of tiny notes.
      const notes = Math.floor(between(12, 28)), perch = this.perch(0.05, t + notes * 0.1)
      let at = t, f = 3400 * pitch
      for (let i = 0; i < notes; i++) {
        f = clamp(f * between(0.86, 1.17), 2500, 5200)
        const length = between(0.035, 0.075)
        this.note(perch, at, f, f * between(0.8, 1.25), length, between(0.5, 1))
        at += length + between(0.012, 0.045)
      }
    } else if (kind < 0.7) {
      // Two or three slow whistles, falling at the end.
      const perch = this.perch(0.06, t + 1.5), f = 2700 * pitch
      this.note(perch, t, f * 1.04, f * 1.12, 0.17, 0.8)
      this.note(perch, t + 0.23, f * 1.2, f * 0.92, 0.3, 1)
      if (Math.random() < 0.5) this.note(perch, t + 0.64, f * 0.98, f * 0.86, 0.34, 0.7)
    } else {
      // A few quick chirps.
      const count = Math.floor(between(2, 6)), perch = this.perch(0.055, t + count * 0.2), gap = between(0.11, 0.17), f = 3900 * pitch
      for (let i = 0; i < count; i++) this.note(perch, t + i * gap, f * 1.25, f * 0.8, 0.055, between(0.6, 1), 'triangle')
    }
  }
  private cricket(t: number, level: number) {
    const pulses = Math.floor(between(3, 5)), perch = this.perch(0.022 * level, t + 0.4), f = between(3700, 4300)
    for (let i = 0; i < pulses; i++) this.note(perch, t + i * 0.052, f, f * 0.99, 0.034, 1)
  }
  dispose() { if (this.ctx instanceof AudioContext) void this.ctx.close() }
}
