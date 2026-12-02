import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { readSoilWorkbook } from './workbookReader'

async function workbookBytes(build: (workbook: ExcelJS.Workbook) => void): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  build(workbook)
  const written = await workbook.xlsx.writeBuffer()
  return Buffer.from(written)
}

describe('readSoilWorkbook', () => {
  it('reads numbers, shared strings, cached formulas, rich text and errors', async () => {
    const bytes = await workbookBytes((workbook) => {
      const sheet = workbook.addWorksheet('pH')
      sheet.getCell('A1').value = 'Muestra'
      sheet.getCell('B1').value = 'Nº Muestra'
      sheet.getCell('C2').value = 7.13
      sheet.getCell('A2').value = 1767
      sheet.getCell('D2').value = { formula: '1+1', result: 2 }
      sheet.getCell('E2').value = { richText: [{ text: 'Base ' }, { text: 'seca' }] }
      sheet.getCell('F2').value = { formula: '1/0', result: { error: '#DIV/0!' } }
      sheet.getCell('AA3').value = 4
    })

    const sheets = await readSoilWorkbook(bytes)
    assert.equal(sheets.length, 1)
    assert.equal(sheets[0].name, 'pH')
    assert.equal(sheets[0].rows.get(1)?.get('A'), 'Muestra')
    assert.equal(sheets[0].rows.get(2)?.get('C'), 7.13)
    assert.equal(sheets[0].rows.get(2)?.get('A'), 1767)
    assert.equal(sheets[0].rows.get(2)?.get('D'), 2)
    assert.equal(sheets[0].rows.get(2)?.get('E'), 'Base seca')
    assert.equal(sheets[0].rows.get(2)?.get('F'), '#DIV/0!')
    assert.equal(sheets[0].rows.get(3)?.get('AA'), 4)
    assert.equal(sheets[0].rows.get(2)?.has('B'), false)
  })

  it('keeps every sheet name, including spaces', async () => {
    const bytes = await workbookBytes((workbook) => {
      workbook.addWorksheet(' Al extractable').getCell('N2').value = 4.3
      workbook.addWorksheet('CaCO3 Eq').getCell('J27').value = 1.22
    })

    const sheets = await readSoilWorkbook(bytes)
    assert.deepEqual(
      sheets.map((sheet) => [sheet.name, [...(sheet.rows.get(sheet.name === 'CaCO3 Eq' ? 27 : 2)?.entries() ?? [])]]),
      [
        [' Al extractable', [['N', 4.3]]],
        ['CaCO3 Eq', [['J', 1.22]]],
      ]
    )
  })

  it('rejects a file that is not an xlsx', async () => {
    await assert.rejects(() => readSoilWorkbook(Buffer.from('no es un excel')))
  })
})
