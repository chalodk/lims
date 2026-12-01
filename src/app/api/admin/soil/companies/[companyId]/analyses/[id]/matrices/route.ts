import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/auth/api-auth'
import { requireCsx } from '@/lib/auth/requireCsx'
import {
  executeReplaceSoilAnalysisMatrices,
  soilMatrixReplaceDependencies,
} from '@/lib/soil/matrixCatalog'

/** PUT /api/admin/soil/companies/:companyId/analyses/:id/matrices — CSX configura el catálogo de esa compañía. */
export const PUT = withAuth(async (request: NextRequest, { user, supabase, params }) => {
  try {
    const access = await requireCsx(supabase, user.id)
    if (!access.ok) return access.response

    const { companyId, id: analysisId } = await (params as Promise<{ companyId: string; id: string }>)
    const result = await executeReplaceSoilAnalysisMatrices(
      {
        analysisId,
        companyId,
        body: await request.json().catch(() => null),
      },
      soilMatrixReplaceDependencies(supabase)
    )
    if (result.status !== 200 && result.logMessage) console.error(result.logMessage)
    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    console.error('Error en PUT /api/admin/soil/companies/[companyId]/analyses/[id]/matrices:', error)
    return NextResponse.json(
      {
        error: 'Error al guardar las matrices',
        details: error instanceof Error ? error.message : 'Error desconocido',
      },
      { status: 500 }
    )
  }
})
