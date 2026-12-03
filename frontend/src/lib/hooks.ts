import { useCallback, useEffect, useRef, useState } from 'react'

export function useQuery<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  deps: unknown[] = [],
  opts: { interval?: number } = {},
) {
  const [data, setData] = useState<T | undefined>()
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(true)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const reqIdRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const reload = useCallback(async (opts2?: { silent?: boolean }) => {
    const id = ++reqIdRef.current
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    if (!opts2?.silent) setLoading(true)
    try {
      const d = await fnRef.current(ac.signal)
      if (id !== reqIdRef.current || ac.signal.aborted) return
      setData(d)
      setError(null)
    } catch (e: any) {
      if (id !== reqIdRef.current || ac.signal.aborted || e?.name === 'AbortError') return
      setError(e as Error)
    } finally {
      if (id === reqIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    reload()
    if (!opts.interval) {
      return () => {
        abortRef.current?.abort()
      }
    }
    const tick = () => {
      if (!document.hidden) reload({ silent: true })
    }
    const onVisible = () => {
      if (!document.hidden) reload({ silent: true })
    }
    const id = window.setInterval(tick, opts.interval)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
      abortRef.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, opts.interval])

  return { data, error, loading, reload, setData }
}

export function usePageTitle(title?: string, site = 'NodeHub') {
  useEffect(() => {
    document.title = title ? `${title} · ${site}` : site
  }, [title, site])
}
