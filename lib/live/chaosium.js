/**
 * dsh-plugin-trpg / live/chaosium
 *
 * Chaosium (Call of Cthulhu 母公司) 官方博客。站点在 Cloudflare 后面，Node 直接
 * fetch 会拿到 403 challenge；因此优先走宿主 web 服务（它能拿到 HTML→可读文本），
 * 其次 Node fetch，最后回退打包快照 data/chaosium-snapshot.json。
 * @module dsh-plugin-trpg/live/chaosium
 */

import { readFileSync } from 'node:fs'
import { requestText, oneLine, clip } from '../core.js'
import { decodeEntities } from './feed.js'
import { cached } from './cache.js'

const TTL = 30 * 60 * 1000
const BLOG_URL = 'https://www.chaosium.com/blog/'
const SNAPSHOT_URL = new URL('../../data/chaosium-snapshot.json', import.meta.url)

/** Parse "31st Oct 2026" / "31 October 2026" → YYYY-MM-DD. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
export function parseBlogDate(text) {
  const match = /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?\s+(\d{4})/.exec(String(text ?? ''))
  if (!match) return ''
  const day = Number(match[1])
  const month = MONTHS.indexOf(match[2].slice(0, 3).toLowerCase())
  const year = Number(match[3])
  if (month < 0 || !day) return ''
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function cleanTeaser(text) {
  return decodeEntities(clip(
    String(text ?? '')
      .replace(/Posted by [^\n]{0,80}? on \d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?\s+\d{4}/gi, ' ')
      .replace(/\[read more\]\([^)]*\)/gi, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim(),
    190,
  ))
}

/** 真正的博客文章 URL：/blog/<slug>/ 或 /blog<slug>/（Chaosium 的诡异路由），排除货币切换/分页/锚点。 */
const POST_URL_RE = /^https?:\/\/(?:www\.)?chaosium\.com\/blog\/?[a-z0-9][a-z0-9-]{4,}\/?$/i

/**
 * Parse the blog list page. The Host web service returns a readable markdown
 * rendering (`## [Title](url)` / `Posted by X on 31st Oct 2026`), while a raw
 * HTML fetch yields headings + anchors; support both.
 */
export function parseBlogPage(content) {
  const text = String(content ?? '')
  const items = []
  const seen = new Set()

  // Markdown mode -------------------------------------------------------
  const headingRe = /^#{2,3}\s*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gm
  const headings = [...text.matchAll(headingRe)]
  for (let i = 0; i < headings.length; i += 1) {
    const title = decodeEntities(oneLine(headings[i][1]))
    const url = headings[i][2]
    if (!POST_URL_RE.test(url) || seen.has(url)) continue
    const start = headings[i].index
    const end = i + 1 < headings.length ? headings[i + 1].index : Math.min(text.length, start + 2400)
    const block = text.slice(start, end)
    const author = (/Posted by ([^\n|]+?) on /i.exec(block) ?? [])[1] ?? ''
    const date = parseBlogDate(block)
    const teaser = cleanTeaser(block.split(/\n/).slice(1).join(' '))
    seen.add(url)
    items.push({ title, url, author: oneLine(author), date: date || '', summary: teaser })
  }
  if (items.length) return items

  // Raw HTML mode -------------------------------------------------------
  const anchorRe = /<a[^>]+href="(https:\/\/www\.chaosium\.com\/blog[^"]+)"[^>]*>([\s\S]{1,400}?)<\/a>/gi
  for (const match of text.matchAll(anchorRe)) {
    const url = match[1]
    const title = decodeEntities(oneLine(match[2].replace(/<[^>]+>/g, ' ')))
    if (!POST_URL_RE.test(url) || !title || title.length < 8 || seen.has(url)) continue
    const around = text.slice(match.index + match[0].length, match.index + match[0].length + 900)
    const date = parseBlogDate(around)
    const teaser = cleanTeaser(around.replace(/<[^>]+>/g, ' '))
    seen.add(url)
    items.push({ title, url, author: '', date: date || '', summary: teaser })
  }
  return items
}

/** True when the response is a Cloudflare challenge rather than the blog page. */
function isChallenge(content) {
  return /just a moment|challenges\.cloudflare\.com|cf-browser-verification/i.test(String(content ?? ''))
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
 * Newest Chaosium blog posts / product announcements.
 * @param {{limit?:number, page?:number, fetchText?:Function, signal?:AbortSignal}} options
 */
export async function fetchChaosium(options = {}) {
  const limit = Math.min(12, Math.max(1, Math.trunc(Number(options.limit) || 8)))
  const page = Math.min(4, Math.max(1, Math.trunc(Number(options.page) || 1)))
  const url = page > 1 ? `${BLOG_URL}?page=${page}` : BLOG_URL
  const cacheKey = `chaosium:v3:${page}:${limit}`
  return cached(cacheKey, TTL, async () => {
    const errors = []
    const hostText = typeof options.fetchText === 'function' ? options.fetchText : undefined
    if (hostText) {
      try {
        const content = await hostText(url, options.signal)
        if (isChallenge(content)) throw new Error('返回的是 Cloudflare 挑战页')
        const items = parseBlogPage(content).slice(0, limit)
        if (items.length) return { items, live: true, via: '宿主 web 服务', errors, page }
        errors.push('宿主抓取返回内容里没有解析到博客条目')
      } catch (error) {
        errors.push(`宿主抓取失败：${oneLine(error instanceof Error ? error.message : error)}`)
      }
    }
    try {
      const content = await requestText(url, {
        headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
        timeoutMs: 16000,
        signal: options.signal,
      })
      if (isChallenge(content)) throw new Error('返回的是 Cloudflare 挑战页')
      const items = parseBlogPage(content).slice(0, limit)
      if (items.length) return { items, live: true, via: 'Node fetch', errors, page }
      errors.push('页面里没有解析到博客条目（可能被 Cloudflare 拦了）')
    } catch (error) {
      errors.push(oneLine(error instanceof Error ? error.message : error))
    }
    const snapshot = loadSnapshot()
    if (snapshot?.items?.length) {
      return { items: snapshot.items.slice(0, limit), live: false, via: 'snapshot', errors, page, updatedAt: snapshot.updatedAt ?? '' }
    }
    throw new Error(`Chaosium 博客抓取失败：${errors.join('；')}`)
  })
}

/** Pagination helper for trpg_chaosium pages. */
export function chaosiumPageUrl(page = 1) {
  return page > 1 ? `${BLOG_URL}?page=${page}` : BLOG_URL
}
