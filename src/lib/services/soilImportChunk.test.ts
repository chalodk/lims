import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { SOIL_RESULT_CHUNK_SIZE, soilImportChunkBounds } from './soilService'

describe('soilImportChunkBounds', () => {
  it('covers the plan in fixed batches and marks the last one done', () => {
    const first = soilImportChunkBounds(450, 0)
    const second = soilImportChunkBounds(450, SOIL_RESULT_CHUNK_SIZE)
    const last = soilImportChunkBounds(450, 400)

    assert.deepEqual(first, { start: 0, end: 200, saved: 200, done: false })
    assert.deepEqual(second, { start: 200, end: 400, saved: 400, done: false })
    assert.deepEqual(last, { start: 400, end: 450, saved: 450, done: true })
  })

  it('rejects an offset past the total and a non-integer offset', () => {
    assert.equal(soilImportChunkBounds(10, 11), null)
    assert.equal(soilImportChunkBounds(10, 1.5), null)
    assert.equal(soilImportChunkBounds(10, -1), null)
  })

  it('treats an offset equal to the total as an empty finished batch', () => {
    assert.deepEqual(soilImportChunkBounds(10, 10), { start: 10, end: 10, saved: 10, done: true })
  })
})
