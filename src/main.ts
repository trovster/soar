import './style.css'
import { Game } from './game/Game.ts'
import { TIMES } from './game/Palette.ts'
import type { Time } from './game/Palette.ts'

// iOS home-screen apps under the translucent status bar can lay out one status bar short of the screen, leaving a strip at the
// bottom, and report it inconsistently. A full-screen app is the size of the screen, so when the window is full width, size the
// game from the screen (--app-h) instead of the viewport.
if ((navigator as Navigator & { standalone?: boolean }).standalone) {
  const root = document.documentElement
  root.classList.add('standalone')
  const fit = () => {
    const short = Math.min(screen.width, screen.height), long = Math.max(screen.width, screen.height), w = root.clientWidth
    root.style.setProperty('--app-h', w === short ? `${long}px` : w === long ? `${short}px` : '100%')
  }
  new ResizeObserver(fit).observe(root)
  addEventListener('load', fit)
}

// ?seed=7 picks where you start, ?time=dusk holds the time of day, ?height=80 sets the starting height and ?stats shows the numbers.
const params = new URLSearchParams(location.search), app = document.getElementById('app')!
const number = (key: string) => { const v = params.get(key); return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined }
const height = number('height')
try {
  const game = new Game(app, {
    seed: number('seed') ?? Math.floor(Math.random() * 2 ** 32),
    time: TIMES.find(t => t === params.get('time')) as Time | undefined,
    height: height === undefined ? undefined : Math.min(120, Math.max(2, height)),
    stats: params.has('stats'),
  })
  if (import.meta.env.DEV) Object.assign(window, { game })
  if (import.meta.hot) import.meta.hot.dispose(() => game.dispose())
} catch (error) {
  app.dataset.state = 'failed'
  document.getElementById('prompt')!.textContent = 'Soar needs WebGL. Turn on graphics acceleration and reload to fly.'
  console.error(error)
}

// Offline: sw.js (emitted by the build) precaches the whole game. Needs https or localhost.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
