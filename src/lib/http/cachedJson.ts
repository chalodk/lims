interface CacheEntry {
  expiresAt: number
  promise: Promise<unknown>
}

const cache = new Map<string, CacheEntry>()

export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000

function pruneExpired(now: number): void {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(key)
    }
  }
}

/**
 * GET + JSON con caché TTL y single-flight a nivel de módulo.
 *
 * - Si hay una promesa en curso para `key`, se devuelve esa misma (dedupe).
 * - Si hay un valor fresco (dentro del TTL), se devuelve sin re-fetch.
 * - Las entradas expiran por TTL y se barren en cada acceso, así la memoria
 *   no crece de forma indefinida.
 * - Los errores no se cachean: se elimina la entrada para que un retry re-intente.
 */
export function cachedJson<T>(
  key: string,
  url: string,
  ttlMs: number = DEFAULT_CACHE_TTL_MS,
  fallbackError?: string
): Promise<T> {
  const now = Date.now()
  pruneExpired(now)

  const existing = cache.get(key)
  if (existing && existing.expiresAt > now) {
    return existing.promise as Promise<T>
  }

  const promise = (async () => {
    const response = await fetch(url)
    const data = await response.json()
    if (!response.ok) {
      const message =
        (data as { error?: string } | null)?.error ??
        fallbackError ??
        `Request failed (${response.status})`
      throw new Error(message)
    }
    return data as T
  })()

  cache.set(key, { expiresAt: now + ttlMs, promise })

  promise.catch(() => {
    if (cache.get(key)?.promise === promise) {
      cache.delete(key)
    }
  })

  return promise
}
