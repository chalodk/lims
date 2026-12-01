import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  executeReplaceSoilAnalysisMatrices,
  soilCatalogWriteDenial,
  type MatrixReplaceDependencies,
} from './matrixCatalog'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const ANALYSIS_ID = '11111111-1111-4111-8111-111111111111'
const COMPANY_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_COMPANY_ID = '33333333-3333-4333-8333-333333333333'
const SUELO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FOLIAR_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const UNKNOWN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function functionBody(sql: string, functionName: string): string {
  const marker = `FUNCTION public.${functionName}`
  const start = sql.indexOf(marker)
  assert.ok(start >= 0, functionName)
  const next = sql.indexOf('CREATE OR REPLACE FUNCTION', start + marker.length)
  return sql.slice(start, next === -1 ? undefined : next)
}

function dependencies(overrides: Partial<MatrixReplaceDependencies> = {}): MatrixReplaceDependencies & {
  replaced: { analysisId: string; matrixIds: string[] }[]
} {
  const replaced: { analysisId: string; matrixIds: string[] }[] = []
  return {
    replaced,
    loadAnalysis: async (analysisId) =>
      analysisId === ANALYSIS_ID ? { id: ANALYSIS_ID, companyId: COMPANY_ID } : null,
    loadExistingMatrixIds: async (matrixIds) => matrixIds.filter((matrixId) => matrixId !== UNKNOWN_ID),
    replaceLinks: async (analysisId, matrixIds) => {
      replaced.push({ analysisId, matrixIds })
      return { errorCode: null, errorMessage: null }
    },
    ...overrides,
  }
}

describe('soil catalog write permission', () => {
  it('allows only the company admin', () => {
    assert.equal(soilCatalogWriteDenial('admin'), null)
    for (const roleName of ['validador', 'comun', 'consumidor', 'csx']) {
      assert.equal(soilCatalogWriteDenial(roleName), 'Solo un administrador puede configurar las matrices')
    }
  })
})

describe('replace soil analysis matrices', () => {
  it('replaces the set and drops duplicate ids', async () => {
    const store = dependencies()
    const result = await executeReplaceSoilAnalysisMatrices(
      {
        analysisId: ANALYSIS_ID,
        companyId: COMPANY_ID,
        body: { matrixIds: [SUELO_ID, FOLIAR_ID, SUELO_ID.toUpperCase()] },
      },
      store
    )

    assert.equal(result.status, 200)
    if (result.status !== 200) return
    assert.deepEqual(result.body.matrixIds, [SUELO_ID, FOLIAR_ID])
    assert.deepEqual(store.replaced, [{ analysisId: ANALYSIS_ID, matrixIds: [SUELO_ID, FOLIAR_ID] }])
  })

  it('accepts an empty set and clears every matrix', async () => {
    const store = dependencies()
    const result = await executeReplaceSoilAnalysisMatrices(
      { analysisId: ANALYSIS_ID, companyId: COMPANY_ID, body: { matrixIds: [] } },
      store
    )

    assert.equal(result.status, 200)
    assert.deepEqual(store.replaced, [{ analysisId: ANALYSIS_ID, matrixIds: [] }])
  })

  it('rejects an unknown matrix before writing', async () => {
    const store = dependencies()
    const result = await executeReplaceSoilAnalysisMatrices(
      { analysisId: ANALYSIS_ID, companyId: COMPANY_ID, body: { matrixIds: [SUELO_ID, UNKNOWN_ID] } },
      store
    )

    assert.equal(result.status, 400)
    if (result.status === 400) assert.equal(result.body.error, 'Hay matrices que no existen')
    assert.deepEqual(store.replaced, [])
  })

  it('returns 404 when the analysis belongs to another company', async () => {
    const store = dependencies()
    const result = await executeReplaceSoilAnalysisMatrices(
      { analysisId: ANALYSIS_ID, companyId: OTHER_COMPANY_ID, body: { matrixIds: [SUELO_ID] } },
      store
    )

    assert.equal(result.status, 404)
    if (result.status === 404) assert.equal(result.body.error, 'Análisis no encontrado')
    assert.deepEqual(store.replaced, [])
  })

  it('maps a database rejection of an unknown matrix to 400', async () => {
    const store = dependencies({
      replaceLinks: async () => ({ errorCode: '22023', errorMessage: 'unknown matrix' }),
    })
    const result = await executeReplaceSoilAnalysisMatrices(
      { analysisId: ANALYSIS_ID, companyId: COMPANY_ID, body: { matrixIds: [SUELO_ID] } },
      store
    )
    assert.equal(result.status, 400)
  })

  it('maps a permission failure from row level security to 403', async () => {
    const store = dependencies({
      replaceLinks: async () => ({ errorCode: '42501', errorMessage: 'new row violates row-level security policy' }),
    })
    const result = await executeReplaceSoilAnalysisMatrices(
      { analysisId: ANALYSIS_ID, companyId: COMPANY_ID, body: { matrixIds: [SUELO_ID] } },
      store
    )
    assert.equal(result.status, 403)
    if (result.status === 403) assert.equal(result.body.error, 'Acceso denegado')
  })
})

describe('037 soil analysis matrix admin', () => {
  const sql = readFileSync(join(repoRoot, 'migrations/037_soil_analysis_matrix_admin.sql'), 'utf8')
  const seed = functionBody(sql, 'seed_soil_catalog')
  const replace = functionBody(sql, 'replace_soil_analysis_matrices')
  const adminCheck = functionBody(sql, 'can_admin_soil_company')
  const labRoute = readFileSync(join(repoRoot, 'src/app/api/soil/analyses/[id]/matrices/route.ts'), 'utf8')
  const csxRoute = readFileSync(
    join(repoRoot, 'src/app/api/admin/soil/companies/[companyId]/analyses/[id]/matrices/route.ts'),
    'utf8'
  )

  it('assigns matrices only when the analysis is inserted', () => {
    assert.match(seed, /ON CONFLICT \(company_id, analysis_key\) DO NOTHING/)
    assert.match(seed, /JOIN seed_soil_catalog_rows AS catalog ON catalog\.analysis_key = inserted\.analysis_key/)
    assert.doesNotMatch(seed, /DELETE FROM public\.soil_analysis_matrices/)
    assert.doesNotMatch(seed, /DO UPDATE/)
    assert.match(seed, /SET report_title = catalog\.report_title/)
  })

  it('replaces the matrix set in one function and lets the company admin write it', () => {
    assert.match(replace, /DELETE FROM public\.soil_analysis_matrices/)
    assert.match(replace, /unknown matrix/)
    assert.doesNotMatch(replace, /SECURITY DEFINER/)
    assert.match(adminCheck, /is_admin\(\)/)
    assert.match(adminCheck, /user_has_active_vertical\('suelo'\)/)
    assert.doesNotMatch(adminCheck, /is_lab_user\(\)/)
    assert.match(sql, /Soil admin manages analysis matrices/)
    assert.match(sql, /can_admin_soil_company\(analysis\.company_id\)/)
  })

  it('checks the lab admin before replacing and CSX before the company route', () => {
    const labHandler = labRoute.slice(labRoute.indexOf('export const PUT'))
    const labDenial = labHandler.indexOf('soilCatalogWriteDenial')
    const labReplace = labHandler.indexOf('executeReplaceSoilAnalysisMatrices')
    assert.ok(labHandler.includes('requireSoilLab'))
    assert.ok(labDenial >= 0)
    assert.ok(labReplace > labDenial)

    const csxHandler = csxRoute.slice(csxRoute.indexOf('export const PUT'))
    const csxCheck = csxHandler.indexOf('requireCsx')
    const csxReplace = csxHandler.indexOf('executeReplaceSoilAnalysisMatrices')
    assert.ok(csxCheck >= 0)
    assert.ok(csxReplace > csxCheck)
    assert.match(csxHandler, /companyId/)
  })
})
