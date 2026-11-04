/**
 * dsh-plugin-trpg / live/community
 *
 * 国内外跑团社区热门话题：
 * - 国际：StackExchange RPG 热问（真实数据，可点开原帖）、EN World 讨论区
 * - 中文：机核网（gcores）最新文章里按 TRPG 关键词过滤（跑团/克苏鲁/COC/DND…）
 * 30 分钟缓存；单个源失败不影响其它源。
 * @module dsh-plugin-trpg/live/community
 */

import { requestJson, requestText, oneLine } from '../core.js'
import { cached } from './cache.js'
import { parseFeed, parseDate, ymd, plainText, decodeEntities } from './feed.js'

const TTL = 30 * 60 * 1000

const CN_KEYWORDS = ['跑团', '团录', 'trpg', '克苏鲁', 'coc', 'call of cthulhu', '龙与地下城', 'dnd', 'd&d', 'pathfinder', '开拓者', '剧本杀', '桌面角色扮演', '主持人手册', 'kp', '模组']

async function stackExchange(limit) {
  return cached(`community:se:${limit}`, TTL, async () => {
    const doc = await requestJson('https://api.stackexchange.com/2.3/questions?site=rpg&pagesize=' + Math.max(limit, 10) + '&order=desc&sort=hot', {
      timeoutMs: 18000,
      headers: { accept: 'application/json' },
    })
    const items = Array.isArray(doc?.items) ? doc.items : []
    return items.map((q) => ({
      source: 'StackExchange RPG',
      region: 'intl',
      title: decodeEntities(q.title ?? ''),
      url: q.link ?? '',
      date: q.creation_date ? ymd(new Date(q.creation_date * 1000)) : '',
      meta: `${q.score ?? 0} 分 · ${q.answer_count ?? 0} 答${q.is_answered ? ' · 已解决' : ''}`,
      tags: Array.isArray(q.tags) ? q.tags.slice(0, 3) : [],
      summary: '',
    })).filter((item) => item.title && item.url)
  })
}

async function enworldThreads(limit) {
  return cached(`community:enworld:${limit}`, TTL, async () => {
    const feeds = [
      'https://www.enworld.org/forums/tabletop-roleplaying-games.2/index.rss',
      'https://www.enworld.org/forums/dungeons-dragons.3/index.rss',
    ]
    const settled = await Promise.allSettled(feeds.map((url) => requestText(url, {
      headers: { accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
      timeoutMs: 18000,
    })))
    const items = []
    for (const result of settled) {
      if (result.status !== 'fulfilled') continue
      for (const item of parseFeed(result.value)) {
        items.push({
          source: 'EN World 讨论区',
          region: 'intl',
          title: plainText(item.title, 140),
          url: item.link,
          date: item.date ? ymd(item.date) : '',
          meta: item.author ? `楼主 ${item.author}` : '',
          tags: item.categories.slice(0, 2),
          summary: item.summary,
        })
      }
    }
    return items.filter((item) => item.title && item.url).slice(0, Math.max(limit, 12))
  })
}

// 跑团 tag = 3896（克苏鲁 53 / DND跑团 28351）；tag 源比全站关键词过滤精确得多。
const GCORES_TAG_FEEDS = [
  'https://www.gcores.com/gapi/v1/tags/3896/articles?page%5Blimit%5D=8&sort=-published-at',
  'https://www.gcores.com/gapi/v1/tags/53/articles?page%5Blimit%5D=8&sort=-published-at',
]

async function gcoresArticles(limit) {
  return cached(`community:gcores:${limit}`, TTL, async () => {
    const attempts = [...GCORES_TAG_FEEDS, 'https://www.gcores.com/gapi/v1/articles?page%5Blimit%5D=50&sort=-published-at']
    let lastError
    for (let index = 0; index < attempts.length; index += 1) {
      const url = attempts[index]
      const tagScoped = index < GCORES_TAG_FEEDS.length
      try {
        const doc = await requestJson(url, {
          timeoutMs: 20000,
          headers: { accept: 'application/vnd.api+json' },
        })
        const rows = Array.isArray(doc?.data) ? doc.data : []
        const mapped = rows.map((row) => {
          const attrs = row.attributes ?? row
          const haystack = `${attrs.title ?? ''} ${attrs.desc ?? ''} ${attrs.excerpt ?? ''}`.toLowerCase()
          return {
            id: attrs.id ?? row.id,
            title: plainText(attrs.title ?? '', 140),
            summary: plainText(attrs.desc ?? attrs.excerpt ?? '', 200),
            publishedAt: attrs['published-at'] ?? '',
            matched: tagScoped || CN_KEYWORDS.some((keyword) => haystack.includes(keyword)),
          }
        })
        const items = mapped.filter((row) => row.matched && row.title)
          .map((row) => ({
            source: '机核 gcores',
            region: 'cn',
            title: row.title,
            url: `https://www.gcores.com/articles/${row.id}`,
            date: row.publishedAt ? ymd(parseDate(row.publishedAt)) : '',
            meta: tagScoped ? '跑团标签' : '',
            tags: ['TRPG'],
            summary: row.summary,
          }))
          .slice(0, Math.max(limit, 6))
        // 机核同一栏目/同一系列文章常共用一模一样的 desc，重复摘要只留第一处。
        const seenSummaries = new Set()
        for (const item of items) {
          if (!item.summary) continue
          if (seenSummaries.has(item.summary)) item.summary = ''
          else seenSummaries.add(item.summary)
        }
        // 同系列草稿/正式稿标题只差标点或尾巴，按「归一化前 12 字」去重。
        const seenTitles = []
        const deduped = items.filter((item) => {
          const key = item.title.replace(/[^\u4e00-\u9fa5a-z0-9】]/gi, '').toLowerCase()
          if (!key) return true
          const stem = key.slice(0, 12)
          if (seenTitles.some((seen) => seen.slice(0, 12) === stem)) return false
          seenTitles.push(key)
          return true
        })
        if (deduped.length) return deduped
        lastError = new Error('机核：接口里没有可用条目')
      } catch (error) {
        lastError = error
      }
    }
    throw lastError ?? new Error('机核：抓取失败')
  })
}

/**
 * Hot community topics.
 * @param {{region?:'all'|'cn'|'intl', limit?:number}} options
 */
export async function fetchCommunity(options = {}) {
  const region = ['all', 'cn', 'intl'].includes(options.region) ? options.region : 'all'
  const limit = Math.min(20, Math.max(1, Math.trunc(Number(options.limit) || 8)))
  const errors = []
  // 「全部」时两边都要有位置，否则中文源会被国际源挤掉（limit=5 时最明显）。
  const cnQuota = region === 'all' ? Math.max(1, Math.ceil(limit / 2)) : region === 'cn' ? limit : 0
  const intlQuota = region === 'all' ? Math.max(1, limit - cnQuota) : region === 'intl' ? limit : 0
  const items = []
  let intlPool = []
  if (intlQuota) {
    const tasks = [stackExchange(limit), enworldThreads(limit)]
    const settled = await Promise.allSettled(tasks)
    for (let i = 0; i < settled.length; i += 1) {
      const result = settled[i]
      if (result.status === 'fulfilled') intlPool.push(...result.value)
      else errors.push(`${i === 0 ? 'StackExchange' : 'EN World'}：${oneLine(result.reason instanceof Error ? result.reason.message : result.reason)}`)
    }
    items.push(...intlPool.slice(0, intlQuota))
    intlPool = intlPool.slice(intlQuota)
  }
  if (cnQuota) {
    try {
      const cn = await gcoresArticles(limit)
      const picked = cn.slice(0, cnQuota)
      items.push(...picked)
      if (!picked.length) errors.push('机核：最近文章里没有匹配到 TRPG 关键词')
      // 中文源空了就把名额还给国际源，避免「全部」只剩半边。
      if (picked.length < cnQuota && intlPool.length) items.push(...intlPool.slice(0, limit - items.length))
    } catch (error) {
      errors.push(`机核：${oneLine(error instanceof Error ? error.message : error)}`)
      if (intlPool.length) items.push(...intlPool.slice(0, limit - items.length))
    }
  }
  if (!items.length) throw new Error(errors.join('；') || '社区内容抓取失败')
  return { items: items.slice(0, limit), errors, region }
}
