'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ListChecks, Loader2 } from 'lucide-react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import SoilMatrixCatalogEditor, {
  type CatalogAnalysisRow,
  type CatalogMatrixOption,
} from '@/components/soil/SoilMatrixCatalogEditor'
import { useAuth } from '@/hooks/useAuth'

export default function SoilCatalogPage() {
  const router = useRouter()
  const { userRole, isAuthenticated, isLoading: authLoading } = useAuth()
  const [matrices, setMatrices] = useState<CatalogMatrixOption[]>([])
  const [analyses, setAnalyses] = useState<CatalogAnalysisRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading) return
    if (!isAuthenticated) {
      router.replace('/login')
      return
    }
    if (userRole && userRole !== 'admin') {
      router.replace('/suelo')
    }
  }, [authLoading, isAuthenticated, userRole, router])

  useEffect(() => {
    if (authLoading || !isAuthenticated || userRole !== 'admin') return
    const loadCatalog = async () => {
      setIsLoading(true)
      setError(null)
      try {
        const response = await fetch('/api/soil/catalog')
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Error al cargar el catálogo')
        setMatrices(data.matrices || [])
        setAnalyses(data.analyses || [])
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : 'Error al cargar el catálogo')
      } finally {
        setIsLoading(false)
      }
    }
    void loadCatalog()
  }, [authLoading, isAuthenticated, userRole])

  const saveMatrices = async (analysisId: string, matrixIds: string[]) => {
    const response = await fetch(`/api/soil/analyses/${analysisId}/matrices`, {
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
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-green-100 p-2">
            <ListChecks className="h-6 w-6 text-green-700" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">Catálogo</h1>
            <p className="text-sm text-muted-foreground">
              Elige en qué matrices entra cada analito al armar un informe.
            </p>
          </div>
        </div>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        {isLoading || authLoading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-green-600" />
          </div>
        ) : (
          <SoilMatrixCatalogEditor matrices={matrices} analyses={analyses} onSave={saveMatrices} />
        )}
      </div>
    </DashboardLayout>
  )
}
