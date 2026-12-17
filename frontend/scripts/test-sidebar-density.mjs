import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const browser = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((path) => path && existsSync(path))
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable.')
const output = fileURLToPath(new URL('../../../outputs/sidebar-density/', import.meta.url))
await mkdir(output, { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-sidebar-density-'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 0, open: false } })
let chrome
let socket
let command
const results = []

try {
  await server.listen()
  chrome = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { windowsHide: true, stdio: 'ignore' })
  let debugPort
  for (let attempt = 0; attempt < 100 && !debugPort; attempt += 1) {
    try { debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0] } catch { await pause(100) }
  }
  if (!debugPort) throw new Error('Chrome did not open its debugging endpoint.')
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
  socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  const pending = new Map()
  const errors = []
  let nextId = 0
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  })
  command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome command timed out: ${method}`)) }, 10000)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => (await command('Runtime.evaluate', { expression, returnByValue: true })).result.value
  await command('Runtime.enable')
  await command('Page.enable')
  const scenarios = []
  for (const [screenWidth, screenHeight] of [[1366, 768], [1920, 1080], [2560, 1440]]) {
    for (const scale of [1, 1.25, 1.5]) {
      for (const zoom of [0.8, 1, 1.25, 1.5]) {
        // Model desktop scaling + browser zoom through the resulting CSS viewport
        // and DPR. This does not modify the host machine's Windows display settings.
        scenarios.push({ screenWidth, screenHeight, scale, zoom,
          width: Math.floor(screenWidth / scale / zoom),
          height: Math.max(240, Math.floor((screenHeight / scale - 110) / zoom)),
          dpr: scale * zoom,
        })
      }
    }
  }
  for (const [index, scenario] of scenarios.entries()) {
    const { width, height, dpr, screenWidth, screenHeight, scale, zoom } = scenario
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false })
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 20, y: 20 })
    const interactions = screenWidth === 1366 && zoom === 1 && scale !== 1
    if (index === 0) await command('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/tests/sidebar-density.html` })
    else await evaluate(`window.dispatchEvent(new CustomEvent('sidebar:verify', { detail: { interactions: ${interactions} } }))`)
    let result
    for (let attempt = 0; attempt < 300; attempt += 1) {
      result = await evaluate('({ status: document.getElementById("result")?.dataset.result, text: document.getElementById("result")?.textContent })')
      if (result?.status === 'passed' || result?.status === 'failed') break
      if (errors.length) throw new Error(errors.join('\n'))
      await pause(50)
    }
    const snapshot = (suffix) => command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }).then((image) => writeFile(join(output, `${screenWidth}x${screenHeight}-scale-${scale}-zoom-${zoom}${suffix}.png`), Buffer.from(image.data, 'base64')))
    if (result?.status !== 'passed') {
      await snapshot('-failed')
      throw new Error(JSON.stringify(scenario) + '\n' + (result?.text ?? 'Timed out'))
    }
    if (width > 760) {
      const geometry = await evaluate('(() => { const nav = document.querySelector(".sidebar nav"); const b = nav.querySelector("button").getBoundingClientRect(); const n = nav.getBoundingClientRect(); return { x: b.x, width: b.width, targetX: n.right - 2, targetY: n.top + n.height / 2 }; })()')
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geometry.targetX, y: geometry.targetY })
      const hovered = await evaluate('(() => { const nav = document.querySelector(".sidebar nav"); const b = nav.querySelector("button").getBoundingClientRect(); return { x: b.x, width: b.width, thumb: getComputedStyle(nav, "::-webkit-scrollbar-thumb").backgroundColor }; })()')
      if (hovered.thumb === 'rgba(0, 0, 0, 0)' || Math.abs(hovered.x - geometry.x) > 0.1 || Math.abs(hovered.width - geometry.width) > 0.1) throw new Error('Hover hides the scrollbar or shifts menu geometry: ' + JSON.stringify(scenario))
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width - 20, y: 20 })
    }
    if (zoom === 1 && screenWidth !== 2560) await snapshot('')
    results.push({ ...scenario, status: 'passed', interactions, message: result.text })
    console.log(`PASS ${screenWidth}x${screenHeight}, scale ${scale * 100}%, zoom ${zoom * 100}% => CSS ${width}x${height}, DPR ${dpr}`)
  }
  // Keep the same DOM and collapsed state while moving between simulated displays.
  // The remaining controls are driven by the browser, outside React act().
  await evaluate('globalThis.IS_REACT_ACT_ENVIRONMENT = false; document.querySelector(".sidebar").dataset.displayTransition = "persistent"')
  const displaySteps = [
    { name: 'external-100', width: 1920, height: 970, dpr: 1 },
    { name: 'laptop-125', width: 1092, height: 504, dpr: 1.25 },
    { name: 'external-return', width: 1920, height: 970, dpr: 1 },
    { name: 'laptop-150', width: 910, height: 402, dpr: 1.5 },
    { name: 'external-return-again', width: 1920, height: 970, dpr: 1 },
    { name: 'tall-unchanged-higher-dpi', width: 1920, height: 970, dpr: 1.5 },
    { name: 'boundary-799', width: 1280, height: 799, dpr: 1.25 },
    { name: 'boundary-800', width: 1280, height: 800, dpr: 1.25 },
    { name: 'boundary-801', width: 1280, height: 801, dpr: 1.25 },
    { name: 'tall-high-dpi', width: 1280, height: 900, dpr: 2.25 },
  ]
  const transitions = []
  for (const collapsed of [false, true]) {
    const current = await evaluate('document.querySelector(".sidebar").classList.contains("is-collapsed")')
    if (current !== collapsed) {
      await evaluate('document.querySelector(".sidebar-collapse-toggle").click()')
      await pause(260)
    }
    for (const step of displaySteps) {
      await command('Emulation.setDeviceMetricsOverride', { width: step.width, height: step.height, deviceScaleFactor: step.dpr, mobile: false })
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: step.width - 20, y: 20 })
      await evaluate('window.scrollTo(0, 0)')
      await pause(280)
      const before = await evaluate(`(${((expected) => {
        const sidebar = document.querySelector('.sidebar')
        const nav = sidebar.querySelector('nav')
        const button = nav.querySelector('.nav-item')
        const brand = sidebar.querySelector('.sidebar-brand')
        const assert = (condition, message) => { if (!condition) throw new Error(message) }
        assert(sidebar.dataset.displayTransition === 'persistent', 'Sidebar remounted during a display transition')
        assert(sidebar.classList.contains('is-collapsed') === expected.collapsed, 'Display transition lost collapsed state')
        assert(Math.abs(devicePixelRatio - expected.dpr) < 0.01, 'DPR emulation was not applied')
        assert(getComputedStyle(button).minHeight === '39px', 'Changing displays must not shrink the menu')
        assert(getComputedStyle(sidebar).paddingTop === '24px', 'Changing displays must not change sidebar padding')
        assert(getComputedStyle(brand).minHeight === (expected.collapsed ? '62px' : '68px'), 'Changing displays must not resize the logo area')
        assert(getComputedStyle(button).fontSize === '14px' && button.querySelector('svg').getBoundingClientRect().width === 16, 'Display transition changed font or icon size')
        const top = brand.getBoundingClientRect().top
        nav.scrollTop = nav.scrollHeight
        return { top }
      }).toString()})(${JSON.stringify({ ...step, collapsed })})`)
      if (!before) throw new Error('Display transition failed: ' + JSON.stringify(step) + '\n' + errors.join('\n'))
      await pause(60)
      const after = await evaluate(`(${((brandTop) => {
        const sidebar = document.querySelector('.sidebar')
        const nav = sidebar.querySelector('nav')
        const brand = sidebar.querySelector('.sidebar-brand')
        const last = nav.querySelector('button:last-child').getBoundingClientRect()
        const menu = nav.getBoundingClientRect()
        const toggle = sidebar.querySelector('.sidebar-collapse-toggle')
        const t = toggle.getBoundingClientRect()
        const target = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)
        return Math.abs(brand.getBoundingClientRect().top - brandTop) < 0.5
          && last.bottom <= menu.bottom + 1 && last.top >= menu.top - 1
          && last.bottom <= innerHeight + 1 && (target === toggle || toggle.contains(target))
      }).toString()})(${before.top})`)
      if (!after) throw new Error('Logo, toggle or final menu item was lost after display transition: ' + JSON.stringify(step))
      transitions.push({ ...step, collapsed, layout: 'original', status: 'passed' })
      console.log(`PASS display transition ${step.name}, collapsed=${collapsed}, layout=original`)
    }
  }
  await writeFile(join(output, 'results.json'), JSON.stringify({ mode: 'CSS viewport/DPR emulation, not native Windows settings', layout: 'original sizes at every desktop viewport height', scenarios: results, displayTransitions: transitions }, null, 2))
  console.log(`Passed ${results.length} sidebar viewport/DPR scenarios and ${transitions.length} display transitions. Evidence: ${output}`)
} finally {
  if (command && socket?.readyState === WebSocket.OPEN) await command('Browser.close').catch(() => undefined)
  socket?.close()
  if (chrome && chrome.exitCode === null) {
    await Promise.race([new Promise((resolve) => chrome.once('exit', resolve)), pause(2000)])
    if (chrome.exitCode === null) chrome.kill()
  }
  await server.close()
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-sidebar-density-'))) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
