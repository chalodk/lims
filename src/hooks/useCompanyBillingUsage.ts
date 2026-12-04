'use client'

import { useCallback, useEffect, useState } from 'react'
import type { CompanyUsageSnapshot } from '@/lib/services/companyUsageService'
import { cachedJson } from '@/lib/http/cachedJson'

export function useCompanyBillingUsage(enabled = true) {
  const [usage, setUsage] = useState<CompanyUsageSnapshot | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!enabled) return
    setIsLoading(true)
    setError(null)
    try {
      const data = await cachedJson<{ usage: CompanyUsageSnapshot }>(
        '/api/billing/usage',
        '/api/billing/usage',
        60_000,
        'Error al cargar uso del plan'
      )
      setUsage(data.usage)
    } catch (err) {
      setUsage(null)
      setError(err instanceof Error ? err.message : 'Error al cargar uso del plan')
    } finally {
      setIsLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return { usage, isLoading, error, refresh }
}
