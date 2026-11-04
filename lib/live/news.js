/**
 * dsh-plugin-trpg / live/news
 *
 * 英文 TRPG 行业新闻聚合：EN World 新闻区 RSS + Paizo 官方博客 RSS。
 * 两者都是稳定的 RSS，无需密钥；按日期合并排序，30 分钟缓存。
 * @module dsh-plugin-trpg/live/news
 */

import { requestText, oneLine } from '../core.js'
import { cached } from './cache.js'
import { parseFeed, parseDate, ymd, plainText } from './feed.js'

const TTL = 30 * 60 * 1000

const SOURCES = {
  enworld: {
    label: 'EN World 新闻',
    url: 'https://www.enworld.org/forums/news.3/index.rss',
    site: 'https://www.enworld.org',
  },
  paizo: {
    label: 'Paizo 官方博客',
    url: 'https://paizo.com/blog/?feed=rss',
    site: 'https://paizo.com/community/blog',
  },
  modiphius: {
    label: 'Modiphius 新闻',
    url: 'https://modiphius.net/blogs/news.atom',
    site: 'https://modiphius.net',
  },
}

async function fetchSource(id, max = 25) {
  const source = SOURCES[id]
  if (!source) throw new Error(`未知新闻源：${id}`)
  return cached(`news:${id}:${max}`, TTL, async () => {
    const xml = await requestText(source.url, {
      headers: { accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
      timeoutMs: 20000,
    })
    const items = parseFeed(xml)
      .map((item) => ({
        title: plainText(item.title, 160),
        url: item.link,
        summary: item.summary,
        date: item.date ? ymd(item.date) : '',
        source: source.label,
        sourceId: id,
      }))
      .filter((item) => item.title && item.url)
      .slice(0, max)
    if (!items.length) throw new Error('RSS 里没有可用条目')
    return items
  })
}

/**
 * Merge the newest industry news from EN World and Paizo.
 * @param {{limit?:number, source?:string}} options
 */
export async function fetchIndustryNews(options = {}) {
  const limit = Math.min(20, Math.max(1, Math.trunc(Number(options.limit) || 8)))
  const wanted = options.source && options.source !== 'all'
    ? (Object.keys(SOURCES).includes(options.source) ? [options.source] : [])
    : ['enworld', 'paizo', 'modiphius']
  if (!wanted.length) throw new Error(`trpg_news 支持的 source：all / ${Object.keys(SOURCES).join(' / ')}`)
  const settled = await Promise.allSettled(wanted.map((id) => fetchSource(id, 20)))
  const errors = []
  let items = []
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i]
    if (result.status === 'fulfilled') items.push(...result.value)
    else errors.push(`${SOURCES[wanted[i]].label}：${oneLine(result.reason instanceof Error ? result.reason.message : result.reason)}`)
  }
  if (!items.length) throw new Error(errors.join('；') || '新闻抓取失败')
  items = dedupe(items)
  items.sort((a, b) => String(b.date).localeCompare(String(a.date)))
  return { items: items.slice(0, limit), total: items.length, errors, live: true }
}

function dedupe(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = item.url.split('?')[0].toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/** News source registry for trpg_meta / help text. */
export function newsSources() {
  return Object.entries(SOURCES).map(([id, source]) => ({ id, label: source.label, url: source.url }))
}

/** Parse a feed date (exposed for tests). */
export { parseDate }
