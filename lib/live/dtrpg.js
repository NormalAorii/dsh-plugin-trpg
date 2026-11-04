/**
 * dsh-plugin-trpg / live/dtrpg
 *
 * DriveThruRPG + DMs Guild newest-items RSS. Both storefronts expose the same
 * feed format, sorted newest-first, and ignore sort/filter query params — so
 * "free" / "cheap" / keyword filtering happens client-side on the parsed price.
 * Falls back to a packaged snapshot (data/dtrpg-snapshot.json) when offline.
 * @module dsh-plugin-trpg/live/dtrpg
 */

import { readFileSync } from 'node:fs'
import { requestText, oneLine } from '../core.js'
import { cached } from './cache.js'
import { pickTag, plainText, unwrapCdata, parseDate, ymd } from './feed.js'

const TTL = 30 * 60 * 1000

const FEEDS = {
  dtrpg: { url: 'https://www.drivethrurpg.com/rss.php', label: 'DriveThruRPG', host: 'https://www.drivethrurpg.com' },
  dmsguild: { url: 'https://www.dmsguild.com/rss.php', label: "DMs Guild", host: 'https://www.dmsguild.com' },
}

const SNAPSHOT_URL = new URL('../../data/dtrpg-snapshot.json', import.meta.url)

/** Extract a dollar amount from a DTRPG price string. */
export function parsePrice(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  if (/free|pay what you want|pwyw/i.test(raw)) return 0
  const match = /([0-9]+(?:\.[0-9]+)?)/.exec(raw.replace(/,/g, ''))
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  // "$191.87" is a bundle/print price; the item is still what the feed says.
  return Math.round(value * 100) / 100
}

/** Parse one raw `<item>` block from the storefront feed. */
export function parseStoreItem(chunk, source) {
  const info = FEEDS[source] ?? FEEDS.dtrpg
  const description = unwrapCdata((/<description>([\s\S]*?)<\/description>/i.exec(chunk) ?? [])[1] ?? '')
  const publisher = plainText((/<b>Publisher<\/b>:\s*([^<]*)/i.exec(description) ?? [])[1] ?? '')
  const priceRaw = (/(?:<strong>)?Price(?:<\/strong>)?:\s*([^<]*(?:<[^>]+>)?[^<]*)/i.exec(description) ?? [])[1] ?? ''
  const meta = plainText(priceRaw)
  const priceText = (/([^<]*\$[0-9.,]+[^<]*)|\bFree\b/i.exec(meta) ?? [])[0] ?? meta
  const dateRaw = pickTag(chunk, 'pubDate')
  const date = parseDate(dateRaw)
  let summary = plainText(description, 760)
  if (publisher) {
    const escaped = publisher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    summary = summary.replace(new RegExp(`^Publisher\\s*[:：]\\s*${escaped}\\s*`, 'i'), '')
  }
  summary = summary.replace(/^Publisher\s*[:：]\s*/i, '').replace(/\bPrice\s*[:：].*$/i, '')
  return {
    source,
    sourceLabel: info.label,
    title: plainText(pickTag(chunk, 'title')),
    url: plainText(pickTag(chunk, 'link')),
    publisher,
    price: parsePrice(priceText),
    priceText: oneLine(priceText),
    summary: oneLine(summary).slice(0, 520),
    date: date ? ymd(date) : '',
    dateRaw,
  }
}

/** Fetch the newest items for one storefront. */
async function fetchStore(source, limit) {
  const info = FEEDS[source] ?? FEEDS.dtrpg
  const cacheKey = `dtrpg:${source}:${limit}`
  return cached(cacheKey, TTL, async () => {
    try {
      const xml = await requestText(info.url, { timeoutMs: 20000, headers: { accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' } })
      const chunks = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((match) => match[1])
      if (!chunks.length) throw new Error('RSS 中没有条目')
      const items = chunks.slice(0, Math.max(limit, 25)).map((chunk) => parseStoreItem(chunk, source)).filter((item) => item.title && item.url)
      if (!items.length) throw new Error('解析不到条目')
      return { items, source, live: true, fetchedAt: new Date().toISOString() }
    } catch (error) {
      const snapshot = loadSnapshot()
      if (snapshot && snapshot[source]?.length) {
        return { items: snapshot[source], source, live: false, error: oneLine(error instanceof Error ? error.message : error), fetchedAt: snapshot.updatedAt ?? null }
      }
      throw error
    }
  })
}

let snapshotCache
function loadSnapshot() {
  if (snapshotCache !== undefined) return snapshotCache
  try {
    snapshotCache = JSON.parse(readFileSync(SNAPSHOT_URL, 'utf8'))
  } catch {
    snapshotCache = null
  }
  return snapshotCache
}

/**
 * Newest storefront products with optional free / cheap / keyword filters.
 * @param {{source?: string, limit?: number, free?: boolean, cheap?: boolean, keyword?: string}} options
 */
export async function fetchDtrpg(options = {}) {
  const sources = options.source === 'dmsguild' ? ['dmsguild']
    : options.source === 'all' ? ['dtrpg', 'dmsguild']
      : ['dtrpg']
  const limit = Math.min(25, Math.max(1, Math.trunc(Number(options.limit) || 10)))
  const keyword = String(options.keyword ?? '').trim().toLowerCase()
  const results = []
  const errors = []
  for (const source of sources) {
    try {
      results.push(await fetchStore(source, 25))
    } catch (error) {
      errors.push(`${FEEDS[source].label}：${oneLine(error instanceof Error ? error.message : error)}`)
    }
  }
  if (!results.length) throw new Error(errors.join('；') || 'DriveThruRPG 抓取失败')
  let items = results.flatMap((result) => result.items)
  if (options.free) items = items.filter((item) => item.price === 0)
  if (options.cheap) items = items.filter((item) => item.price !== null && item.price <= 10)
  if (keyword) {
    items = items.filter((item) => `${item.title} ${item.publisher} ${item.summary}`.toLowerCase().includes(keyword))
  }
  items = items.slice(0, limit)
  const live = results.some((result) => result.live)
  return {
    items,
    live,
    total: results.reduce((sum, result) => sum + result.items.length, 0),
    errors,
    fetchedAt: results[0]?.fetchedAt ?? null,
  }
}

/** Human label per source. */
export function dtrpgMeta() {
  return Object.entries(FEEDS).map(([id, info]) => ({ id, label: info.label, url: info.url }))
}
