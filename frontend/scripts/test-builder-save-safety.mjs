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
const scale = Number(process.argv.find((argument) => argument.startsWith('--scale='))?.split('=')[1] ?? 1)
if (![1, 1.25, 1.5].includes(scale)) throw new Error('Use --scale=1, 1.25 or 1.5.')
if (dragVisualsOnly && !viewportMatch) {
  // Chrome's intercepted native drag state belongs to its tab. Use a fresh
  // browser per screen to avoid carrying that state into the next navigation.
  for (const screen of ['1366x768', '1536x864', '1920x1080']) {
    for (const factor of [1, 1.25, 1.5]) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--drag-visuals', `--viewport=${screen}`, `--scale=${factor}`], { stdio: 'inherit' })
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', resolve)
      })
      if (code !== 0) throw new Error(`Chrome drag regression failed for ${screen} at ${factor * 100}%.`)
    }
  }
  process.exit(0)
}
const viewport = viewportMatch
  ? { width: Number(viewportMatch[1]), height: Number(viewportMatch[2]) }
  : inspectorScrollOnly || builderUiOnly || sectionDividersOnly || dragVisualsOnly ? { width: 1440, height: 900 } : undefined
const outputName = scopeStep ? `workflow-two-position-scopes/${scopeStep}-${viewportArgument?.split('=')[1] ?? 'default'}.png`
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
  let interceptedDrag
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    if (message.method === 'Input.dragIntercepted') interceptedDrag = message.params.data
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
  if (viewport) await command('Emulation.setDeviceMetricsOverride', { width: Math.floor(viewport.width / scale), height: Math.floor(viewport.height / scale), deviceScaleFactor: scale, mobile: false })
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
      query = `?scenario=${dragVisualsOnly ? 'drag-visuals' : tableConfigLayoutOnly ? 'table-config-layout' : 'workflow-info'}&screen=${width}x${height}&scale=${scale}`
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
    if (dragVisualsOnly) {
      const evaluate = async (expression) => (await command('Runtime.evaluate', { expression, returnByValue: true })).result.value
      const points = await evaluate(`(() => {
        const cards = document.querySelectorAll('.form-builder-canvas-field')
        const source = cards[1].getBoundingClientRect()
        const target = cards[0].getBoundingClientRect()
        return {
          source: { x: Math.round(source.left + source.width * .5), y: Math.round(source.top + source.height * .4) },
          row: { x: Math.round(target.left + target.width * .5), y: Math.round(target.top + target.height * .15) },
          side: { x: Math.round(target.left + target.width * .86), y: Math.round(target.top + target.height * .5) },
        }
      })()`)
      await evaluate('globalThis.IS_REACT_ACT_ENVIRONMENT = false')
      await command('Input.setInterceptDrags', { enabled: true })
      interceptedDrag = undefined
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...points.source })
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...points.source })
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: points.source.x + 16, y: points.source.y - 5 })
      for (let attempt = 0; attempt < 40 && !interceptedDrag; attempt += 1) await pause(50)
      if (!interceptedDrag) throw new Error(`Chrome did not start a mouse drag at ${JSON.stringify(points.source)}`)
      await command('Input.dispatchDragEvent', { type: 'dragEnter', data: interceptedDrag, ...points.row })
      const evidenceDir = join(dirname(output), 'builder-drop-indicator')
      await mkdir(evidenceDir, { recursive: true })
      const size = { ...viewport, scale }
      for (const position of ['row', 'side']) {
        await command('Input.dispatchDragEvent', { type: 'dragOver', data: interceptedDrag, ...points[position] })
        await pause(100)
        const visual = await evaluate(`(() => {
          const lines = document.querySelectorAll('.form-builder-drop-indicator')
          const preview = document.querySelector('.form-builder-drag-preview')
          const line = lines[0]?.getBoundingClientRect()
          const style = preview && getComputedStyle(preview)
          return { count: lines.length, line: line?.toJSON(), background: style?.backgroundColor,
            opacity: style?.opacity, overLine: !!line && Number(style?.zIndex) > Number(getComputedStyle(lines[0]).zIndex),
            height: innerHeight, dragging: !!document.querySelector('[data-dragging]') }
        })()`)
        const thickness = position === 'row' ? visual.line?.height : visual.line?.width
        if (visual.count !== 1 || thickness !== 2 || visual.background !== 'rgb(255, 255, 255)' ||
          visual.opacity !== '1' || !visual.overLine || !visual.dragging || visual.line.top < 0 ||
          visual.line.bottom > visual.height) {
          throw new Error(`Invalid active drag visuals for ${position} at ${JSON.stringify(size)}: ${JSON.stringify(visual)}`)
        }
        const path = join(evidenceDir, `${size.width}x${size.height}-${Math.round(size.scale * 100)}-${position}.png`)
        const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
        await writeFile(path, Buffer.from(screenshot.data, 'base64'))
        console.log(`Active drag screenshot: ${path}`)
      }
      await command('Input.dispatchDragEvent', { type: 'drop', data: interceptedDrag, ...points.side })
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...points.side })
      await pause(150)
      if (await evaluate("!!document.querySelector('[data-dragging], .form-builder-drop-indicator, .form-builder-drag-preview')")) {
        throw new Error('Drop left drag visuals in the builder.')
      }
      await command('Input.setInterceptDrags', { enabled: false })
    }
    if (builderLayout && mode.width === 1366 && mode.scale === 1 && (!scenario.mode || scenario.mode === 'draft')) {
      const evidenceDir = join(dirname(output), 'builder-layout')
      await mkdir(evidenceDir, { recursive: true })
      const path = join(evidenceDir, `${scenario.name}-${beforeLayout ? 'before' : 'after'}.png`)
      const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      await writeFile(path, Buffer.from(screenshot.data, 'base64'))
      console.log(`Screenshot: ${path}`)
    }
  }
  if (!builderLayout && !dragVisualsOnly) {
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
