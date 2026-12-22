// Regenerates the brand artwork from the running game: node scripts/artwork.mjs [URL]  (npm run artwork). See docs/artwork.md.
// Needs `npm run dev` running (default http://127.0.0.1:5173/) and Playwright's headless Chromium or Chrome.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const URL_ = process.argv[2] ?? process.env.ARTWORK_URL ?? 'http://127.0.0.1:5173/'
const cache = join(homedir(), 'Library/Caches/ms-playwright')
const BIN = [process.env.CHROME_BIN, ...(existsSync(cache) ? readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).map(d => join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')) : []), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p))
if (!BIN) throw new Error('No Chrome found: set CHROME_BIN')
const profile = mkdtempSync(join(tmpdir(), 'artwork-')), portFile = join(profile, 'DevToolsActivePort')
const chrome = spawn(BIN, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', 'about:blank'], { stdio: 'ignore' })
const sleep = ms => new Promise(r => setTimeout(r, ms))

try {
  for (let t = 0; !existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n'); t++) {
    if (t > 100) throw new Error('Chrome did not start')
    await sleep(100)
  }
  const port = readFileSync(portFile, 'utf8').split('\n')[0]
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0
  const pending = new Map()
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data), call = pending.get(msg.id)
    if (!call) return
    pending.delete(msg.id); msg.error ? call.rej(new Error(msg.error.message)) : call.res(msg.result)
  }
  const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })) })
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const open = async (url, width, height, scale = 1, transparent = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
    await send('Emulation.setDefaultBackgroundColorOverride', transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {})
    await send('Page.navigate', { url })
    await sleep(500)
  }
  const shot = async (file, options = {}) => {
    writeFileSync(join(ROOT, file), Buffer.from((await send('Page.captureScreenshot', { format: 'png', ...options })).data, 'base64'))
    console.log(file)
  }
  const waitForGame = async () => {
    for (let t = 0; !(await run(`!!window.game && !!document.querySelector('.ready') && document.fonts.status === 'loaded'`)); t++) {
      if (t > 150) throw new Error(`The game did not load from ${URL_} (it must be the dev server)`)
      await sleep(100)
    }
  }
  await send('Page.enable')

  // 1. Icons, square and full-bleed: iOS and Android cut their own corners.
  const icon = readFileSync(join(ROOT, 'brand/icon.svg'), 'utf8')
  for (const [name, size] of [['favicon-32', 32], ['apple-touch-icon', 180], ['icon-192', 192], ['icon-512', 512]]) {
    await open('data:text/html;base64,' + Buffer.from(`<body style="margin:0">${icon.replace('<svg ', '<svg style="display:block;width:100vw" ')}`).toString('base64'), size, size)
    await shot(`public/assets/ui/${name}.png`)
  }

  // 2. The logo: the real title lettering at its largest size (260 px), on a transparent background.
  await open(URL_ + '?seed=1', 1400, 1000, 2, true)
  await waitForGame()
  const clip = await run(`(() => {
    game.renderer.setAnimationLoop(null)
    document.querySelectorAll('canvas, .title > :not(.logo), .buttons').forEach(e => e.style.visibility = 'hidden')
    for (const e of [document.documentElement, document.querySelector('.title')]) e.style.background = 'none'
    const r = document.querySelector('.logo').getBoundingClientRect(), pad = 30
    return { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2, scale: 1 }
  })()`)
  await sleep(200)
  await shot('brand/logo.png', { clip })

  // 3. The social card: the title over a fixed moment of a fixed flight, so it comes out the same every time.
  await open(URL_ + '?seed=1&time=golden', 1200, 630, 2)
  await waitForGame()
  await run(`(() => {
    game.renderer.setAnimationLoop(null)
    document.querySelectorAll('#start, .hint, .buttons').forEach(e => e.style.display = 'none')
    document.querySelector('.title').style.background = 'none'
    const still = { steer: 0, lift: 0, held: false }
    while (game.wind.time < 1.2) { game.wind.step(1 / 60); game.flight.step(still, game.wind); game.draw(game.flight.pose(1), 1 / 60) }
  })()`)
  await sleep(300)
  await shot('public/assets/img/og-image.jpg', { format: 'jpeg', quality: 86, clip: { x: 0, y: 0, width: 1200, height: 630, scale: 0.5 } })
  ws.close()
} finally {
  chrome.kill('SIGKILL')
  rmSync(profile, { recursive: true, force: true, maxRetries: 4 })
}
