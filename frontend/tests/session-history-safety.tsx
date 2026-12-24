import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { EmployeeDetailPage } from '../src/components/EmployeeDetailPage'
import { ApiError, refreshAccessToken, resetSessionExpiryNotice } from '../src/services/api-client'
import { getAccessToken, setAuthSession } from '../src/services/auth-session.store'
import '../src/index.css'
import '../src/App.css'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const noop = () => undefined
const originalFetch = window.fetch.bind(window)
const evidence: string[] = []

if (new URLSearchParams(location.search).has('child')) {
  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.data?.type !== 'refresh') return
    const id = event.data.id
    void refreshAccessToken().then(
      () => parent.postMessage({ type: 'refreshed', id, ok: true }, location.origin),
      (error: unknown) => parent.postMessage({ type: 'refreshed', id, ok: false, error: String(error) }, location.origin),
    )
  })
  parent.postMessage({ type: 'ready', child: new URLSearchParams(location.search).get('child') }, location.origin)
} else {
  const root = createRoot(document.getElementById('root')!)
  const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) }) }
  async function waitFor(condition: () => boolean, message = 'Timed out') {
    for (let i = 0; i < 70; i += 1) { if (condition()) return; await settle() }
    check(condition(), message)
  }
  async function clickText(text: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === text)
    check(button, `Missing button ${text}`)
    await act(async () => button!.click())
  }

  async function testRefreshFailures() {
    let expired = 0
    const onAuthEvent = () => { expired += 1 }
    window.addEventListener('workflow:auth-event', onAuthEvent)
    resetSessionExpiryNotice()
setAuthSession('valid-access', new Date(Date.now() + 3600000).toISOString())
    for (const status of [500, 503, 429]) {
      window.fetch = async () => json({ message: 'Temporary failure' }, status)
      await refreshAccessToken().then(() => { throw new Error('Refresh should fail') }, (error: unknown) => check(error instanceof ApiError && error.status === status, 'Incorrect transient status'))
      check(getAccessToken() === 'valid-access' && expired === 0, `HTTP ${status} must not expire the session`)
    }
    window.fetch = async () => json(null)
    await refreshAccessToken().then(() => { throw new Error('Malformed response should fail') }, (error: unknown) => check(error instanceof ApiError && error.status === 502, 'Malformed response must be retryable'))
    check(getAccessToken() === 'valid-access' && expired === 0, 'Malformed success must preserve auth')
    window.fetch = async () => { throw new TypeError('Network failure') }
    await refreshAccessToken().catch(noop)
    check(getAccessToken() === 'valid-access' && expired === 0, 'Network failure must preserve auth')
    window.fetch = async () => json({ message: 'Session revoked' }, 401)
    await refreshAccessToken().catch(noop)
    check(getAccessToken() === null && expired === 1, 'Confirmed invalid session must still expire')
    window.removeEventListener('workflow:auth-event', onAuthEvent)
    evidence.push('PASS: transient refresh errors preserve auth; confirmed 401 expires it.')
  }

  async function testCrossTabRefresh() {
    window.fetch = originalFetch
    check(navigator.locks, 'Browser must support origin-wide refresh locks')
    const frames: HTMLIFrameElement[] = []
    const ready = new Set<string>()
    const completed = new Map<string, { ok: boolean; error?: string }>()
    const listener = (event: MessageEvent) => {
      if (event.origin !== location.origin) return
      if (event.data?.type === 'ready') ready.add(event.data.child)
      if (event.data?.type === 'refreshed') completed.set(event.data.id, event.data)
    }
    window.addEventListener('message', listener)
    try {
      for (const id of ['one', 'two']) {
        const frame = document.createElement('iframe')
        frame.src = `/tests/session-history-safety.html?child=${id}`
        frame.hidden = true
        document.body.append(frame)
        frames.push(frame)
      }
      await waitFor(() => ready.size === 2, 'Refresh frames did not load')
      await originalFetch('/test-api/reset-session', { method: 'POST' })
      for (let round = 0; round < 3; round += 1) {
        for (const [index, frame] of frames.entries()) {
          // Duplicate calls also exercise the single-flight promise inside each tab.
          frame.contentWindow!.postMessage({ type: 'refresh', id: `${round}-${index}-a` }, location.origin)
          frame.contentWindow!.postMessage({ type: 'refresh', id: `${round}-${index}-b` }, location.origin)
        }
        await waitFor(() => completed.size === (round + 1) * 4, 'Refresh requests did not complete')
        check([...completed.values()].every((item) => item.ok), 'Concurrent tabs lost their session: ' + JSON.stringify([...completed]))
      }
      const state = await (await originalFetch('/test-api/session-state')).json()
      check(!state.revoked && state.calls === 6 && state.maxConcurrent === 1, 'Refresh requests must be serialized across contexts and deduplicated within each context')
      evidence.push('PASS: two independent browsing contexts share real HttpOnly cookies; 12 calls produce six sequential rotations without revocation.')
    } finally {
      window.removeEventListener('message', listener)
      frames.forEach((frame) => frame.remove())
    }
  }

  async function testEmployeeHistory() {
    let employee = { id: 'review-employee', employeeCode: 'EMP0099', fullName: 'Nhân viên kiểm thử', workEmail: 'review@example.test', departmentId: 'department', department: 'Kỹ thuật', workUnitId: 'work-unit', workUnitName: 'Trụ sở', positionId: 'position', position: 'Chuyên viên', userId: 'review-user', isActive: true, employmentType: 'FULL_TIME' }
    let employeeStatus = 200
    let userStatus = 500
    let employeeCalls = 0
    let userCalls = 0
    let patches = 0
    let employeeLogs = [{ _id: 'employee-event', action: 'EMPLOYEE.UPDATED', occurredAt: '2026-12-17T05:00:00Z', actor: { fullName: 'Người quản trị' }, resource: { type: 'EMPLOYEE', id: employee.id } }]
    const userLogs = [{ _id: 'user-event', action: 'USER.UPDATED', occurredAt: '2026-12-17T06:00:00Z', actor: { fullName: 'Quản trị tài khoản' }, resource: { type: 'USER', id: employee.userId } }]
    let accountLogs: typeof userLogs = userLogs
    window.fetch = async (input, options) => {
      const url = new URL(String(input), location.origin)
      if (/\/(employees|users)\/[^/]+\/activity$/.test(url.pathname)) {
        const isEmployee = url.pathname.includes('/employees/')
        if (isEmployee) employeeCalls += 1
        else userCalls += 1
        const status = isEmployee ? employeeStatus : userStatus
        return status === 200 ? json({ data: isEmployee ? employeeLogs : accountLogs }) : json({ message: status === 403 ? 'Bạn không có quyền xem lịch sử.' : 'Không thể tải lịch sử.' }, status)
      }
      if (url.pathname.endsWith('/employees/manager-options')) return json({ data: [] })
      if (url.pathname.endsWith('/employees')) return json({ data: [employee], pagination: { page: 1, limit: 100, total: 1, totalPages: 1 } })
      if (url.pathname.endsWith('/employees/review-employee')) {
        if (options?.method === 'PATCH') {
          patches += 1
          employee = { ...employee, ...JSON.parse(String(options.body)) }
        }
        return json({ data: employee })
      }
      throw new Error('Unexpected request: ' + url.pathname)
    }
    const render = (key: string) => act(async () => root.render(<EmployeeDetailPage key={key} employeeId={employee.id} currentUserId="admin" canUpdateEmployee canViewUsers={false} canCreateUser={false} canViewDepartments={false} canViewReferenceData={false} onBack={noop} onCreateAccount={noop} onOpenUser={noop} onCurrentUserUpdated={noop} />))
    const history = () => document.querySelector('.employee-activity-section')?.textContent ?? ''
    await render('partial')
    await waitFor(() => history().includes('Người quản trị') && history().includes('Không thể tải lịch sử'))
    check(!history().includes('Chưa có lịch sử'), 'Partial failure must not show an empty history')
    const firstEmployeeCalls = employeeCalls
    userStatus = 200
    await clickText('Thử lại')
    await waitFor(() => history().includes('Quản trị tài khoản') && !document.querySelector('.employee-activity-section .history-feedback'))
    check(employeeCalls === firstEmployeeCalls && userCalls === 2, 'Retry must preserve the successful source and reload only the failed source')

    await clickText('Chỉnh sửa')
    const name = [...document.querySelectorAll<HTMLInputElement>('input')].find((input) => input.value === employee.fullName)!
    check(name, 'Missing name input')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Nhân viên đã cập nhật')
      name.dispatchEvent(new Event('input', { bubbles: true }))
    })
    employeeStatus = 500
    userStatus = 500
    await clickText('Lưu thay đổi')
    await waitFor(() => patches === 1 && Boolean(document.querySelector('.toast-message')) && Boolean(document.querySelector('.employee-activity-section .history-feedback')))
    check(!document.querySelector('.toast-error'), 'History reload failure must not turn a successful save into a failed save')
    check(employee.fullName === 'Nhân viên đã cập nhật', 'Employee save did not persist')

    employeeStatus = 403
    userStatus = 200
    accountLogs = []
    await render('denied')
    await waitFor(() => history().includes('Chưa có lịch sử'))
    check(!document.querySelector('.employee-activity-section button'), '403 must not offer retry')
    employeeStatus = 403
    userStatus = 403
    await render('both-denied')
    await waitFor(() => !document.querySelector('.employee-activity-section'))
    employeeStatus = 200
    userStatus = 200
    employeeLogs = []
    await render('empty')
    await waitFor(() => history().includes('Chưa có lịch sử'))
    check(!document.querySelector('.employee-activity-section .history-feedback'), 'Successful empty history must clear previous errors')
    evidence.push('PASS: employee history supports partial results, independent retry, 403, successful empty state, and successful saves despite audit reload errors.')
  }

  void (async () => {
    await testRefreshFailures()
    await testCrossTabRefresh()
    await testEmployeeHistory()
  })().then(() => {
    const result = document.getElementById('result')!
    result.dataset.result = 'passed'
    result.textContent = evidence.join('\n')
  }).catch((error: unknown) => {
    const result = document.getElementById('result')!
    result.dataset.result = 'failed'
    result.textContent = evidence.concat(String(error)).join('\n')
  })
}
