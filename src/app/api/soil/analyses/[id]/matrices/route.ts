import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/auth/api-auth'
import { requireSoilLab } from '@/lib/services/soilService'
import {
  executeReplaceSoilAnalysisMatrices,
  soilCatalogWriteDenial,
  soilMatrixReplaceDependencies,
} from '@/lib/soil/matrixCatalog'

/** PUT /api/soil/analyses/:id/matrices — el admin deja el analito en este conjunto de matrices. */
export const PUT = withAuth(async (request: NextRequest, { user, supabase, params }) => {
  try {
    const access = await requireSoilLab(supabase, user.id)
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

    const denial = soilCatalogWriteDenial(access.roleName)
    if (denial) return NextResponse.json({ error: denial }, { status: 403 })

    const { id: analysisId } = await (params as Promise<{ id: string }>)
    const result = await executeReplaceSoilAnalysisMatrices(
      {
        analysisId,
        companyId: access.companyId,
        body: await request.json().catch(() => null),
      },
      soilMatrixReplaceDependencies(supabase)
    )
    if (result.status !== 200 && result.logMessage) console.error(result.logMessage)
    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    console.error('Error en PUT /api/soil/analyses/[id]/matrices:', error)
    return NextResponse.json(
      {
        error: 'Error al guardar las matrices',
        details: error instanceof Error ? error.message : 'Error desconocido',
      },
      { status: 500 }
    )
  }
})
