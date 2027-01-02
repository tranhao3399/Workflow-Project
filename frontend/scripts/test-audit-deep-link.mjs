import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const browser = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((path) => path && existsSync(path))
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable.')
const output = fileURLToPath(new URL('../../../outputs/audit-deep-link.png', import.meta.url))
await mkdir(dirname(output), { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-audit-deep-link-'))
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
  await command('Page.navigate', { url: `http://127.0.0.1:${port}/tests/audit-deep-link.html` })
  let result
  let capturedHighlight = false
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const evaluation = await command('Runtime.evaluate', { expression: '({phase: document.getElementById("result")?.dataset.phase, status: document.getElementById("result")?.dataset.result, text: document.getElementById("result")?.textContent})', returnByValue: true })
    result = evaluation.result.value
    if (result?.phase === 'focused' && !capturedHighlight) {
      const frame = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
      await writeFile(output.replace('.png', '-highlight.png'), Buffer.from(frame.data, 'base64'))
      capturedHighlight = true
    }
    if (result?.status === 'passed' || result?.status === 'failed') break
    if (browserErrors.length) throw new Error(browserErrors.join('\n'))
    await pause(100)
  }
  const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  await writeFile(output, Buffer.from(screenshot.data, 'base64'))
  if (result?.status !== 'passed') throw new Error(result?.text ?? 'Browser did not finish the regression.')
  console.log(result.text)
  console.log(`Screenshot: ${output}`)
  await command('Emulation.setDeviceMetricsOverride', { width: 910, height: 512, deviceScaleFactor: 1.5, mobile: false })
  for (const view of ['narrow', 'narrow-collapsed']) {
    await command('Page.navigate', { url: `http://127.0.0.1:${port}/tests/audit-deep-link.html?view=${view}` })
    // Wait for the new document before reading its result marker.
    await waitForAuditResult(view)
    console.log(`Passed audit clipping regression (${view}, 910 × 512 CSS px).`)
  }

  async function waitForAuditResult(view) {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const response = await command('Runtime.evaluate', {
        expression: '({search: location.search, status: document.getElementById("result")?.dataset.result, text: document.getElementById("result")?.textContent})',
        returnByValue: true,
      })
      const current = response.result.value
      if (current?.search.startsWith(`?view=${view}&`) && current.status) {
        if (current.status !== 'passed') throw new Error(current.text)
        return
      }
      if (browserErrors.length) throw new Error(browserErrors.join('\n'))
      await pause(100)
    }
    throw new Error(`Audit clipping regression did not finish (${view}).`)
  }
} finally {
  if (command && socket?.readyState === WebSocket.OPEN) await command('Browser.close').catch(() => undefined)
  socket?.close()
  if (chrome && chrome.exitCode === null) {
    await Promise.race([new Promise((resolve) => chrome.once('exit', resolve)), pause(2000)])
    if (chrome.exitCode === null) chrome.kill()
  }
  await server.close()
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-audit-deep-link-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
