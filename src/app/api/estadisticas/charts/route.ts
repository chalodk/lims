import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/auth/api-auth'

const MONTHS_BACK = 3

/** Etiquetas para valores típicos de `test_area` (tipo de análisis). */
const ANALYSIS_AREA_LABELS: Record<string, string> = {
  nematologia: 'Nematología',
  fitopatologia: 'Fitopatología',
  virologia: 'Virología',
  deteccion_precoz: 'Detección precoz'
}

function formatTestAreaLabel(raw: string | null): { typeKey: string; label: string } {
  if (raw === null || String(raw).trim() === '') {
    return { typeKey: '__uncategorized__', label: 'Sin especificar' }
  }
  const trimmed = String(raw).trim()
  const normalized = trimmed.toLowerCase()
  const label =
    ANALYSIS_AREA_LABELS[normalized] ??
    normalized
      .split('_')
      .filter(Boolean)
      .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join(' ')
  return { typeKey: normalized, label }
}

function rollingMonthKeysUtc(): string[] {
  const keys: string[] = []
  const now = new Date()
  for (let i = MONTHS_BACK; i >= 0; i--) {
    const reference = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    keys.push(
      `${reference.getUTCFullYear()}-${String(reference.getUTCMonth() + 1).padStart(2, '0')}`
    )
  }
  return keys
}

function formatMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const date = new Date(year, month - 1, 1)
  return new Intl.DateTimeFormat('es', { month: 'short', year: 'numeric' }).format(date)
}

function monthKeyFromTimestamp(iso: string | null): string | null {
  if (!iso) return null
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return null
  return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, '0')}`
}

function monthKeyFromReceivedDate(receivedDate: string | null): string | null {
  if (!receivedDate || typeof receivedDate !== 'string') return null
  const trimmed = receivedDate.trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 7)
  }
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return null
  return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Tiempo de ingreso de la muestra al laboratorio (ms desde epoch). */
function sampleIngressTimeMs(sample: {
  received_at: string | null
  received_date: string | null
} | null): number | null {
  if (!sample) return null
  if (sample.received_at) {
    const parsed = Date.parse(sample.received_at)
    return Number.isNaN(parsed) ? null : parsed
  }
  if (sample.received_date) {
    const raw = sample.received_date.trim()
    let parsed = Date.parse(raw)
    if (!Number.isNaN(parsed)) return parsed
    parsed = Date.parse(`${raw}T12:00:00.000Z`)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

/**
 * Promedio en horas: validation_date del resultado menos ingreso de muestra.
 * Solo muestras cuyo ingreso (received_at / received_date) cae en el mes calendario en curso.
 */
type SampleIngressSlice = {
  received_at: string | null
  received_date: string | null
}

type ValidatedLeadRow = {
  validation_date: string | null
  samples: SampleIngressSlice | SampleIngressSlice[] | null
}

function currentCalendarMonthBoundsMs(referenceDate: Date = new Date()): {
  startMs: number
  endMs: number
} {
  const start = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 1, 0, 0, 0, 0)
  const end = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + 1, 1, 0, 0, 0, 0)
  return { startMs: start.getTime(), endMs: end.getTime() }
}

function computeAverageValidationLeadHours(
  rows: ValidatedLeadRow[],
  monthBounds: { startMs: number; endMs: number } = currentCalendarMonthBoundsMs()
): { averageHours: number; resultCount: number } {
  let totalHours = 0
  let usedCount = 0
  for (const row of rows) {
    const sampleRaw = row.samples
    const sample = Array.isArray(sampleRaw) ? sampleRaw[0] ?? null : sampleRaw
    const ingressMs = sampleIngressTimeMs(sample)
    const validationMs = row.validation_date ? Date.parse(row.validation_date) : NaN
    if (ingressMs === null || Number.isNaN(validationMs)) continue
    // KPI acotado al mes en curso por fecha de ingreso de la muestra
    if (ingressMs < monthBounds.startMs || ingressMs >= monthBounds.endMs) continue
    const deltaMs = validationMs - ingressMs
    if (deltaMs < 0) continue
    totalHours += deltaMs / (1000 * 60 * 60)
    usedCount += 1
  }
  if (usedCount === 0) {
    return { averageHours: 0, resultCount: 0 }
  }
  return {
    averageHours: Math.round((totalHours / usedCount) * 10) / 10,
    resultCount: usedCount
  }
}

async function fetchAllPages<T>(
  fetchRange: (
    fromInclusive: number,
    toInclusive: number
  ) => Promise<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const pageSize = 1000
  let fromInclusive = 0
  const accumulated: T[] = []
  while (true) {
    const toInclusive = fromInclusive + pageSize - 1
    const { data, error } = await fetchRange(fromInclusive, toInclusive)
    if (error) {
      throw error
    }
    const chunk = data ?? []
    accumulated.push(...chunk)
    if (chunk.length < pageSize) break
    fromInclusive += pageSize
  }
  return accumulated
}

export const GET = withAuth(async (_request, { user, supabase }) => {
  try {
    const { data: userData } = await supabase
      .from('users')
      .select('company_id')
      .eq('id', user.id)
      .single()

    const companyId = userData?.company_id ?? undefined

    const monthSequence = rollingMonthKeysUtc()
    const oldestKey = monthSequence[0]
    const [oldestYearStr, oldestMonthStr] = oldestKey.split('-')
    const rangeStartIso = new Date(
      Date.UTC(Number(oldestYearStr), Number(oldestMonthStr) - 1, 1, 0, 0, 0, 0)
    ).toISOString()

    const leadTimeMonthBounds = currentCalendarMonthBoundsMs()
    const validationDateStartIso = new Date(leadTimeMonthBounds.startMs).toISOString()

    // Lecturas independientes en paralelo: una sola espera en vez de tres secuenciales.
    const sampleRowsPromise = fetchAllPages<{ created_at: string | null; received_date: string | null }>(
      async (fromInclusive, toInclusive) => {
        let query = supabase
          .from('samples')
          .select('created_at, received_date')
          .gte('created_at', rangeStartIso)
          .range(fromInclusive, toInclusive)

        if (companyId) {
          query = query.eq('company_id', companyId)
        }

        return query
      }
    )

    const resultRowsPromise = fetchAllPages<{ test_area: string | null }>(
      async (fromInclusive, toInclusive) => {
        if (companyId) {
          return supabase
            .from('results')
            .select('test_area, samples!inner(company_id)')
            .eq('samples.company_id', companyId)
            .range(fromInclusive, toInclusive)
        }
        return supabase.from('results').select('test_area').range(fromInclusive, toInclusive)
      }
    )

    const validatedLeadRowsPromise = fetchAllPages<ValidatedLeadRow>(async (fromInclusive, toInclusive) => {
      if (companyId) {
        return supabase
          .from('results')
          .select(
            `
            validation_date,
            samples!inner ( received_at, received_date, company_id )
          `
          )
          .eq('status', 'validated')
          .not('validation_date', 'is', null)
          .gte('validation_date', validationDateStartIso)
          .eq('samples.company_id', companyId)
          .range(fromInclusive, toInclusive)
      }
      return supabase
        .from('results')
        .select(
          `
          validation_date,
          samples ( received_at, received_date )
        `
        )
        .eq('status', 'validated')
        .not('validation_date', 'is', null)
        .gte('validation_date', validationDateStartIso)
        .range(fromInclusive, toInclusive)
    })

    const [sampleRows, resultRows, validatedLeadRows] = await Promise.all([
      sampleRowsPromise,
      resultRowsPromise,
      validatedLeadRowsPromise,
    ])

    const countsByMonth = new Map<string, number>()
    for (const key of monthSequence) {
      countsByMonth.set(key, 0)
    }

    for (const row of sampleRows) {
      let key = monthKeyFromTimestamp(row.created_at)
      if (!key || !countsByMonth.has(key)) {
        key = monthKeyFromReceivedDate(row.received_date)
      }
      if (key && countsByMonth.has(key)) {
        countsByMonth.set(key, (countsByMonth.get(key) ?? 0) + 1)
      }
    }

    const samplesByMonth = monthSequence.map((monthKey) => ({
      monthKey,
      label: formatMonthLabel(monthKey),
      count: countsByMonth.get(monthKey) ?? 0
    }))

    const analysisTypeCounts = new Map<string, { label: string; count: number }>()
    for (const row of resultRows) {
      const { typeKey, label } = formatTestAreaLabel(row.test_area)
      const existing = analysisTypeCounts.get(typeKey)
      if (existing) {
        existing.count += 1
      } else {
        analysisTypeCounts.set(typeKey, { label, count: 1 })
      }
    }

    const resultsByType = Array.from(analysisTypeCounts.entries())
      .map(([typeKey, meta]) => ({
        typeKey,
        label: meta.label,
        count: meta.count
      }))
      .sort((a, b) => b.count - a.count)

    // El KPI se acota en memoria a muestras ingresadas en el mes en curso; el
    // límite inferior por validation_date no descarta filas (validation >= ingreso).
    const { averageHours, resultCount } = computeAverageValidationLeadHours(
      validatedLeadRows,
      leadTimeMonthBounds
    )

    return NextResponse.json({
      samplesByMonth,
      resultsByType,
      averageLeadTimeHours: averageHours,
      averageLeadTimeResultCount: resultCount
    })
  } catch (error) {
    console.error('Error fetching chart statistics:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
