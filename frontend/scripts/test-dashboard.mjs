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
if (!browser) throw new Error('Set BROWSER_PATH to a Chrome/Chromium/Edge executable to run the dashboard regression.')
const output = fileURLToPath(new URL('../../../outputs/dashboard-my-work.png', import.meta.url))
await mkdir(dirname(output), { recursive: true })
const profileRoot = resolve(tmpdir())
const profile = await mkdtemp(join(profileRoot, 'workflow-dashboard-regression-'))
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0, open: false },
})
try {
  await server.listen()
  const address = server.httpServer.address()
  for (const scenario of [
    { view: 'manager', size: '1440,1180', output },
    { view: 'manager', size: '1280,800', output: join(dirname(output), 'dashboard-manager-laptop.png') },
    { view: 'manager', size: '1024,1000', output: join(dirname(output), 'dashboard-manager-tablet.png') },
    { view: 'manager', size: '600,1000', output: join(dirname(output), 'dashboard-manager-mobile.png') },
    { view: 'manager-own', size: '1440,1180', output: join(dirname(output), 'dashboard-my-requests.png') },
    { view: 'manager-multiple', size: '1440,1180', output: join(dirname(output), 'dashboard-manager-multiple.png') },
    { view: 'employee', size: '1440,1000', output: join(dirname(output), 'dashboard-employee.png') },
    { view: 'employee', size: '600,1000', output: join(dirname(output), 'dashboard-employee-mobile.png') },
    { view: 'admin', size: '1440,1180', output: join(dirname(output), 'dashboard-admin.png') },
    { view: 'admin', size: '1366,768', output: join(dirname(output), 'dashboard-admin-1366.png') },
    { view: 'admin', size: '1920,1080', output: join(dirname(output), 'dashboard-admin-1920.png') },
    { view: 'admin', size: '1024,900', output: join(dirname(output), 'dashboard-admin-1024.png') },
    { view: 'admin', size: '600,844', output: join(dirname(output), 'dashboard-admin-600.png') },
  ]) {
    const url = `http://127.0.0.1:${address.port}/tests/dashboard.html?view=${scenario.view}&width=${scenario.size.split(',')[0]}`
    const { stdout } = await promisify(execFile)(browser, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, '--dump-dom', '--virtual-time-budget=15000', `--window-size=${scenario.size}`, `--screenshot=${scenario.output}`, url,
    ], { windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024 })
    if (!stdout.includes('data-result="passed"')) {
      throw new Error(stdout.match(/<pre id="result"[^>]*>([\s\S]*?)<\/pre>/)?.[1] ?? 'Browser did not finish the dashboard regression.')
    }
    console.log(`Passed dashboard browser regressions (${scenario.view}, ${scenario.size}). Screenshot: ${scenario.output}`)
  }
} finally {
  await server.close()
  // Only remove the unique browser profile this script created under the temp root.
  if (dirname(resolve(profile)) === profileRoot && profile.startsWith(join(profileRoot, 'workflow-dashboard-regression-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
