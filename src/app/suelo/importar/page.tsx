'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, FileSpreadsheet, Loader2, Search, Upload, XCircle } from 'lucide-react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { fieldClassName } from '@/components/ui/form-field-styles'
import { SOIL_SAMPLED_BY_LABELS, todayIsoDate, type SoilSampledBy } from '@/lib/soil/sampleIntake'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatSoilResultValue } from '@/lib/soil/formatResult'
import { PREVIEW_PAGE_SIZE } from '@/lib/soil/previewPage'

interface ImportIssue {
  severity: 'error' | 'warning'
  code: string
  sheetName: string
  rowNumber: number | null
  message: string
}

interface ImportColumnCheck {
  analysisId: string
  reportTitle: string
  sheetName: string
  column: string
  headerText: string | null
  resultCount: number
}

interface PreviewResult {
  sampleCode: string
  createsSample: boolean
  subsampleNumber: number
  analysisId: string
  analysisTitle: string
  valueNumeric: number | null
  valueQualifier: string | null
  valueText: string | null
  rawValue: string
  unit: string | null
  basis: string | null
  sheetName: string
  rowNumber: number
  alreadyExists: boolean
}

interface ImportPreviewResponse {
  previewId: string
  hasErrors: boolean
  issues: ImportIssue[]
  columnChecks: ImportColumnCheck[]
  newSampleCodes: string[]
  ignoredRowCount: number
  resultCount: number
  newResultCount: number
  existingResultCount: number
  sampleSummaries: { sampleId: string | null; sampleCode: string; resultCount: number; subsampleCount: number }[]
  page: number
  pageCount: number
  matchCount: number
  results: PreviewResult[]
}

interface ClientOption {
  id: string
  name: string
}

function formatIssueLocation(issue: ImportIssue): string {
  return issue.rowNumber ? `${issue.sheetName}, fila ${issue.rowNumber}` : issue.sheetName
}

function readImportError(data: { error?: string; details?: string }, fallback: string): string {
  if (data.details) return data.details
  return data.error || fallback
}

function formatImportCount(value: number): string {
  return value.toLocaleString('es-CL')
}

function commitStatusLabel(
  phase: 'preparing' | 'saving' | 'updating' | 'failed',
  importId: string | null,
  saved: number,
  total: number
): string {
  if (phase === 'preparing') return 'Preparando la planilla…'
  if (phase === 'updating') return 'Actualizando muestras…'
  if (phase === 'failed' && !importId) return 'No se pudo preparar la planilla'
  if (phase === 'failed' && total > 0 && saved >= total) return 'No se pudieron actualizar las muestras'
  return `Guardando resultados · ${formatImportCount(saved)} de ${formatImportCount(total)}`
}

function resultOrigin(result: Pick<PreviewResult, 'sheetName' | 'rowNumber'>): string {
  return `${result.sheetName}, fila ${result.rowNumber}`
}

export default function SoilImportPage() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null)
  const [clients, setClients] = useState<ClientOption[]>([])
  const [clientId, setClientId] = useState('')
  const [receivedAt, setReceivedAt] = useState(todayIsoDate)
  const [sampledAt, setSampledAt] = useState(todayIsoDate)
  const [sampledBy, setSampledBy] = useState<SoilSampledBy>('client')
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isCommitting, setIsCommitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [commitMessage, setCommitMessage] = useState<string | null>(null)
  const [commitPhase, setCommitPhase] = useState<'preparing' | 'saving' | 'updating' | 'failed' | null>(null)
  const [commitSaved, setCommitSaved] = useState(0)
  const [commitTotal, setCommitTotal] = useState(0)
  const [commitImportId, setCommitImportId] = useState<string | null>(null)
  const [resumeOffset, setResumeOffset] = useState(0)
  const [resultFilter, setResultFilter] = useState('')
  const [appliedFilter, setAppliedFilter] = useState('')
  const [resultPage, setResultPage] = useState(1)
  const [isPaging, setIsPaging] = useState(false)
  const [columnChecksExpanded, setColumnChecksExpanded] = useState(false)
  const previewIdRef = useRef<string | null>(null)
  const loadedPageKey = useRef<string | null>(null)
  const appliedFilterRef = useRef('')

  useEffect(() => {
    const loadClients = async () => {
      try {
        const response = await fetch('/api/clients')
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Error al cargar clientes')
        setClients(Array.isArray(data) ? data : [])
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : 'Error al cargar clientes')
      }
    }
    void loadClients()
  }, [])

  const sendWorkbook = async (mode: 'preview' | 'prepare') => {
    if (!selectedFile) return null
    const formData = new FormData()
    formData.append('file', selectedFile)
    formData.append('mode', mode)
    formData.append('received_at', receivedAt)
    formData.append('sampled_at', sampledAt)
    formData.append('sampled_by', sampledBy)
    if (clientId) formData.append('client_id', clientId)
    if (mode === 'preview' && previewIdRef.current) formData.append('previous_preview_id', previewIdRef.current)
    const response = await fetch('/api/soil/imports', { method: 'POST', body: formData })
    const data = await response.json()
    if (!response.ok) {
      const firstIssue = (data.issues as ImportIssue[] | undefined)?.[0]
      throw new Error(
        firstIssue
          ? `${data.error}. ${formatIssueLocation(firstIssue)}: ${firstIssue.message}`
          : readImportError(data, 'No se pudo leer la planilla')
      )
    }
    return data
  }

  const postImportStep = async (body: {
    mode: 'chunk' | 'finish' | 'page'
    importId?: string
    offset?: number
    previewId?: string
    page?: number
    query?: string
  }) => {
    const response = await fetch('/api/soil/imports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(readImportError(data, 'No se pudo guardar'))
    return data
  }

  const saveFrom = async (importId: string, offset: number, total: number) => {
    setCommitPhase('saving')
    let cursor = offset
    while (cursor < total) {
      const chunk = await postImportStep({ mode: 'chunk', importId, offset: cursor })
      cursor = chunk.saved
      setCommitSaved(chunk.saved)
      setResumeOffset(chunk.saved)
      if (chunk.done) break
    }
    setCommitPhase('updating')
    const finished = await postImportStep({
      mode: 'finish',
      importId,
      previewId: previewIdRef.current ?? undefined,
    })
    previewIdRef.current = null
    loadedPageKey.current = null
    setCommitMessage(
      `Se guardaron ${finished.savedResultCount} resultados en ${finished.touchedSampleCount} muestra(s).`
    )
    setPreview(null)
    setSelectedFile(null)
    setCommitPhase(null)
    setCommitImportId(null)
    setCommitSaved(0)
    setResumeOffset(0)
  }

  const handlePreview = async () => {
    setError(null)
    setCommitMessage(null)
    setPreview(null)
    setResultFilter('')
    setResultPage(1)
    setColumnChecksExpanded(false)
    setIsPreviewing(true)
    try {
      const nextPreview = await sendWorkbook('preview')
      if (!nextPreview?.previewId) throw new Error('No se pudo leer la planilla')
      previewIdRef.current = nextPreview.previewId
      loadedPageKey.current = `${nextPreview.previewId}|${nextPreview.page}|`
      appliedFilterRef.current = ''
      setAppliedFilter('')
      setResultPage(nextPreview.page)
      setPreview(nextPreview)
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : 'No se pudo leer la planilla')
    } finally {
      setIsPreviewing(false)
    }
  }

  const handleCommit = async () => {
    setError(null)
    setCommitMessage(null)
    setIsCommitting(true)
    setCommitPhase('preparing')
    setCommitSaved(0)
    setCommitTotal(preview?.resultCount ?? 0)
    setCommitImportId(null)
    setResumeOffset(0)
    try {
      const prepared = await sendWorkbook('prepare')
      if (!prepared?.importId) throw new Error('No se pudo preparar la planilla')
      setCommitImportId(prepared.importId)
      setCommitTotal(prepared.total)
      await saveFrom(prepared.importId, 0, prepared.total)
    } catch (commitError) {
      setCommitPhase('failed')
      setError(commitError instanceof Error ? commitError.message : 'No se pudo guardar')
    } finally {
      setIsCommitting(false)
    }
  }

  const retryCommit = async () => {
    if (!commitImportId) {
      await handleCommit()
      return
    }
    setError(null)
    setIsCommitting(true)
    try {
      await saveFrom(commitImportId, resumeOffset, commitTotal)
    } catch (commitError) {
      setCommitPhase('failed')
      setError(commitError instanceof Error ? commitError.message : 'No se pudo guardar')
    } finally {
      setIsCommitting(false)
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      const nextFilter = resultFilter.trim()
      if (appliedFilterRef.current === nextFilter) return
      appliedFilterRef.current = nextFilter
      setAppliedFilter(nextFilter)
      setResultPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [resultFilter])

  useEffect(() => {
    const previewId = preview?.previewId
    if (!previewId) return
    const requestKey = `${previewId}|${resultPage}|${appliedFilter}`
    if (loadedPageKey.current === requestKey) return
    let cancelled = false
    setIsPaging(true)
    void (async () => {
      try {
        const pageData = await postImportStep({
          mode: 'page',
          previewId,
          page: resultPage,
          query: appliedFilter,
        })
        if (cancelled) return
        loadedPageKey.current = `${previewId}|${pageData.page}|${appliedFilter}`
        setResultPage(pageData.page)
        setPreview((current) =>
          current && current.previewId === previewId
            ? {
                ...current,
                results: pageData.results,
                page: pageData.page,
                pageCount: pageData.pageCount,
                matchCount: pageData.matchCount,
              }
            : current
        )
      } catch (pageError) {
        if (!cancelled) setError(pageError instanceof Error ? pageError.message : 'No se pudo cargar la página')
      } finally {
        if (!cancelled) setIsPaging(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [preview?.previewId, resultPage, appliedFilter])

  const errorIssues = preview?.issues.filter((issue) => issue.severity === 'error') ?? []
  const warningIssues = preview?.issues.filter((issue) => issue.severity === 'warning') ?? []
  const matchCount = preview?.matchCount ?? 0
  const resultPageCount = preview?.pageCount ?? 1
  const safeResultPage = preview?.page ?? resultPage

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <Link href="/suelo" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          Muestras
        </Link>
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-green-100 p-2">
            <FileSpreadsheet className="h-6 w-6 text-green-700" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">Importar resultados</h1>
            <p className="text-sm text-muted-foreground">
              Los resultados se anexan a la muestra con el mismo número. Si el número no existe, se crea
              la muestra con el cliente que elijas.
            </p>
          </div>
        </div>

        <Card className="flex flex-wrap items-center gap-3 p-4">
          <input
            type="file"
            accept=".xlsx"
            onChange={(event) => {
              setSelectedFile(event.target.files?.[0] ?? null)
              setPreview(null)
              setCommitMessage(null)
              setCommitPhase(null)
              setCommitImportId(null)
              setCommitSaved(0)
              setResumeOffset(0)
            }}
            disabled={isCommitting}
            className="text-sm"
            aria-label="Planilla de resultados"
          />
          <Button type="button" onClick={() => void handlePreview()} disabled={!selectedFile || isPreviewing || isCommitting} className="gap-1">
            {isPreviewing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Revisar planilla
          </Button>
        </Card>

        {error ? (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        ) : null}
        {commitMessage ? (
          <div className="flex items-center gap-2 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">
            <CheckCircle2 className="h-4 w-4" />
            {commitMessage}
          </div>
        ) : null}

        {preview ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <SummaryTile label="Resultados nuevos" value={preview.newResultCount} tone={preview.newResultCount > 0 ? 'new' : 'neutral'} />
              <SummaryTile label="Se actualizarán" value={preview.existingResultCount} tone={preview.existingResultCount > 0 ? 'muted' : 'neutral'} />
              <SummaryTile label="Muestras" value={preview.sampleSummaries.length} />
              <SummaryTile label="Errores" value={errorIssues.length} tone={errorIssues.length ? 'error' : 'neutral'} />
              <SummaryTile label="Advertencias" value={warningIssues.length} tone={warningIssues.length ? 'warning' : 'neutral'} />
            </div>

            {errorIssues.length > 0 ? (
              <IssueList
                title="Errores (estas filas no se guardan; corrígelas y vuelve a cargar el archivo)"
                issues={errorIssues}
                tone="error"
              />
            ) : null}
            {warningIssues.length > 0 ? (
              <IssueList title="Advertencias" issues={warningIssues} tone="warning" />
            ) : null}

            {preview.newSampleCodes.length > 0 ? (
              <Card className="space-y-3 p-4 text-sm">
                <p className="font-medium">
                  Estas muestras no existen y se van a crear ({preview.newSampleCodes.length}). El cliente se
                  asigna solo a ellas; las que ya estaban registradas no cambian.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="import-client">Cliente de las muestras nuevas</Label>
                    <select
                      id="import-client"
                      value={clientId}
                      onChange={(event) => setClientId(event.target.value)}
                      className={fieldClassName}
                      disabled={isCommitting}
                      required
                    >
                      <option value="">Selecciona un cliente</option>
                      {clients.map((client) => (
                        <option key={client.id} value={client.id}>
                          {client.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="import-sampled-by">Muestreado por</Label>
                    <select
                      id="import-sampled-by"
                      value={sampledBy}
                      onChange={(event) => setSampledBy(event.target.value as SoilSampledBy)}
                      className={fieldClassName}
                      disabled={isCommitting}
                      required
                    >
                      <option value="client">{SOIL_SAMPLED_BY_LABELS.client}</option>
                      <option value="lab">{SOIL_SAMPLED_BY_LABELS.lab}</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="import-received">Fecha de recepción</Label>
                    <input
                      id="import-received"
                      type="date"
                      value={receivedAt}
                      onChange={(event) => setReceivedAt(event.target.value)}
                      className={fieldClassName}
                      disabled={isCommitting}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="import-sampled">Toma de muestra</Label>
                    <input
                      id="import-sampled"
                      type="date"
                      value={sampledAt}
                      onChange={(event) => setSampledAt(event.target.value)}
                      className={fieldClassName}
                      disabled={isCommitting}
                      required
                    />
                  </div>
                </div>
              </Card>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                onClick={() => void (commitPhase === 'failed' ? retryCommit() : handleCommit())}
                disabled={
                  isCommitting ||
                  (commitPhase !== 'failed' &&
                    (preview.resultCount === 0 ||
                      (preview.newSampleCodes.length > 0 && (!clientId || !receivedAt || !sampledAt || !sampledBy))))
                }
                className="gap-1"
              >
                {isCommitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {commitPhase === 'failed'
                  ? 'Reintentar'
                  : preview.newResultCount === 0
                    ? `Actualizar ${preview.existingResultCount} resultados`
                    : `Guardar ${preview.newResultCount} resultados nuevos`}
              </Button>
            </div>

            {commitPhase ? (
              <Card className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{commitStatusLabel(commitPhase, commitImportId, commitSaved, commitTotal)}</span>
                  {commitPhase === 'saving' || (commitPhase === 'failed' && commitImportId) ? (
                    <span className="text-muted-foreground">
                      {commitTotal === 0 ? 0 : Math.round((commitSaved / commitTotal) * 100)}%
                    </span>
                  ) : null}
                </div>
                {commitPhase === 'saving' || (commitPhase === 'failed' && commitImportId) ? (
                  <div
                    className="h-2 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={commitTotal}
                    aria-valuenow={commitSaved}
                    aria-label="Resultados guardados"
                  >
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${commitTotal === 0 ? 0 : Math.min(100, (commitSaved / commitTotal) * 100)}%` }}
                    />
                  </div>
                ) : commitPhase === 'failed' ? null : (
                  <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="h-full w-full animate-pulse bg-primary/40" />
                  </div>
                )}
              </Card>
            ) : null}

            {preview.resultCount > 0 ? (
              <Card className="overflow-hidden">
                <div className="border-b border-gray-100 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm font-medium">
                      Vista previa de resultados
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        {appliedFilter
                          ? `${formatImportCount(matchCount)} coincidencias`
                          : `${formatImportCount(preview.resultCount)} resultados`}
                        {isPaging ? ' · Cargando…' : ''}
                      </span>
                    </span>
                    <div className="relative w-full sm:w-72">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <input
                        type="search"
                        value={resultFilter}
                        onChange={(event) => setResultFilter(event.target.value)}
                        placeholder="Filtrar por muestra u hoja"
                        className={`${fieldClassName} pl-9`}
                        aria-label="Filtrar por muestra u hoja"
                        disabled={isCommitting}
                      />
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Muestra</TableHead>
                        <TableHead>Submuestra</TableHead>
                        <TableHead>Análisis</TableHead>
                        <TableHead>Valor</TableHead>
                        <TableHead>Unidad</TableHead>
                        <TableHead>Base</TableHead>
                        <TableHead>Origen</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.results.map((result) => (
                        <TableRow
                          key={`${result.sheetName}-${result.rowNumber}-${result.sampleCode}-${result.subsampleNumber}-${result.analysisId}`}
                        >
                          <TableCell>{result.sampleCode}</TableCell>
                          <TableCell>{result.subsampleNumber}</TableCell>
                          <TableCell>
                            {result.analysisTitle}
                            {result.alreadyExists ? (
                              <span className="block text-xs text-amber-700">Se actualizará</span>
                            ) : result.createsSample ? (
                              <span className="block text-xs text-muted-foreground">Muestra nueva</span>
                            ) : (
                              <span className="block text-xs text-green-700">Nuevo</span>
                            )}
                          </TableCell>
                          <TableCell title={`Celda: ${result.rawValue}`}>{formatSoilResultValue(result)}</TableCell>
                          <TableCell>{result.unit ?? '—'}</TableCell>
                          <TableCell>{result.basis ?? '—'}</TableCell>
                          <TableCell className="text-muted-foreground">{resultOrigin(result)}</TableCell>
                        </TableRow>
                      ))}
                      {matchCount === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                            Ningún resultado coincide con ese filtro
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </TableBody>
                  </Table>
                </div>
                {matchCount > PREVIEW_PAGE_SIZE ? (
                  <div className="flex flex-col gap-3 border-t border-gray-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-muted-foreground">
                      Mostrando {(safeResultPage - 1) * PREVIEW_PAGE_SIZE + 1}–
                      {Math.min(safeResultPage * PREVIEW_PAGE_SIZE, matchCount)} de {formatImportCount(matchCount)}
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isPaging || safeResultPage <= 1}
                        onClick={() => setResultPage((page) => Math.max(1, page - 1))}
                      >
                        Anterior
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        Página {safeResultPage} de {resultPageCount}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isPaging || safeResultPage >= resultPageCount}
                        onClick={() => setResultPage((page) => Math.min(resultPageCount, page + 1))}
                      >
                        Siguiente
                      </Button>
                    </div>
                  </div>
                ) : null}
              </Card>
            ) : null}

            {preview.columnChecks.length > 0 ? (
              <Card className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => setColumnChecksExpanded((prev) => !prev)}
                  className="flex w-full items-center gap-2 border-b border-gray-100 px-4 py-3 text-sm font-medium"
                >
                  Columnas leídas (confirma que el encabezado corresponde al análisis)
                  <ChevronDown
                    className={`ml-auto h-4 w-4 transition-transform ${columnChecksExpanded ? 'rotate-180' : ''}`}
                  />
                </button>
                {columnChecksExpanded ? (
                  <div className="max-h-80 overflow-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Análisis</TableHead>
                          <TableHead>Pestaña</TableHead>
                          <TableHead>Columna</TableHead>
                          <TableHead>Encabezado en la planilla</TableHead>
                          <TableHead className="text-right">Resultados</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {preview.columnChecks.map((columnCheck) => (
                          <TableRow key={columnCheck.analysisId}>
                            <TableCell>{columnCheck.reportTitle}</TableCell>
                            <TableCell>{columnCheck.sheetName}</TableCell>
                            <TableCell>{columnCheck.column}</TableCell>
                            <TableCell className="text-muted-foreground">{columnCheck.headerText ?? '—'}</TableCell>
                            <TableCell className="text-right">{columnCheck.resultCount}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : null}
              </Card>
            ) : null}
          </>
        ) : null}
      </div>
    </DashboardLayout>
  )
}

function SummaryTile({
  label,
  value,
  tone = 'neutral',
}: {
  label: string
  value: number
  tone?: 'neutral' | 'error' | 'warning' | 'new' | 'muted'
}) {
  const toneClassName =
    tone === 'error'
      ? 'text-red-700'
      : tone === 'warning'
        ? 'text-amber-700'
        : tone === 'new'
          ? 'text-green-700'
          : tone === 'muted'
            ? 'text-muted-foreground'
            : 'text-foreground'
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold ${toneClassName}`}>{value}</p>
    </Card>
  )
}

function IssueList({ title, issues, tone }: { title: string; issues: ImportIssue[]; tone: 'error' | 'warning' }) {
  const [expanded, setExpanded] = useState(false)
  const Icon = tone === 'error' ? XCircle : AlertTriangle
  const toneClassName =
    tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800'
  return (
    <div className={`rounded-md border px-4 py-3 text-sm ${toneClassName}`}>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center gap-1 font-medium"
      >
        <Icon className="h-4 w-4" />
        <span>{title}</span>
        <span className="ml-auto flex items-center gap-1 text-muted-foreground">
          {issues.length}
          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {expanded ? (
        <ul className="mt-2 max-h-64 space-y-1 overflow-auto">
          {issues.map((issue, issueIndex) => (
            <li key={`${issue.code}-${issue.sheetName}-${issue.rowNumber}-${issueIndex}`}>
              <span className="font-medium">{formatIssueLocation(issue)}:</span> {issue.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
