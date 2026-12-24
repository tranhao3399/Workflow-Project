import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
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
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable to run the definition history regression.')
const output = fileURLToPath(new URL('../../../outputs/definition-history-form.png', import.meta.url))
await mkdir(dirname(output), { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-definition-history-regression-'))
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0, open: false },
})
try {
  await server.listen()
  const address = server.httpServer.address()
  for (const scenario of [
    { view: 'form', size: '1440,2600', output },
    { view: 'workflow', size: '1440,1800', output: join(dirname(output), 'definition-history-workflow.png') },
    { view: 'history-form', size: '1366,768', output: join(dirname(output), 'definition-history-mixed-form.png') },
    { view: 'history-workflow', size: '1920,1080', output: join(dirname(output), 'definition-history-mixed-workflow.png') },
    { view: 'history-form', size: '500,900', output: join(dirname(output), 'definition-history-small.png') },
    { view: 'group', size: '1440,1600', output: join(dirname(output), 'form-group-detail.png') },
    { view: 'review-fixes', size: '1440,1200', output: join(dirname(output), 'review-fixes.png') },
    { view: 'notification-audit', size: '1440,1200', output: join(dirname(output), 'notification-audit.png') },
    { view: 'master-data-safety', size: '1440,1200', output: join(dirname(output), 'master-data-safety.png') },
    { view: 'account-save-safety', size: '1440,1200', output: join(dirname(output), 'account-save-safety.png') },
  ]) {
    const entry = scenario.view === 'group' ? 'form-group' : ['review-fixes', 'notification-audit', 'master-data-safety', 'account-save-safety'].includes(scenario.view) ? scenario.view : 'definition-history'
    const url = `http://127.0.0.1:${address.port}/tests/${entry}.html?view=${scenario.view}&width=${scenario.size.split(',')[0]}`
    const { stdout } = await promisify(execFile)(browser, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, '--dump-dom', '--virtual-time-budget=15000', `--window-size=${scenario.size}`, `--screenshot=${scenario.output}`, url,
    ], { windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024 })
    if (!stdout.includes('data-result="passed"')) {
      throw new Error(stdout.match(/<pre id="result"[^>]*>([\s\S]*?)<\/pre>/)?.[1] ?? 'Browser did not finish the definition history regression.')
    }
    console.log(`Passed definition history browser regressions (${scenario.view}, ${scenario.size}). Screenshot: ${scenario.output}`)
  }
} finally {
  await server.close()
  // Only remove the unique browser profile this script created under the temp root.
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-definition-history-regression-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
