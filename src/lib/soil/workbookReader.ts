import JSZip from 'jszip'
import type { SoilCellPrimitive, SoilSheetGrid } from './importPreview'

/**
 * Lee solo los valores de las celdas.
 * ExcelJS también interpreta estilos, dibujos e imágenes: en una planilla de
 * laboratorio eso tarda lo suficiente para que la función corte con un 500.
 */
export async function readSoilWorkbook(fileBytes: ArrayBuffer | Buffer): Promise<SoilSheetGrid[]> {
  const zip = await JSZip.loadAsync(fileBytes)
  const workbookXml = await readZipText(zip, 'xl/workbook.xml')
  const relationshipsXml = await readZipText(zip, 'xl/_rels/workbook.xml.rels')
  if (!workbookXml || !relationshipsXml) {
    throw new Error('La planilla no tiene el libro de Excel')
  }

  const sharedStringsXml = await readZipText(zip, 'xl/sharedStrings.xml')
  const sharedStrings = sharedStringsXml ? readSharedStrings(sharedStringsXml) : []
  const worksheetPathByRelationship = readWorksheetPaths(relationshipsXml)
  const sheets: SoilSheetGrid[] = []

  for (const sheet of readSheetIndex(workbookXml)) {
    const worksheetPath = worksheetPathByRelationship.get(sheet.relationshipId)
    if (!worksheetPath) continue
    const worksheetXml = await readZipText(zip, worksheetPath)
    if (!worksheetXml) continue
    sheets.push({ name: sheet.name, rows: readSheetGrid(worksheetXml, sharedStrings) })
  }

  return sheets
}

async function readZipText(zip: JSZip, path: string): Promise<string | null> {
  const normalizedPath = path.replace(/^\//, '')
  const entry = zip.file(normalizedPath) ?? zip.file(`/${normalizedPath}`)
  if (!entry) return null
  return entry.async('string')
}

function readSheetIndex(workbookXml: string): { name: string; relationshipId: string }[] {
  const sheets: { name: string; relationshipId: string }[] = []
  for (const tag of workbookXml.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const attributes = readAttributes(tag[0])
    const relationshipId = attributes['r:id']
    if (!attributes.name || !relationshipId) continue
    sheets.push({ name: attributes.name, relationshipId })
  }
  return sheets
}

function readWorksheetPaths(relationshipsXml: string): Map<string, string> {
  const pathByRelationship = new Map<string, string>()
  for (const tag of relationshipsXml.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const attributes = readAttributes(tag[0])
    if (!attributes.Type?.endsWith('/worksheet') || !attributes.Id || !attributes.Target) continue
    pathByRelationship.set(attributes.Id, normalizeWorksheetPath(attributes.Target))
  }
  return pathByRelationship
}

function normalizeWorksheetPath(target: string): string {
  const cleaned = decodeURIComponent(target).replace(/\\/g, '/').replace(/^\//, '')
  if (cleaned.startsWith('xl/')) return cleaned
  const withoutParent = cleaned.replace(/^(\.\.\/)+/, '')
  return `xl/${withoutParent}`
}

function readSharedStrings(sharedStringsXml: string): string[] {
  const strings: string[] = []
  for (const item of sharedStringsXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) {
    strings.push(item[1] ? readInlineText(item[1]) : '')
  }
  return strings
}

function readInlineText(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, '')
  const parts = [...withoutPhonetic.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
  return decodeXml(parts.map((part) => part[1]).join(''))
}

function readSheetGrid(
  worksheetXml: string,
  sharedStrings: string[]
): Map<number, Map<string, SoilCellPrimitive>> {
  const rows = new Map<number, Map<string, SoilCellPrimitive>>()
  for (const match of worksheetXml.matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attributes = readAttributes(match[1])
    const location = attributes.r ? splitCellRef(attributes.r) : null
    if (!location) continue
    const primitive = readCellValue(attributes, match[2] ?? '', sharedStrings)
    if (primitive === null || primitive === '') continue
    const cells = rows.get(location.row) ?? new Map<string, SoilCellPrimitive>()
    cells.set(location.column, primitive)
    rows.set(location.row, cells)
  }
  return rows
}

function readCellValue(
  attributes: Record<string, string>,
  innerXml: string,
  sharedStrings: string[]
): SoilCellPrimitive | null {
  const cellType = attributes.t
  if (cellType === 'inlineStr') {
    const text = readInlineText(innerXml)
    return text === '' ? null : text
  }

  const valueMatch = innerXml.match(/<v[^>]*>([\s\S]*?)<\/v>/)
  if (!valueMatch) return null
  const rawValue = decodeXml(valueMatch[1]).trim()
  if (rawValue === '') return null

  if (cellType === 's') {
    const sharedString = sharedStrings[Number(rawValue)]
    return sharedString ? sharedString : null
  }
  if (cellType === 'b') return rawValue === '1' ? 'true' : 'false'
  if (cellType === 'e') return rawValue.startsWith('#') ? rawValue : `#${rawValue}`
  if (cellType === 'str') return rawValue
  if (cellType === 'd') return rawValue.slice(0, 10)

  const numericValue = Number(rawValue)
  return Number.isFinite(numericValue) ? numericValue : rawValue
}

function splitCellRef(reference: string): { column: string; row: number } | null {
  const match = reference.replace(/\$/g, '').match(/^([A-Z]+)(\d+)$/i)
  if (!match) return null
  const row = Number(match[2])
  return row > 0 ? { column: match[1].toUpperCase(), row } : null
}

function readAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const match of tag.matchAll(/([:\w]+)="([^"]*)"/g)) {
    attributes[match[1]] = decodeXml(match[2])
  }
  return attributes
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const codePoint = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    }
    if (body.startsWith('#')) {
      const codePoint = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity
    }
    if (body === 'amp') return '&'
    if (body === 'lt') return '<'
    if (body === 'gt') return '>'
    if (body === 'quot') return '"'
    if (body === 'apos') return "'"
    return entity
  })
}
