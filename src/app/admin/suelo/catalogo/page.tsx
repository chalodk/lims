'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ListChecks, Loader2 } from 'lucide-react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import SoilMatrixCatalogEditor, {
  type CatalogAnalysisRow,
  type CatalogMatrixOption,
} from '@/components/soil/SoilMatrixCatalogEditor'
import { fieldClassName } from '@/components/ui/form-field-styles'
import { useAuth } from '@/hooks/useAuth'

interface SoilCompanyOption {
  companyId: string
  companyName: string
  verticalKey: string | null
}

export default function AdminSoilCatalogPage() {
  const router = useRouter()
  const { userRole, isAuthenticated, isLoading: authLoading } = useAuth()
  const [companies, setCompanies] = useState<SoilCompanyOption[]>([])
  const [companyId, setCompanyId] = useState('')
  const [matrices, setMatrices] = useState<CatalogMatrixOption[]>([])
  const [analyses, setAnalyses] = useState<CatalogAnalysisRow[]>([])
  const [isLoadingCompanies, setIsLoadingCompanies] = useState(true)
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading) return
    if (!isAuthenticated) {
      router.replace('/login')
      return
    }
    if (userRole && userRole !== 'csx') {
      router.replace('/dashboard')
    }
  }, [authLoading, isAuthenticated, userRole, router])

  useEffect(() => {
    if (authLoading || !isAuthenticated || userRole !== 'csx') return
    const loadCompanies = async () => {
      setIsLoadingCompanies(true)
      setError(null)
      try {
        const response = await fetch('/api/admin/verticals/companies')
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Error al cargar compañías')
        const soilCompanies = ((data.companies || []) as SoilCompanyOption[]).filter(
          (company) => company.verticalKey === 'suelo'
        )
        setCompanies(soilCompanies)
        setCompanyId((current) => current || soilCompanies[0]?.companyId || '')
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : 'Error al cargar compañías')
      } finally {
        setIsLoadingCompanies(false)
      }
    }
    void loadCompanies()
  }, [authLoading, isAuthenticated, userRole])

  const loadCatalog = useCallback(async (selectedCompanyId: string) => {
    setIsLoadingCatalog(true)
    setError(null)
    setAnalyses([])
    try {
      const response = await fetch(`/api/admin/soil/companies/${selectedCompanyId}/catalog`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Error al cargar el catálogo')
      setMatrices(data.matrices || [])
      setAnalyses(data.analyses || [])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Error al cargar el catálogo')
    } finally {
      setIsLoadingCatalog(false)
    }
  }, [])

  useEffect(() => {
    if (!companyId) return
    void loadCatalog(companyId)
  }, [companyId, loadCatalog])

  const saveMatrices = async (analysisId: string, matrixIds: string[]) => {
    const response = await fetch(`/api/admin/soil/companies/${companyId}/analyses/${analysisId}/matrices`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matrixIds }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Error al guardar las matrices')
    setAnalyses((current) =>
      current.map((analysis) => (analysis.id === analysisId ? { ...analysis, matrixIds } : analysis))
    )
  }

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-green-100 p-2">
              <ListChecks className="h-6 w-6 text-green-700" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">Catálogo suelo</h1>
              <p className="text-sm text-muted-foreground">
                Matrices de cada analito, por laboratorio.
              </p>
            </div>
          </div>
          <label className="text-sm text-muted-foreground">
            Compañía
            <select
              className={`${fieldClassName} mt-1 min-w-56`}
              value={companyId}
              onChange={(event) => setCompanyId(event.target.value)}
              disabled={isLoadingCompanies || companies.length === 0}
            >
              {isLoadingCompanies ? <option value="">Cargando…</option> : null}
              {!isLoadingCompanies && companies.length === 0 ? (
                <option value="">Sin laboratorios de suelo</option>
              ) : null}
              {companies.map((company) => (
                <option key={company.companyId} value={company.companyId}>
                  {company.companyName}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        {isLoadingCompanies || authLoading || isLoadingCatalog ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-green-600" />
          </div>
        ) : companyId ? (
          <SoilMatrixCatalogEditor matrices={matrices} analyses={analyses} onSave={saveMatrices} />
        ) : (
          <p className="text-sm text-muted-foreground">Ninguna compañía tiene la vertical de suelo.</p>
        )}
      </div>
    </DashboardLayout>
  )
}
