import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const candidates = [
  process.env.BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]
const browser = candidates.find((candidate) => candidate && existsSync(candidate))
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable to run the upload regression.')
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-upload-regression-'))
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0, open: false },
})
try {
  await server.listen()
  const address = server.httpServer.address()
  const url = `http://127.0.0.1:${address.port}/tests/dynamic-form-upload.html`
  const { stdout } = await promisify(execFile)(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, '--dump-dom', '--virtual-time-budget=15000', url,
  ], { windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024 })
  if (!stdout.includes('data-result="passed"')) {
    throw new Error(stdout.match(/<pre id="result"[^>]*>([\s\S]*?)<\/pre>/)?.[1] ?? 'Browser did not finish the upload regression.')
  }
  console.log('Passed browser regressions: concurrent edits; request switch; pending upload validation; deletion during upload; multiple uploads; error recovery; React StrictMode.')
} finally {
  await server.close()
  // Only remove the unique browser profile this script created under the temp root.
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-upload-regression-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
