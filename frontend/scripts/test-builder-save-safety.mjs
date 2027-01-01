import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const browser = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((path) => path && existsSync(path))
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable.')
const inspectorScrollOnly = process.argv.includes('--properties-scroll')
const builderUiOnly = process.argv.includes('--builder-ui')
const sectionDividersOnly = process.argv.includes('--section-dividers')
const dragVisualsOnly = process.argv.includes('--drag-visuals')
const workflowInfoOnly = process.argv.includes('--workflow-info')
const tableConfigLayoutOnly = process.argv.includes('--table-config-layout')
const builderLayout = process.argv.includes('--builder-layout')
const beforeLayout = process.argv.includes('--before')
const scopeStep = process.argv.find((argument) => argument.startsWith('--scope-step='))?.split('=')[1]
const viewportArgument = process.argv.find((argument) => argument.startsWith('--viewport='))
const viewportMatch = viewportArgument?.match(/^--viewport=(\d+)x(\d+)$/)
if (viewportArgument && !viewportMatch) throw new Error('Use --viewport=WIDTHxHEIGHT.')
const viewport = viewportMatch
  ? { width: Number(viewportMatch[1]), height: Number(viewportMatch[2]) }
  : inspectorScrollOnly || builderUiOnly || sectionDividersOnly || dragVisualsOnly ? { width: 1440, height: 900 } : undefined
const outputName = scopeStep ? `workflow-position-scopes/${scopeStep}-${viewportArgument?.split('=')[1] ?? 'default'}.png`
  : tableConfigLayoutOnly ? 'form-table-config-responsive.png' : workflowInfoOnly ? 'workflow-info-responsive.png' : dragVisualsOnly ? `builder-drag-visuals-${viewport.width}x${viewport.height}.png` : sectionDividersOnly ? `form-section-dividers-${viewport.width}x${viewport.height}.png` : builderUiOnly ? `builder-ui-${viewport.width}x${viewport.height}.png` : inspectorScrollOnly ? `builder-properties-${viewport.width}x${viewport.height}.png` : 'builder-save-safety.png'
const output = fileURLToPath(new URL(`../../../outputs/${outputName}`, import.meta.url))
await mkdir(dirname(output), { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-builder-save-safety-'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let chrome
let socket
let command
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0, open: false },
})
try {
  await server.listen()
  const port = server.httpServer.address().port
  // Use real time: Web Locks and cookie rotation cross browser processes and must
  // not be skipped by Chrome's dump-dom virtual-time budget.
  chrome = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', '--window-size=1440,1600', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' })
  let debugPort
  for (let attempt = 0; attempt < 100 && !debugPort; attempt += 1) {
    try { debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0] } catch { await pause(100) }
  }
  if (!debugPort) throw new Error('Chrome did not open its local debugging endpoint.')
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
  socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  const pending = new Map()
  let nextId = 0
  const browserErrors = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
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
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Emulation.setFocusEmulationEnabled', { enabled: true })
  if (viewport) await command('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false })
  const scenarioQuery = dragVisualsOnly ? '?scenario=drag-visuals' : sectionDividersOnly ? '?scenario=section-dividers' : builderUiOnly ? '?scenario=builder-ui' : inspectorScrollOnly ? '?scenario=properties-scroll' : process.argv.includes('--table-format') ? '?scenario=table-format' : ''
  const matrices = workflowInfoOnly || tableConfigLayoutOnly || builderLayout
    ? [[1366, 768], [1536, 864], [1920, 1080]].flatMap(([width, height]) => [1, 1.25, 1.5].map((scale) => ({ width, height, scale })))
    : [null]
  const scenarios = builderLayout
    ? [{ name: 'attachment-layout' }, ...['draft', 'create', 'published'].map((mode) => ({ name: 'workflow-card-layout', mode }))]
    : [null]
  for (const { mode, scenario } of matrices.flatMap((mode) => scenarios.map((scenario) => ({ mode, scenario })))) {
    if (builderLayout && beforeLayout && (mode.width !== 1366 || mode.scale !== 1 || scenario.mode === 'published' || scenario.mode === 'create')) continue
    let query = scenarioQuery
    if (scopeStep) query = `?scopeStep=${scopeStep}`
    if (mode) {
      const { width, height, scale } = mode
      await command('Emulation.setDeviceMetricsOverride', { width: Math.floor(width / scale), height: Math.floor(height / scale), deviceScaleFactor: scale, mobile: false })
      query = `?scenario=${tableConfigLayoutOnly ? 'table-config-layout' : 'workflow-info'}&screen=${width}x${height}&scale=${scale}`
      if (scenario) {
        const params = new URLSearchParams({ scenario: scenario.name, screen: `${width}x${height}`, scale: String(scale) })
        if (scenario.mode) params.set('mode', scenario.mode)
        if (beforeLayout) params.set('before', 'true')
        query = `?${params}`
      }
    }
    await command('Page.navigate', { url: `http://127.0.0.1:${port}/tests/builder-save-safety.html${query}` })
    let result
    const handledHoverPhases = new Set()
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const evaluation = await command('Runtime.evaluate', { expression: '({phase: document.getElementById("result")?.dataset.phase, status: document.getElementById("result")?.dataset.result, text: document.getElementById("result")?.textContent})', returnByValue: true })
      result = evaluation.result.value
      if (result?.phase?.startsWith('builder-ui-hover-') && !handledHoverPhases.has(result.phase)) {
        handledHoverPhases.add(result.phase)
        const target = await command('Runtime.evaluate', { expression: '(() => { const rect = document.querySelector("[data-builder-ui-hover]").getBoundingClientRect(); return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2} })()', returnByValue: true })
        await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target.result.value })
        await command('Runtime.evaluate', { expression: "window.dispatchEvent(new Event('builder-ui:hovered'))" })
      }
      if (result?.status === 'passed' || result?.status === 'failed') break
      if (browserErrors.length) throw new Error(browserErrors.join('\n'))
      await pause(100)
    }
    if (result?.status !== 'passed') throw new Error(result?.text ?? 'Browser did not finish the regression.')
    console.log(result.text)
    if (builderLayout && mode.width === 1366 && mode.scale === 1 && (!scenario.mode || scenario.mode === 'draft')) {
      const evidenceDir = join(dirname(output), 'builder-layout')
      await mkdir(evidenceDir, { recursive: true })
      const path = join(evidenceDir, `${scenario.name}-${beforeLayout ? 'before' : 'after'}.png`)
      const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      await writeFile(path, Buffer.from(screenshot.data, 'base64'))
      console.log(`Screenshot: ${path}`)
    }
  }
  if (!builderLayout) {
    const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
    await writeFile(output, Buffer.from(screenshot.data, 'base64'))
    console.log(`Screenshot: ${output}`)
  }
} finally {
  if (command && socket?.readyState === WebSocket.OPEN) await command('Browser.close').catch(() => undefined)
  socket?.close()
  if (chrome && chrome.exitCode === null) {
    await Promise.race([new Promise((resolve) => chrome.once('exit', resolve)), pause(2000)])
    if (chrome.exitCode === null) chrome.kill()
  }
  await server.close()
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-builder-save-safety-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
