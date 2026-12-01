import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/auth/api-auth'
import { requireCsx } from '@/lib/auth/requireCsx'
import { listSoilAnalyses, loadSoilMatrices } from '@/lib/services/soilService'

/**
 * GET /api/admin/soil/companies/:companyId/catalog
 * Matrices y análisis de esa compañía. Solo CSX.
 */
export const GET = withAuth(async (_request: NextRequest, { user, supabase, params }) => {
  try {
    const access = await requireCsx(supabase, user.id)
    if (!access.ok) return access.response

    const { companyId } = await (params as Promise<{ companyId: string }>)
    const { data: company, error: companyError } = await supabase
      .from('companies')
      .select('id')
      .eq('id', companyId)
      .maybeSingle()
    if (companyError) throw new Error(companyError.message)
    if (!company) return NextResponse.json({ error: 'Compañía no encontrada' }, { status: 404 })

    const [matrices, analyses] = await Promise.all([
      loadSoilMatrices(supabase),
      listSoilAnalyses(supabase, companyId),
    ])
    return NextResponse.json({ matrices, analyses })
  } catch (error) {
    console.error('Error en GET /api/admin/soil/companies/[companyId]/catalog:', error)
    return NextResponse.json(
      {
        error: 'Error al obtener el catálogo de suelo',
        details: error instanceof Error ? error.message : 'Error desconocido',
      },
      { status: 500 }
    )
  }
})
