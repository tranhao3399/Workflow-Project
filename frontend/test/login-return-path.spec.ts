import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearRequestReturnPath, consumeRequestReturnPath, rememberRequestReturnPath, safeRequestReturnPath } from '../src/utils/login-return-path'

const origin = 'https://workflow.example.test'
describe('request links through login', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', { location: { origin, pathname: '/my-requests/request-id', search: '?from=approval-inbox&taskId=task-id&tab=comments' }, sessionStorage: { setItem: (key: string, value: string) => values.set(key, value), getItem: (key: string) => values.get(key) ?? null, removeItem: (key: string) => values.delete(key) } })
  })
  afterEach(() => { clearRequestReturnPath(); vi.unstubAllGlobals() })
  it('preserves legacy IDs, task hints and the comments tab, and consumes the destination once', () => {
    rememberRequestReturnPath()
    expect(consumeRequestReturnPath()).toBe('/my-requests/request-id?from=approval-inbox&taskId=task-id&tab=comments')
    expect(consumeRequestReturnPath()).toBeNull()
  })
  it('clears a pending destination on explicit logout', () => {
    rememberRequestReturnPath()
    clearRequestReturnPath()
    expect(consumeRequestReturnPath()).toBeNull()
  })
  it.each(['https://outside.test/requests/id', '//outside.test/requests/id', '/\\outside.test/requests/id', '/users/id', '/requests/new', '/my-requests/new'])('rejects unsafe or unrelated return path %s', path => {
    expect(safeRequestReturnPath(path, origin)).toBeNull()
  })
  it('still remembers links when browser storage is unavailable', () => {
    window.sessionStorage.setItem = () => { throw new Error('Disabled storage') }
    window.sessionStorage.getItem = () => { throw new Error('Disabled storage') }
    rememberRequestReturnPath()
    expect(consumeRequestReturnPath()).toContain('/my-requests/request-id?')
  })
})
