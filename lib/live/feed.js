/**
 * dsh-plugin-trpg / live/feed
 *
 * Shared helpers for turning RSS/Atom + HTML pages into plain records.
 * No dependencies; tolerant to CDATA, HTML entities and missing fields.
 * @module dsh-plugin-trpg/live/feed
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

/** Decode the common named + numeric HTML entities. */
export function decodeEntities(input) {
  return String(input ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name.toLowerCase()] ?? whole)
}

function safeCodePoint(value) {
  try {
    return Number.isFinite(value) ? String.fromCodePoint(value) : ''
  } catch {
    return ''
  }
}

/** Strip CDATA wrappers and trim. */
export function unwrapCdata(value) {
  return String(value ?? '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim()
}

/** Pull one XML tag (first occurrence) out of an XML chunk. */
export function pickTag(chunk, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i')
  const match = re.exec(chunk)
  return match ? unwrapCdata(decodeEntities(match[1])).trim() : ''
}

/** Strip markup (tags + entities + whitespace) into a single readable line. */
export function plainText(html, max = 0) {
  const stripped = decodeEntities(
    String(html ?? '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
  return max > 0 && stripped.length > max ? `${stripped.slice(0, max).trim()}…` : stripped
}

/** Parse an RSS 2.0 / Atom feed into records. */
export function parseFeed(xml) {
  const text = String(xml ?? '')
  const isAtom = /<feed[\s>]/i.test(text)
  const blocks = isAtom
    ? [...text.matchAll(/<entry[\s>]([\s\S]*?)<\/entry>/gi)].map((m) => m[1])
    : [...text.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1])
  return blocks.map((chunk) => {
    const links = [...chunk.matchAll(/<link[^>]*href="([^"]+)"/gi)].map((m) => decodeEntities(m[1]))
    const link = pickTag(chunk, 'link') || links[0] || ''
    const title = pickTag(chunk, 'title')
    const dateRaw = pickTag(chunk, 'pubDate') || pickTag(chunk, 'updated') || pickTag(chunk, 'published') || pickTag(chunk, 'dc:date')
    const summary = plainText(
      pickTag(chunk, 'content:encoded') || pickTag(chunk, 'description') || pickTag(chunk, 'summary') || pickTag(chunk, 'content'),
      360,
    )
    const categories = [...chunk.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)].map((m) => plainText(unwrapCdata(m[1])))
      .concat([...chunk.matchAll(/<category[^>]*term="([^"]+)"/gi)].map((m) => decodeEntities(m[1])))
      .filter(Boolean)
    const author = plainText(pickTag(chunk, 'dc:creator') || pickTag(chunk, 'author'))
    return { title, link: link.trim(), date: parseDate(dateRaw), dateText: dateRaw, summary, categories, author }
  }).filter((item) => item.title && item.link)
}

/** Tolerant date parser for RSS pubDate and ISO strings. */
export function parseDate(raw) {
  if (!raw) return null
  const direct = new Date(raw)
  if (!Number.isNaN(direct.getTime())) return direct
  // Some feeds use "Sat, 31 Oct 2026 10:04:33 CDT" — strip trailing zone names.
  const cleaned = String(raw).replace(/\b[A-Z]{2,4}$/, '').trim()
  const retry = new Date(cleaned)
  return Number.isNaN(retry.getTime()) ? null : retry
}

/** Format a Date as YYYY-MM-DD in Asia/Shanghai. */
export function ymd(date) {
  if (!date) return ''
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const get = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Resolve a possibly relative URL against a base. */
export function absoluteUrl(href, base) {
  try {
    return new URL(decodeEntities(href), base).toString()
  } catch {
    return String(href ?? '')
  }
}

/** Extract every `<a href>` pair from an HTML fragment. */
export function extractLinks(html, base) {
  return [...String(html ?? '').matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map((match) => ({ href: absoluteUrl(match[1], base), text: plainText(match[2]) }))
    .filter((link) => link.href && !link.href.startsWith('mailto:'))
}

/** Format "2026-10-31T21:24:33+08:00" style stamps for humans. */
export function shortDate(value) {
  const date = value instanceof Date ? value : parseDate(value)
  return date ? ymd(date) : String(value ?? '')
}
