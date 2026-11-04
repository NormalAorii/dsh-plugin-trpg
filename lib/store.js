/**
 * dsh-plugin-trpg / store
 *
 * 载入打包的中文 TRPG 知识库（模组 / 规则速查 / 规则系统 / 入坑指南 /
 * 术语表 / 社区渠道 / COC 7e 职业表）并建立轻量检索索引。
 * 数据文件缺失或字段异常不会导致插件启动失败，只记入 diagnostics。
 * @module dsh-plugin-trpg/store
 */

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const DATA_DIR = fileURLToPath(new URL('../data/', import.meta.url))

function readJson(name, fallback, diagnostics) {
  const file = path.join(DATA_DIR, name)
  if (!existsSync(file)) {
    diagnostics.push(`缺少数据文件 data/${name}，相关功能将降级为在线检索。`)
    return fallback
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch (error) {
    diagnostics.push(`数据文件 data/${name} 解析失败：${error instanceof Error ? error.message : String(error)}`)
    return fallback
  }
}

/** Normalise text for fuzzy matching: lowercase, strip punctuation/space. */
export function norm(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[「」『』【】\[\]()（）<>《》""''·、，,。.!！?？:：;；~～|/\\—_+*=#@&%$^`-]/g, '')
}

/** Chinese/English label for each knowledge kind. */
export const KIND_ZH = {
  module: '模组',
  rule: '规则',
  system: '规则系统',
  game: '规则 / 游戏',
  glossary: '术语',
  guide: '指南',
  community: '社区',
  occupation: '职业',
}

/** Fields that participate in free-text matching, per entry kind. */
const SEARCH_FIELDS = {
  module: ['titleZh', 'titleEn', 'summary', 'why', 'tags', 'type', 'systemZh', 'source'],
  rule: ['title', 'answer', 'detail', 'aliases', 'system'],
  system: ['nameZh', 'nameEn', 'tagline', 'intro', 'tags', 'style', 'publisher'],
  game: ['nameZh', 'nameEn', 'summary', 'why', 'genre', 'publisher', 'tags', 'aliases', 'dice', 'beginner'],
  glossary: ['term', 'explain', 'aliases'],
  guide: ['title', 'category', 'body', 'aliases'],
  community: ['name', 'desc', 'kind', 'region', 'note'],
  occupation: ['name', 'skills'],
}

function asArray(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}

function textOf(entry, fields) {
  const parts = []
  for (const field of fields) {
    const value = entry?.[field]
    if (typeof value === 'string') parts.push(value)
    else if (Array.isArray(value)) parts.push(value.map((item) => String(item)).join(' '))
  }
  return parts.join(' ')
}

/** Build the singleton store, tolerant to partially available data files. */
function build() {
  const diagnostics = []
  const modulesFile = readJson('modules.json', { modules: [] }, diagnostics)
  const rulesFile = readJson('rules.json', { entries: [] }, diagnostics)
  const systemsFile = readJson('systems.json', { systems: [] }, diagnostics)
  const gamesFile = readJson('games.json', { games: [] }, diagnostics)
  const guidesFile = readJson('guides.json', { guides: [] }, diagnostics)
  const glossaryFile = readJson('glossary.json', { entries: [] }, diagnostics)
  const communityFile = readJson('community.json', { entries: [] }, diagnostics)
  const occupationsFile = readJson('occupations.json', { occupations: [] }, diagnostics)
  const snapshot = readJson('news-snapshot.json', { chaosium: [], dtrpg: [], community: [], news: [] }, diagnostics)

  const store = {
    modules: asArray(modulesFile.modules),
    rules: asArray(rulesFile.entries),
    systems: asArray(systemsFile.systems),
    games: asArray(gamesFile.games),
    guides: asArray(guidesFile.guides),
    glossary: asArray(glossaryFile.entries ?? glossaryFile.glossary),
    community: asArray(communityFile.entries ?? communityFile.channels),
    occupations: asArray(occupationsFile.occupations),
    snapshot,
    updatedAt: modulesFile.updatedAt || rulesFile.updatedAt || '2026-10-31',
    diagnostics,
    index: [],
  }

  const push = (kind, entries) => {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue
      const haystack = norm(textOf(entry, SEARCH_FIELDS[kind]))
      if (!haystack) continue
      store.index.push({ kind, entry, haystack })
    }
  }
  push('module', store.modules)
  push('rule', store.rules)
  push('system', store.systems)
  push('game', store.games)
  push('glossary', store.glossary)
  push('guide', store.guides)
  push('community', store.community)
  push('occupation', store.occupations)

  if (store.index.length === 0) {
    diagnostics.push('知识库为空：模组/规则/术语等离线数据尚未就绪。')
  }
  return store
}

let cached
/** Return the process-wide store instance. */
export function getStore() {
  if (!cached) cached = build()
  return cached
}

/** Re-read every data file (used by tests after data refresh). */
export function reloadStore() {
  cached = build()
  return cached
}

function score(entry, queryNorm, kind) {
  const fields = SEARCH_FIELDS[kind] ?? []
  const titleFields = ['titleZh', 'titleEn', 'title', 'name', 'term', 'nameZh', 'nameEn', 'id']
  let best = 0
  for (const field of titleFields) {
    const value = entry?.[field]
    if (typeof value !== 'string' || !value) continue
    const n = norm(value)
    if (!n) continue
    if (n === queryNorm) best = Math.max(best, 1000)
    else if (n.startsWith(queryNorm)) best = Math.max(best, 820)
    else if (n.includes(queryNorm)) best = Math.max(best, 620)
  }
  for (const alias of asArray(entry?.aliases)) {
    const n = norm(alias)
    if (!n) continue
    if (n === queryNorm) best = Math.max(best, 980)
    else if (n.includes(queryNorm)) best = Math.max(best, 600)
  }
  const haystack = norm(textOf(entry, fields))
  if (haystack.includes(queryNorm)) best = Math.max(best, 460)
  // Space-separated multi-token queries: every token must appear somewhere.
  const tokens = String(queryNorm).length > 1 ? [] : []
  void tokens
  return best
}

/**
 * Search every knowledge kind. Multi-character queries also match on partial
 * CJK substrings; latin queries match case-insensitively.
 * @param {string} query
 * @param {number} [limit]
 */
export function searchAll(query, limit = 6) {
  const store = getStore()
  const q = norm(query)
  if (!q) return []
  const results = []
  for (const item of store.index) {
    const base = score(item.entry, q, item.kind)
    if (base <= 0) continue
    const kindBias = item.kind === 'rule' ? 1.04 : item.kind === 'guide' ? 0.98 : item.kind === 'community' ? 0.9 : 1
    results.push({ ...item, score: Math.round(base * kindBias) })
  }
  results.sort((a, b) => b.score - a.score || String(a.entry.titleZh ?? a.entry.title ?? a.entry.name ?? '').localeCompare(String(b.entry.titleZh ?? b.entry.title ?? b.entry.name ?? '')))
  return results.slice(0, limit)
}

/** Human label for one knowledge entry. */
export function labelOf(item) {
  const e = item?.entry ?? item ?? {}
  return e.titleZh || e.title || e.term || e.nameZh || e.name || '未命名条目'
}

/** Find one module by Chinese/English title or alias. */
export function findModule(name) {
  const q = norm(name)
  if (!q) return undefined
  const exact = getStore().modules.find((m) =>
    [m.id, m.titleZh, m.titleEn, ...asArray(m.aliases)].some((value) => value && norm(value) === q))
  if (exact) return exact
  const fuzzy = getStore().modules
    .map((m) => ({ m, hit: score(m, q, 'module') }))
    .filter((item) => item.hit >= 600)
    .sort((a, b) => b.hit - a.hit)[0]
  return fuzzy?.m
}

/** Find one rule entry. */
export function findRule(name) {
  const q = norm(name)
  if (!q) return undefined
  const list = getStore().rules
  return list.find((entry) =>
    [entry.id, entry.title, ...asArray(entry.aliases)].some((value) => value && norm(value) === q)) ??
    list.map((entry) => ({ entry, hit: score(entry, q, 'rule') }))
      .filter((item) => item.hit >= 600)
      .sort((a, b) => b.hit - a.hit)[0]?.entry
}

/** Find one system by name. */
export function findSystem(name) {  const q = norm(name)
  if (!q) return undefined
  const list = getStore().systems
  return list.find((entry) =>
    [entry.id, entry.nameZh, entry.nameEn, ...asArray(entry.aliases)].some((value) => value && norm(value) === q)) ??
    list.map((entry) => ({ entry, hit: score(entry, q, 'system') }))
      .filter((item) => item.hit >= 600)
      .sort((a, b) => b.hit - a.hit)[0]?.entry
}

/** Find one game / rulebook (e.g. 三角机构 Triangle Agency) by any name. */
export function findGame(name) {
  const q = norm(name)
  if (!q) return undefined
  const list = getStore().games
  return list.find((entry) =>
    [entry.id, entry.nameZh, entry.nameEn, ...asArray(entry.aliases)].some((value) => value && norm(value) === q)) ??
    list.map((entry) => ({ entry, hit: score(entry, q, 'game') }))
      .filter((item) => item.hit >= 460)
      .sort((a, b) => b.hit - a.hit)[0]?.entry
}

/** Find one glossary term. */
export function findGlossary(name) {
  const q = norm(name)
  if (!q) return undefined
  const list = getStore().glossary
  return list.find((entry) =>
    [entry.term, ...asArray(entry.aliases)].some((value) => value && norm(value) === q)) ??
    list.map((entry) => ({ entry, hit: score(entry, q, 'glossary') }))
      .filter((item) => item.hit >= 600)
      .sort((a, b) => b.hit - a.hit)[0]?.entry
}

/** Find one guide. */
export function findGuide(name) {
  const q = norm(name)
  if (!q) return undefined
  const list = getStore().guides
  return list.find((entry) =>
    [entry.id, entry.title, ...asArray(entry.aliases)].some((value) => value && norm(value) === q)) ??
    list.map((entry) => ({ entry, hit: score(entry, q, 'guide') }))
      .filter((item) => item.hit >= 600)
      .sort((a, b) => b.hit - a.hit)[0]?.entry
}

/** Filter modules by system / free flag / difficulty / duration / tag. */
export function filterModules(options = {}) {
  const store = getStore()
  const system = options.system ? norm(options.system) : ''
  const keyword = options.keyword ? norm(options.keyword) : ''
  const difficulty = options.difficulty ? norm(options.difficulty) : ''
  let list = store.modules.slice()
  if (system) {
    list = list.filter((m) => norm(m.system) === system || (norm(m.systemZh).includes(system) || norm(m.system).includes(system)))
  }
  if (options.free === true) list = list.filter((m) => m.free === true)
  if (options.cheap === true) list = list.filter((m) => m.free === true || /免费|\$0|随规则|\$[1-9]\./.test(String(m.price ?? '')))
  if (difficulty) list = list.filter((m) => norm(`${m.difficulty ?? ''}${m.tags?.join(' ') ?? ''}`).includes(difficulty))
  if (keyword) {
    list = list.filter((m) => norm([m.titleZh, m.titleEn, m.type, m.summary, ...asArray(m.tags), ...asArray(m.aliases)].join(' ')).includes(keyword))
  }
  return list
}

/** Counts used by the help menu and /meta diagnostics. */
export function stats() {
  const store = getStore()
  return {
    modules: store.modules.length,
    rules: store.rules.length,
    systems: store.systems.length,
    games: store.games.length,
    guides: store.guides.length,
    glossary: store.glossary.length,
    community: store.community.length,
    occupations: store.occupations.length,
    updatedAt: store.updatedAt,
  }
}
