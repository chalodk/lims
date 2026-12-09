export const PREVIEW_PAGE_SIZE = 50

export function pagePreviewResults<T extends { sampleCode: string; sheetName: string }>(
  results: T[],
  input: { page: number; query?: string; pageSize?: number }
): { results: T[]; matchCount: number; page: number; pageCount: number } {
  const pageSize = input.pageSize && input.pageSize > 0 ? input.pageSize : PREVIEW_PAGE_SIZE
  const query = (input.query ?? '').trim().toLowerCase()
  const matched = query
    ? results.filter(
        (result) =>
          result.sampleCode.toLowerCase().includes(query) || result.sheetName.toLowerCase().includes(query)
      )
    : results
  const pageCount = Math.max(1, Math.ceil(matched.length / pageSize))
  const requestedPage = Number.isInteger(input.page) && input.page > 0 ? input.page : 1
  const page = Math.min(requestedPage, pageCount)
  const start = (page - 1) * pageSize
  return {
    results: matched.slice(start, start + pageSize),
    matchCount: matched.length,
    page,
    pageCount,
  }
}
