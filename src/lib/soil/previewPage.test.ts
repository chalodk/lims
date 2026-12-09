import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { pagePreviewResults } from './previewPage'

const rows = [
  { sampleCode: '1850', sheetName: 'AIA' },
  { sampleCode: '1851', sheetName: 'AIA' },
  { sampleCode: '1900', sheetName: 'pH' },
]

describe('pagePreviewResults', () => {
  it('returns one page of the full list', () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      sampleCode: String(1000 + index),
      sheetName: 'AIA',
    }))
    const page = pagePreviewResults(many, { page: 2 })
    assert.equal(page.matchCount, 120)
    assert.equal(page.pageCount, 3)
    assert.equal(page.results.length, 50)
    assert.equal(page.results[0]?.sampleCode, '1050')
  })

  it('filters by sample code or sheet across the whole list before paging', () => {
    const page = pagePreviewResults(rows, { page: 1, query: ' aia ' })
    assert.equal(page.matchCount, 2)
    assert.deepEqual(
      page.results.map((result) => result.sampleCode),
      ['1850', '1851']
    )
    assert.equal(pagePreviewResults(rows, { page: 1, query: '1900' }).matchCount, 1)
  })

  it('clamps a page past the end and treats an empty match as page 1', () => {
    assert.equal(pagePreviewResults(rows, { page: 9 }).page, 1)
    const empty = pagePreviewResults(rows, { page: 4, query: 'no-existe' })
    assert.equal(empty.matchCount, 0)
    assert.equal(empty.page, 1)
    assert.deepEqual(empty.results, [])
  })
})
