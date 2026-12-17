import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const browser = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((path) => path && existsSync(path))
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable.')
const output = fileURLToPath(new URL('../../../outputs/session-history-safety.png', import.meta.url))
await mkdir(dirname(output), { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-session-history-regression-'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let chrome
let socket
let command
let generation = 0
let revoked = false
let calls = 0
let concurrent = 0
let maxConcurrent = 0
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/test-api') },
  server: { host: '127.0.0.1', port: 0, open: false },
  plugins: [{ name: 'refresh-cookie-regression', configureServer(vite) {
    vite.middlewares.use((request, response, next) => {
      const path = request.url?.split('?')[0]
      const json = (body, status = 200) => {
        response.statusCode = status
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify(body))
      }
      const setCookie = () => response.setHeader('Set-Cookie', `regression-refresh=r${generation}; HttpOnly; SameSite=Lax; Path=/test-api`)
      if (path === '/test-api/reset-session') {
        generation = 0; revoked = false; calls = 0; concurrent = 0; maxConcurrent = 0
        setCookie()
        json({ ok: true })
      } else if (path === '/test-api/session-state') {
        json({ revoked, calls, maxConcurrent })
      } else if (path === '/test-api/auth/refresh') {
        const captured = request.headers.cookie?.split(';').map((value) => value.trim()).find((value) => value.startsWith('regression-refresh='))?.split('=')[1]
        calls += 1
        concurrent += 1
        maxConcurrent = Math.max(maxConcurrent, concurrent)
        setTimeout(() => {
          concurrent -= 1
          if (revoked || captured !== `r${generation}`) {
            revoked = true
            json({ message: 'Session revoked after stale refresh' }, 401)
            return
          }
          generation += 1
          setCookie()
          json({ data: {
            accessToken: `access-${generation}`, accessTokenExpiresAt: new Date(Date.now() + 60000).toISOString(),
            sessionExpiresAt: new Date(Date.now() + 3600000).toISOString(), user: { id: 'regression-user' },
          } })
        }, 50)
      } else next()
    })
  } }],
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
  await command('Page.navigate', { url: `http://127.0.0.1:${port}/tests/session-history-safety.html` })
  let result
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const evaluation = await command('Runtime.evaluate', { expression: '({status: document.getElementById("result")?.dataset.result, text: document.getElementById("result")?.textContent})', returnByValue: true })
    result = evaluation.result.value
    if (result?.status === 'passed' || result?.status === 'failed') break
    if (browserErrors.length) throw new Error(browserErrors.join('\n'))
    await pause(100)
  }
  const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  await writeFile(output, Buffer.from(screenshot.data, 'base64'))
  if (result?.status !== 'passed') throw new Error(result?.text ?? 'Browser did not finish the regression.')
  console.log(result.text)
  console.log(`Screenshot: ${output}`)
} finally {
  if (command && socket?.readyState === WebSocket.OPEN) await command('Browser.close').catch(() => undefined)
  socket?.close()
  if (chrome && chrome.exitCode === null) {
    await Promise.race([new Promise((resolve) => chrome.once('exit', resolve)), pause(2000)])
    if (chrome.exitCode === null) chrome.kill()
  }
  await server.close()
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-session-history-regression-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
