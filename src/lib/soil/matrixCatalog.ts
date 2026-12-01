import type { SupabaseServerClient } from '@/lib/auth/api-auth'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const SOIL_CATALOG_ADMIN_ONLY = 'Solo un administrador puede configurar las matrices'

export function soilCatalogWriteDenial(roleName: string): string | null {
  if (roleName !== 'admin') return SOIL_CATALOG_ADMIN_ONLY
  return null
}

export type MatrixReplaceResult =
  | { status: 200; body: { matrixIds: string[] } }
  | { status: 400 | 403 | 404 | 500; body: { error: string }; logMessage?: string }

export interface MatrixReplaceDependencies {
  loadAnalysis: (analysisId: string) => Promise<{ id: string; companyId: string } | null>
  loadExistingMatrixIds: (matrixIds: string[]) => Promise<string[]>
  replaceLinks: (
    analysisId: string,
    matrixIds: string[]
  ) => Promise<{ errorCode: string | null; errorMessage: string | null }>
}

export function parseMatrixIdList(
  body: unknown
): { ok: true; matrixIds: string[] } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Datos inválidos' }
  }
  const matrixIds = (body as { matrixIds?: unknown }).matrixIds
  if (!Array.isArray(matrixIds)) {
    return { ok: false, error: 'Indica las matrices del analito' }
  }

  const uniqueIds: string[] = []
  const seen = new Set<string>()
  for (const matrixId of matrixIds) {
    if (typeof matrixId !== 'string' || !UUID_PATTERN.test(matrixId)) {
      return { ok: false, error: 'Hay matrices que no existen' }
    }
    const normalized = matrixId.toLowerCase()
    if (seen.has(normalized)) continue
    seen.add(normalized)
    uniqueIds.push(normalized)
  }
  return { ok: true, matrixIds: uniqueIds }
}

function mapReplaceError(errorCode: string | null, errorMessage: string | null): MatrixReplaceResult {
  const message = errorMessage || ''
  if (errorCode === '22023' || message === 'unknown matrix') {
    return { status: 400, body: { error: 'Hay matrices que no existen' } }
  }
  if (errorCode === '42501' || message === 'not authorized') {
    return { status: 403, body: { error: 'Acceso denegado' } }
  }
  if (errorCode === '23503') {
    return { status: 404, body: { error: 'Análisis no encontrado' } }
  }
  if (errorCode === 'PGRST202' || errorCode === '42883') {
    return {
      status: 500,
      body: { error: 'Error al guardar las matrices' },
      logMessage: 'Falta aplicar migrations/037_soil_analysis_matrix_admin.sql (función replace_soil_analysis_matrices).',
    }
  }
  return {
    status: 500,
    body: { error: 'Error al guardar las matrices' },
    logMessage: message || 'Error desconocido al guardar las matrices',
  }
}

/** Deja el análisis en exactamente estas matrices. Un arreglo vacío lo desasocia de todas. */
export async function executeReplaceSoilAnalysisMatrices(
  input: { analysisId: string; companyId: string; body: unknown },
  dependencies: MatrixReplaceDependencies
): Promise<MatrixReplaceResult> {
  if (!UUID_PATTERN.test(input.analysisId) || !UUID_PATTERN.test(input.companyId)) {
    return { status: 400, body: { error: 'Datos inválidos' } }
  }

  const parsed = parseMatrixIdList(input.body)
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } }

  const analysis = await dependencies.loadAnalysis(input.analysisId)
  if (!analysis || analysis.companyId !== input.companyId) {
    return { status: 404, body: { error: 'Análisis no encontrado' } }
  }

  if (parsed.matrixIds.length > 0) {
    const existingIds = new Set(
      (await dependencies.loadExistingMatrixIds(parsed.matrixIds)).map((matrixId) => matrixId.toLowerCase())
    )
    if (parsed.matrixIds.some((matrixId) => !existingIds.has(matrixId))) {
      return { status: 400, body: { error: 'Hay matrices que no existen' } }
    }
  }

  const replaced = await dependencies.replaceLinks(input.analysisId, parsed.matrixIds)
  if (replaced.errorCode || replaced.errorMessage) {
    return mapReplaceError(replaced.errorCode, replaced.errorMessage)
  }
  return { status: 200, body: { matrixIds: parsed.matrixIds } }
}

export function soilMatrixReplaceDependencies(supabase: SupabaseServerClient): MatrixReplaceDependencies {
  return {
    loadAnalysis: async (analysisId) => {
      const { data, error } = await supabase
        .from('soil_analyses')
        .select('id, company_id')
        .eq('id', analysisId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) return null
      return { id: data.id, companyId: data.company_id }
    },
    loadExistingMatrixIds: async (matrixIds) => {
      const { data, error } = await supabase.from('soil_matrices').select('id').in('id', matrixIds)
      if (error) throw new Error(error.message)
      return (data || []).map((row) => row.id)
    },
    replaceLinks: async (analysisId, matrixIds) => {
      const { error } = await supabase.rpc('replace_soil_analysis_matrices', {
        p_analysis_id: analysisId,
        p_matrix_ids: matrixIds,
      })
      if (!error) return { errorCode: null, errorMessage: null }
      return { errorCode: error.code ?? null, errorMessage: error.message ?? null }
    },
  }
}
