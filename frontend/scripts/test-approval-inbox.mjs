import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const browser = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path))
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable.')
const outputDir = fileURLToPath(new URL('../../../outputs/', import.meta.url))
await mkdir(outputDir, { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-approval-inbox-'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 0, open: false } })
let chrome
let socket
try {
  await server.listen()
  chrome = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { windowsHide: true, stdio: 'ignore' })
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
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  })
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome command timed out: ${method}`)) }, 10000)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
  await command('Page.enable')
  await command('Runtime.enable')
  const results = []
  const requestedWidths = process.argv.slice(2).map(Number)
  for (const width of requestedWidths.length ? requestedWidths : [1024, 1366, 1440, 1920]) {
    for (const scope of ['pending', 'processed']) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: 1050, deviceScaleFactor: 1, mobile: false })
      await command('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/tests/approval-inbox.html?width=${width}&view=${scope}` })
      let result
      for (let attempt = 0; attempt < 450; attempt += 1) {
        const evaluation = await command('Runtime.evaluate', { expression: '({status: document.getElementById("result")?.dataset.result, text: document.getElementById("result")?.textContent})', returnByValue: true })
        result = evaluation.result.value
        if (result?.status === 'failed' || result?.status === 'passed') break
        await pause(100)
      }
      const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      await writeFile(join(outputDir, `approval-inbox-${scope === 'pending' ? 'pending-' : ''}${width}.png`), Buffer.from(screenshot.data, 'base64'))
      if (result?.status !== 'passed') throw new Error(`Viewport ${width}: ${result?.text ?? 'Browser did not finish'}`)
      results.push(JSON.parse(result.text))
      console.log(`Passed approval inbox regression (${scope}) at ${width}px`)
    }
  }
  await writeFile(join(outputDir, 'approval-inbox-browser-results.json'), JSON.stringify(results, null, 2))
  await command('Browser.close').catch(() => undefined)
} finally {
  socket?.close()
  if (chrome && chrome.exitCode === null) chrome.kill()
  await server.close()
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-approval-inbox-'))) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
