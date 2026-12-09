import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { withAuth, type SupabaseServerClient } from '@/lib/auth/api-auth'
import { createServiceRoleClient } from '@/lib/supabase/admin'
import { buildSoilImportPreview } from '@/lib/soil/importPreview'
import { readSoilWorkbook } from '@/lib/soil/workbookReader'
import {
  createImportedSoilSamples,
  loadImportCatalog,
  loadRegisteredSamplesForImport,
  markImportedSamplesInAnalysis,
  requireSoilLab,
  saveSoilResultChunk,
  soilImportChunkBounds,
} from '@/lib/services/soilService'
import type { PlannedSoilResult } from '@/lib/soil/importPreview'
import { pagePreviewResults } from '@/lib/soil/previewPage'
import { isSoilSampledBy, readIsoDate } from '@/lib/soil/sampleIntake'

const SOIL_IMPORTS_BUCKET = 'soil-imports'
const MAX_WORKBOOK_BYTES = 25 * 1024 * 1024

export const runtime = 'nodejs'

const IMPORT_ID_PATTERN = /^[0-9a-f-]{36}$/i

/**
 * POST /api/soil/imports
 * multipart mode=preview: lee el Excel, guarda el plan completo y devuelve la primera página.
 * multipart mode=prepare: repite la lectura, crea las muestras y deja el plan en el bucket.
 * JSON mode=page: filtra el plan y devuelve una página. mode=chunk: guarda el siguiente lote de 200.
 * mode=finish: marca las muestras y borra el plan.
 */
export const POST = withAuth(async (request: NextRequest, { user, supabase }) => {
  try {
    const access = await requireSoilLab(supabase, user.id)
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

    const contentType = request.headers.get('content-type') ?? ''
    if (contentType.includes('application/json')) {
      return await handleImportStep(request, supabase, access.companyId)
    }

    const formData = await request.formData().catch(() => null)
    const uploadedFile = formData?.get('file')
    const mode = formData?.get('mode') === 'prepare' ? 'prepare' : 'preview'

    if (!(uploadedFile instanceof File)) {
      return NextResponse.json({ error: 'Adjunta la planilla de resultados (.xlsx)' }, { status: 400 })
    }
    if (!uploadedFile.name.toLowerCase().endsWith('.xlsx')) {
      return NextResponse.json({ error: 'La planilla debe ser un archivo .xlsx' }, { status: 400 })
    }
    if (uploadedFile.size > MAX_WORKBOOK_BYTES) {
      return NextResponse.json({ error: 'La planilla supera los 25 MB' }, { status: 413 })
    }

    const workbookBytes = Buffer.from(await uploadedFile.arrayBuffer())
    let sheets
    try {
      sheets = await readSoilWorkbook(workbookBytes)
    } catch {
      return NextResponse.json(
        { error: 'No se pudo leer la planilla. Verifica que sea un .xlsx válido' },
        { status: 400 }
      )
    }

    const [catalog, samples] = await Promise.all([
      loadImportCatalog(supabase, access.companyId),
      loadRegisteredSamplesForImport(supabase, access.companyId),
    ])
    const preview = buildSoilImportPreview({ sheets, catalog, samples })

    const analysisTitleById = new Map(catalog.map((analysis) => [analysis.id, analysis.reportTitle]))
    const sampleSummaries = summarizeBySample(preview.results)

    if (mode === 'preview') {
      const previewId = randomUUID()
      const storedResults = preview.results.map((result) => ({
        ...result,
        analysisTitle: analysisTitleById.get(result.analysisId) ?? '',
      }))
      const planPath = previewPlanPath(access.companyId, previewId)
      const admin = createServiceRoleClient()
      const { error: planError } = await admin.storage.from(SOIL_IMPORTS_BUCKET).upload(planPath, JSON.stringify(storedResults), {
        contentType: 'application/json',
        upsert: false,
      })
      if (planError) throw new Error(`No se pudo guardar la vista previa: ${planError.message}`)

      const previousPreviewId = formData?.get('previous_preview_id')
      if (typeof previousPreviewId === 'string' && IMPORT_ID_PATTERN.test(previousPreviewId) && previousPreviewId !== previewId) {
        await admin.storage.from(SOIL_IMPORTS_BUCKET).remove([previewPlanPath(access.companyId, previousPreviewId)])
      }

      const firstPage = pagePreviewResults(storedResults, { page: 1 })
      return NextResponse.json({
        mode,
        previewId,
        hasErrors: preview.hasErrors,
        issues: preview.issues,
        columnChecks: preview.columnChecks,
        newSampleCodes: preview.newSampleCodes,
        unregisteredSampleCodes: preview.newSampleCodes,
        ignoredRowCount: preview.ignoredRowCount,
        resultCount: storedResults.length,
        newResultCount: preview.newResultCount,
        existingResultCount: preview.existingResultCount,
        sampleSummaries,
        page: firstPage.page,
        pageCount: firstPage.pageCount,
        matchCount: firstPage.matchCount,
        results: firstPage.results,
      })
    }

    if (preview.results.length === 0) {
      return NextResponse.json({ error: 'La planilla no tiene resultados para guardar' }, { status: 422 })
    }

    const receivedAt = readIsoDate(formData?.get('received_at'))
    const sampledAt = readIsoDate(formData?.get('sampled_at'))
    const sampledByValue = formData?.get('sampled_by')
    const sampledBy = isSoilSampledBy(sampledByValue) ? sampledByValue : null
    let resultsToSave = preview.results
    if (preview.newSampleCodes.length > 0) {
      const clientId = formData?.get('client_id')
      if (typeof clientId !== 'string' || !/^[0-9a-f-]{36}$/i.test(clientId)) {
        return NextResponse.json(
          { error: 'Elige el cliente de las muestras que la planilla va a crear' },
          { status: 400 }
        )
      }
      if (!receivedAt) {
        return NextResponse.json({ error: 'La fecha de recepción no es válida' }, { status: 400 })
      }
      if (!sampledAt) {
        return NextResponse.json({ error: 'La fecha de toma de muestra no es válida' }, { status: 400 })
      }
      if (!sampledBy) {
        return NextResponse.json(
          { error: 'Indica si muestreó el cliente o el laboratorio' },
          { status: 400 }
        )
      }
      const { data: client } = await supabase
        .from('clients')
        .select('id')
        .eq('id', clientId)
        .eq('company_id', access.companyId)
        .maybeSingle()
      if (!client) {
        return NextResponse.json({ error: 'Cliente no encontrado en tu laboratorio' }, { status: 400 })
      }

      let createdSampleIds: Map<string, string>
      try {
        createdSampleIds = await createImportedSoilSamples(supabase, {
          companyId: access.companyId,
          clientId,
          receivedAt,
          sampledAt,
          sampledBy,
          createdBy: user.id,
          codes: preview.newSampleCodes,
        })
      } catch (createError) {
        if (createError instanceof Error && createError.message === 'DUPLICATE_SAMPLE') {
          return NextResponse.json(
            { error: 'Una de las muestras nuevas ya existe. Vuelve a revisar la planilla' },
            { status: 409 }
          )
        }
        throw createError
      }

      resultsToSave = preview.results.map((result) =>
        result.sampleId
          ? result
          : { ...result, sampleId: createdSampleIds.get(result.sampleCode) ?? null, createsSample: false }
      )
    }

    const missingSample = resultsToSave.find((result) => !result.sampleId)
    if (missingSample) {
      return NextResponse.json(
        { error: `No se pudo asociar la muestra ${missingSample.sampleCode}` },
        { status: 422 }
      )
    }

    const importId = randomUUID()
    const storagePath = `${access.companyId}/${importId}.xlsx`
    const planPath = importPlanPath(access.companyId, importId)
    const touchedSampleIds = [
      ...new Set(resultsToSave.map((result) => result.sampleId).filter((sampleId): sampleId is string => !!sampleId)),
    ]
    const admin = createServiceRoleClient()
    const { error: uploadError } = await admin.storage
      .from(SOIL_IMPORTS_BUCKET)
      .upload(storagePath, workbookBytes, {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        upsert: false,
      })
    if (uploadError) throw new Error(`No se pudo guardar la planilla: ${uploadError.message}`)

    const { error: planError } = await admin.storage.from(SOIL_IMPORTS_BUCKET).upload(planPath, JSON.stringify(resultsToSave), {
      contentType: 'application/json',
      upsert: false,
    })
    if (planError) {
      await admin.storage.from(SOIL_IMPORTS_BUCKET).remove([storagePath])
      throw new Error(`No se pudo guardar el plan de importación: ${planError.message}`)
    }

    const { error: importError } = await supabase.from('soil_result_imports').insert({
      id: importId,
      company_id: access.companyId,
      file_name: uploadedFile.name,
      storage_path: storagePath,
      uploaded_by: user.id,
      summary: {
        resultCount: resultsToSave.length,
        sampleCount: sampleSummaries.length,
        warningCount: preview.issues.length,
        newSampleCodes: preview.newSampleCodes,
        touchedSampleIds,
      },
    })
    if (importError) {
      await admin.storage.from(SOIL_IMPORTS_BUCKET).remove([storagePath, planPath])
      throw new Error(importError.message)
    }

    return NextResponse.json({ mode, importId, total: resultsToSave.length })
  } catch (error) {
    console.error('Error en POST /api/soil/imports:', error)
    return NextResponse.json(
      {
        error: 'Error al importar la planilla de resultados',
        details: error instanceof Error ? error.message : 'Error desconocido',
      },
      { status: 500 }
    )
  }
})

function importPlanPath(companyId: string, importId: string): string {
  return `${companyId}/${importId}.json`
}

function previewPlanPath(companyId: string, previewId: string): string {
  return `${companyId}/previews/${previewId}.json`
}

async function handleImportStep(
  request: NextRequest,
  supabase: SupabaseServerClient,
  companyId: string
): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as {
    mode?: unknown
    importId?: unknown
    offset?: unknown
    previewId?: unknown
    page?: unknown
    query?: unknown
  } | null

  if (body?.mode === 'page') {
    const previewId = typeof body.previewId === 'string' ? body.previewId : ''
    if (!IMPORT_ID_PATTERN.test(previewId)) {
      return NextResponse.json({ error: 'La vista previa no es válida' }, { status: 400 })
    }
    const storedResults = await readImportPlan(previewPlanPath(companyId, previewId))
    const paged = pagePreviewResults(storedResults, {
      page: typeof body.page === 'number' ? body.page : 1,
      query: typeof body.query === 'string' ? body.query : '',
    })
    return NextResponse.json({ mode: 'page', previewId, ...paged })
  }

  const importId = typeof body?.importId === 'string' ? body.importId : ''
  if (!IMPORT_ID_PATTERN.test(importId)) {
    return NextResponse.json({ error: 'La importación no es válida' }, { status: 400 })
  }

  const { data: importRow, error: importLookupError } = await supabase
    .from('soil_result_imports')
    .select('id, summary')
    .eq('id', importId)
    .eq('company_id', companyId)
    .maybeSingle()
  if (importLookupError) throw new Error(importLookupError.message)
  if (!importRow) return NextResponse.json({ error: 'Importación no encontrada' }, { status: 404 })

  const summary = (importRow.summary ?? {}) as { resultCount?: unknown; touchedSampleIds?: unknown }
  const total = typeof summary.resultCount === 'number' ? summary.resultCount : 0
  const planPath = importPlanPath(companyId, importId)

  if (body?.mode === 'chunk') {
    const offset = typeof body.offset === 'number' ? body.offset : Number.NaN
    const bounds = soilImportChunkBounds(total, offset)
    if (!bounds) return NextResponse.json({ error: 'El lote de resultados no es válido' }, { status: 400 })
    if (bounds.start === bounds.end) {
      return NextResponse.json({ mode: 'chunk', saved: bounds.saved, total, done: true })
    }

    const plannedResults = await readImportPlan(planPath)
    if (plannedResults.length !== total) {
      throw new Error('El plan de importación no coincide con el total guardado')
    }
    await saveSoilResultChunk(supabase, plannedResults.slice(bounds.start, bounds.end), importId)
    return NextResponse.json({ mode: 'chunk', saved: bounds.saved, total, done: bounds.done })
  }

  if (body?.mode === 'finish') {
    const touchedSampleIds = Array.isArray(summary.touchedSampleIds)
      ? summary.touchedSampleIds.filter((sampleId): sampleId is string => typeof sampleId === 'string')
      : []
    await markImportedSamplesInAnalysis(supabase, companyId, touchedSampleIds)
    const admin = createServiceRoleClient()
    const previewId = typeof body.previewId === 'string' ? body.previewId : ''
    if (IMPORT_ID_PATTERN.test(previewId)) {
      await admin.storage.from(SOIL_IMPORTS_BUCKET).remove([previewPlanPath(companyId, previewId)])
    }
    const { error: removeError } = await admin.storage.from(SOIL_IMPORTS_BUCKET).remove([planPath])
    if (removeError) throw new Error(`No se pudo cerrar la importación: ${removeError.message}`)
    return NextResponse.json({
      mode: 'finish',
      savedResultCount: total,
      touchedSampleCount: touchedSampleIds.length,
    })
  }

  return NextResponse.json({ error: 'Paso de importación no reconocido' }, { status: 400 })
}

async function readImportPlan<T = PlannedSoilResult>(planPath: string): Promise<T[]> {
  const admin = createServiceRoleClient()
  const { data, error } = await admin.storage.from(SOIL_IMPORTS_BUCKET).download(planPath)
  if (error || !data) throw new Error(error?.message || 'No se encontró el plan de importación')
  const plannedResults = JSON.parse(await data.text()) as unknown
  if (!Array.isArray(plannedResults)) throw new Error('El plan de importación no es válido')
  return plannedResults as T[]
}

function summarizeBySample(results: { sampleId: string | null; sampleCode: string; subsampleNumber: number }[]) {
  const summaryBySampleId = new Map<
    string,
    { sampleId: string | null; sampleCode: string; resultCount: number; subsampleNumbers: Set<number> }
  >()
  for (const result of results) {
    const summary = summaryBySampleId.get(result.sampleCode) ?? {
      sampleId: result.sampleId,
      sampleCode: result.sampleCode,
      resultCount: 0,
      subsampleNumbers: new Set<number>(),
    }
    summary.resultCount += 1
    summary.subsampleNumbers.add(result.subsampleNumber)
    summaryBySampleId.set(result.sampleCode, summary)
  }
  return [...summaryBySampleId.values()].map((summary) => ({
    sampleId: summary.sampleId,
    sampleCode: summary.sampleCode,
    resultCount: summary.resultCount,
    subsampleCount: summary.subsampleNumbers.size,
  }))
}
