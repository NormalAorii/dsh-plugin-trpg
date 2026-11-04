/**
 * dsh-plugin-trpg / live/cache
 *
 * Small in-memory TTL cache so repeated QQ questions don't hammer external
 * sites. Cached values are plain JSON-able records.
 * @module dsh-plugin-trpg/live/cache
 */

const buckets = new Map()

/**
 * @template T
 * @param {string} key
 * @param {number} ttlMs
 * @param {() => Promise<T>} loader
 * @returns {Promise<T>}
 */
export async function cached(key, ttlMs, loader) {
  const now = Date.now()
  const hit = buckets.get(key)
  if (hit && hit.expires > now) return hit.value
  try {
    const value = await loader()
    buckets.set(key, { value, expires: now + ttlMs })
    return value
  } catch (error) {
    // Serve stale data on network failure if we have any.
    if (hit) return hit.value
    throw error
  }
}

/** Drop a single cache entry (used by trpg_meta refresh). */
export function invalidate(key) {
  buckets.delete(key)
}

/** Drop everything. */
export function clearCache() {
  buckets.clear()
}

/** Cache diagnostics for trpg_meta. */
export function cacheStats() {
  const now = Date.now()
  return [...buckets.entries()].map(([key, value]) => ({
    key,
    live: value.expires > now,
    expiresInSec: Math.max(0, Math.round((value.expires - now) / 1000)),
  }))
}
