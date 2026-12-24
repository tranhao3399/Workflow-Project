import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../services/api-client'

export function useAuditHistory<T>(id: string | undefined, fetchLogs: (id: string) => Promise<T[]>, refreshKey?: string | number) {
  const [logs, setLogs] = useState<T[]>([])
  const [logsId, setLogsId] = useState<string>()
  const [settledId, setSettledId] = useState<string>()
  const [isLoading, setIsLoading] = useState(Boolean(id))
  const [error, setError] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const version = useRef(0)
  const reload = useCallback(async () => {
    if (!id) return
    const current = ++version.current
    setIsLoading(true)
    setError('')
    setForbidden(false)
    try {
      const data = await fetchLogs(id)
      if (current === version.current) {
        setLogs(data)
        setLogsId(id)
      }
    } catch (cause) {
      if (current !== version.current) return
      setForbidden(cause instanceof ApiError && cause.status === 403)
      setError(cause instanceof ApiError && cause.status === 403
        ? 'Bạn không có quyền xem lịch sử này.'
        : 'Không thể tải lịch sử. Vui lòng thử lại.')
    } finally {
      if (current === version.current) {
        setSettledId(id)
        setIsLoading(false)
      }
    }
  }, [fetchLogs, id])
  // Synchronize history with the selected record and ignore obsolete responses.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void reload(); return () => { version.current += 1 } }, [reload, refreshKey])
  return {
    logs: logsId === id && !(settledId === id && forbidden) ? logs : [],
    isLoading: Boolean(id) && (settledId !== id || isLoading),
    error: settledId === id ? error : '',
    forbidden: Boolean(id) && settledId === id && forbidden,
    reload,
  }
}
