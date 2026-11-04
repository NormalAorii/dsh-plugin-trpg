/**
 * dsh-plugin-trpg / live/gamefeeds
 *
 * 按「规则/游戏」抓实时资讯：每个游戏在 data/games.json 的 live[] 里声明自己的
 * 源（RSS / Flarum 讨论区 JSON / Atom），这里统一成 {title,url,date,source,meta}
 * 记录，失败就跳过并记进 errors（不抛错，因为某个源挂了不该让整张卡失败）。
 * @module dsh-plugin-trpg/live/gamefeeds
 */

import { requestText } from '../core.js'
import { cached } from './cache.js'
import { parseFeed, ymd, plainText } from './feed.js'

const CACHE_TTL_MS = 20 * 60 * 1000
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 dsh-plugin-trpg'

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

/** Flarum 论坛（三局两胜 TRPG 社区等）：/api/discussions 的标准 JSON:API。 */
async function flarumDiscussions(source, limit, keywords) {
  // source.url 可能写成完整的 /api/discussions?... 端点，这里统一取站点 origin，
  // 否则拼出来的帖子链接会变成 ".../api/discussions?.../d/334-..."。
  let origin = ''
  try {
    origin = new URL(String(source.url ?? '')).origin
  } catch {
    origin = ''
  }
  if (!origin) return []
  const base = origin
  const query = [
    'sort=-lastPostedAt',
    `page%5Blimit%5D=${Math.min(30, Math.max(limit * 3, 10))}`,
  ]
  // Flarum 的 tag 过滤比标题关键词准得多（三角机构有独立 tag），有 tag 时优先用它。
  if (source.tag) query.push(`filter%5Btag%5D=${encodeURIComponent(source.tag)}`)
  const url = `${base}/api/discussions?${query.join('&')}`
  const text = await requestText(url, {
    timeoutMs: 15000,
    headers: { 'user-agent': USER_AGENT, accept: 'application/vnd.api+json, application/json' },
  })
  const parsed = JSON.parse(text)
  const rows = Array.isArray(parsed?.data) ? parsed.data : []
  const scoped = Boolean(source.tag)
  const items = []
  for (const row of rows) {
    const attributes = row?.attributes ?? {}
    const title = String(attributes.title ?? '').trim()
    if (!title) continue
    if (!scoped && keywords.length && !keywords.some((keyword) => title.toLowerCase().includes(keyword))) continue
    items.push({
      title,
      url: `${base}/d/${row.id}-${attributes.slug ?? ''}`,
      date: ymd(new Date(attributes.lastPostedAt ?? attributes.createdAt ?? Date.now())),
      source: source.label ?? '社区讨论',
      meta: `${attributes.commentCount ?? 0} 回复`,
    })
    if (items.length >= limit) break
  }
  return items
}

/** RSS / Atom 源。 */
async function rssFeed(source, limit) {
  const text = await requestText(source.url, {
    timeoutMs: 15000,
    headers: { 'user-agent': USER_AGENT, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
  })
  const feed = parseFeed(text)
  const keywordList = (source.keywords ?? []).map((keyword) => String(keyword).toLowerCase())
  const items = []
  for (const entry of feed) {
    if (!entry.title || !entry.link) continue
    if (keywordList.length && !keywordList.some((keyword) => entry.title.toLowerCase().includes(keyword))) continue
    items.push({
      title: entry.title,
      url: entry.link,
      date: entry.date ? ymd(entry.date) : '',
      source: source.label ?? 'RSS',
      meta: entry.summary ? clip(plainText(entry.summary, 120), 100) : '',
    })
    if (items.length >= limit) break
  }
  return items
}

/** 该游戏可以用来匹配中文社区域名的关键词。 */
function gameKeywords(game) {
  const raw = [game.nameZh, game.nameEn, ...(game.aliases ?? [])].filter(Boolean)
  return raw.map((value) => String(value).toLowerCase()).filter((value) => value.length >= 2 && value.length <= 12)
}

/**
 * 抓一个游戏声明的全部实时源。
 * @param {object} game data/games.json 里的一条
 * @param {number} [limit] 每个源取几条
 * @returns {Promise<{items:Array<object>, errors:string[], sources:number}>}
 */
export async function fetchGameLive(game, limit = 5) {
  const sources = Array.isArray(game?.live) ? game.live : []
  if (sources.length === 0) return { items: [], errors: [], sources: 0 }
  // 缓存键带版本号：改了抓取/拼链接逻辑就 bump 一下，避免旧结果（含坏链接）
  // 在 TTL 内继续被返回。
  const key = `game-live:v2:${game.id}:${limit}`
  return cached(key, CACHE_TTL_MS, async () => {
    const items = []
    const errors = []
    for (const source of sources) {
      try {
        const kind = String(source.kind ?? 'rss')
        // html 类源（商品目录页）不是新闻流，抓了只会白跑一次请求。
        if (kind === 'html') continue
        const rows =
          kind === 'flarum' || kind === 'discourse-json' || kind === 'forum-json'
            ? await flarumDiscussions(source, limit, source.keywords?.length ? source.keywords : gameKeywords(game))
            : await rssFeed(source, limit)
        items.push(...rows)
      } catch (error) {
        errors.push(`${source.label ?? source.url}：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    items.sort((a, b) => String(b.date).localeCompare(String(a.date)))
    return { items, errors, sources: sources.length }
  })
}

/** trpg_meta 用：某个游戏配置了哪些实时源。 */
export function gameFeedInfo(game) {
  return (Array.isArray(game?.live) ? game.live : []).map((source) => ({
    id: source.id ?? source.url,
    label: source.label ?? source.url,
    kind: source.kind ?? 'rss',
    url: source.url,
  }))
}
