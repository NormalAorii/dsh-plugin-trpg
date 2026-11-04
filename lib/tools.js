/**
 * dsh-plugin-trpg / tools
 *
 * 16 个模型可调用工具，面向 QQ 群聊/私聊的 TRPG 咨询场景：
 * 菜单、搜索、DTRPG 新货、Chaosium 动态、行业新闻、社区热帖、模组库、
 * 模组详情、规则速查、掷骰判定、随机车卡、术语、指南、系统选型、图文卡片、数据状态。
 * @module dsh-plugin-trpg/tools
 */

import { text, guardTool, requireString, optionalString, optionalInt } from './core.js'
import { getStore, reloadStore, searchAll, labelOf, findModule, findRule, findSystem, findGame, findGlossary, findGuide, filterModules, stats } from './store.js'
import {
  fit,
  money,
  renderHelp,
  renderDtrpg,
  renderChaosium,
  renderNews,
  renderCommunity,
  renderChannels,
  renderModules,
  renderModule,
  renderGame,
  renderSearch,
  renderRules,
  renderGlossary,
  renderSystems,
  renderGuide,
  renderInvestigator,
  renderMeta,
  renderCardHint,
} from './render.js'
import { cocCheck, cocOpposed, cocSanCheck, dndCheck, rollDice } from './dice.js'
import { generateInvestigator } from './investigator.js'
import { fetchDtrpg, dtrpgMeta } from './live/dtrpg.js'
import { fetchChaosium } from './live/chaosium.js'
import { fetchIndustryNews, newsSources } from './live/news.js'
import { fetchCommunity } from './live/community.js'
import { fetchGameLive } from './live/gamefeeds.js'
import { cacheStats } from './live/cache.js'
import { renderCard, cleanupOldCards } from './cards.js'

import { readdirSync, statSync } from 'node:fs'

let dataStamp = 0

/** 数据文件有更新就重建 store，避免宿主进程一直吃旧数据。 */
function freshStore() {
  try {
    const dir = new URL('../data/', import.meta.url)
    let stamp = 0
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      stamp = Math.max(stamp, statSync(new URL(name, dir)).mtimeMs)
    }
    if (stamp !== dataStamp) {
      dataStamp = stamp
      return reloadStore()
    }
  } catch {
    // 数据目录读不了就退回内存里的那一份
  }
  return getStore()
}

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'Markdown 文本回复，可直接发到 QQ。' },
  },
  required: ['text'],
}

const KIND_LABEL = {
  module: '模组',
  rule: '规则',
  system: '系统',
  game: '规则/游戏',
  glossary: '术语',
  guide: '指南',
  community: '社区',
  occupation: '职业',
}

function out(value) {
  return { text: String(value ?? '') }
}

function output(renderFn) {
  return {
    schema: OUTPUT_SCHEMA,
    render: renderFn ?? ((_args, value) => [text(String(value?.text ?? ''))]),
  }
}

const QQ_NOTE = '返回内容已按 QQ 消息长度限制精简；若用户接着问细节，再调用本工具取对应片段。'

function searchHits(results) {
  return results.map((hit) => ({
    kind: hit.kind,
    label: KIND_LABEL[hit.kind] ?? hit.kind,
    title: labelOf(hit.entry),
    subtitle: hit.entry.summary || hit.entry.answer || hit.entry.explain || hit.entry.systemZh || '',
    url: hit.entry.url || '',
  }))
}

/** Build a PNG card document from the same data the text tools use. */
/* -------------------------------------------------------------------------- */
/* 卡片中文导读：让每张卡先用中文说明「这是什么、怎么用」                        */
/* -------------------------------------------------------------------------- */

const STORE_CATEGORIES = [
  { re: /bundle|collection|\[bundle\]/i, label: '合集包', use: '一次打包多份素材或书目，适合想补齐一整套的人，先确认自己缺哪几样。' },
  { re: /stat ?card|character card|player deck|card ?deck|cards\b|handout/i, label: '卡牌 / 手牌道具', use: '实体或虚拟桌面上用的卡牌/参考卡，给跑团桌面添道具，也可当速查表。' },
  { re: /adventure|scenario|module|quest|campaign|one-?shot|dungeon/i, label: '模组 / 冒险', use: '现成剧情与场景，下载后由 KP/DM 带着跑，注意看清适用系统与人数。' },
  { re: /map|tiles|battle ?map|floor ?plan/i, label: '地图 / 场景素材', use: '地图与地形图块，配合虚拟桌面（VTT）或打印上桌使用。' },
  { re: /token|portrait|art ?pack|illustration|paper ?mini/i, label: 'Token / 美术素材', use: '角色图、棋子或立绘，给现有团补视觉素材，注意作者授权范围。' },
  { re: /foundry|roll20|vtt|virtual tabletop/i, label: '虚拟桌面（VTT）内容', use: '给 Foundry VTT / Roll20 用的数据包，装进对应客户端才能用。' },
  { re: /rulebook|core ?book|rule ?set|rules|handbook|player'?s guide|gm guide/i, label: '规则书 / 核心书', use: '规则本体或扩写，先确认自己是否已有基础规则书，避免重复买。' },
  { re: /solo/i, label: '单人跑团', use: '一个人也能玩，适合没团时练手或试系统。' },
  { re: /sound|music|audio|ambience/i, label: '音频素材', use: '背景音乐与音效，给团加氛围，注意商用授权。' },
  { re: /quickstart|quick ?start|starter|preview|free rpg day/i, label: '快速入门', use: '免费的入门材料，最适合零成本试一个新系统。' },
]

function classifyStoreItem(item) {
  const haystack = `${item.title ?? ''} ${item.summary ?? ''}`
  for (const category of STORE_CATEGORIES) {
    if (category.re.test(haystack)) return category
  }
  return { label: '补充素材 / 工具', use: '商店里的补充内容，点开原文看简介与适用范围。' }
}

function zhForStoreItem(item) {
  const category = classifyStoreItem(item)
  const price = item.price === 0 ? '免费' : `$${item.price}`
  const publisher = item.publisher ? `${item.publisher} 出品` : '发行商未知'
  return `【${category.label}】${price}，${publisher}。${category.use}`
}

const BLOG_TYPES = [
  { re: /free|pay what you want|pwYW/i, label: '免费材料 / 试玩', note: '官方放出的免费或按意愿付费内容，先白嫖再决定要不要买。' },
  { re: /new release|now available|pre-?order|announc|release/i, label: '新品发布 / 预售', note: '官方公告的新书或扩展，点开原文看预售价、发售日与购买渠道。' },
  { re: /con\b|convention|badge|gen ?con|uk games expo|award|ennie/i, label: '展会 / 奖项', note: '展会、售票或评奖消息，关心线下活动时看这条。' },
  { re: /community|interview|spotlight|stream|actual play|podcast/i, label: '社区 / 访谈 / 直播', note: '官方社区内容或访谈，适合了解圈内动向与主持人经验。' },
  { re: /rule|errata|update|faq/i, label: '规则更新 / 勘误', note: '规则调整或勘误，跑团前看一眼能少踩坑。' },
]

function zhForBlogItem(item) {
  const haystack = item.title ?? ''
  const type = BLOG_TYPES.find((entry) => entry.re.test(haystack))
  const head = type ? `【${type.label}】` : '【官方动态】'
  const tail = type ? type.note : '官方博客更新，点开原文看详情与链接。'
  return `${head}${tail}${item.author ? `（作者：${item.author}）` : ''}`
}

function zhForNewsItem(item) {
  const source = item.source ?? '行业媒体'
  const haystack = `${item.title ?? ''} ${item.summary ?? ''}`
  let label = '行业新闻'
  if (/review|preview/i.test(haystack)) label = '评测 / 前瞻'
  else if (/kickstarter|backerkit|fund/i.test(haystack)) label = '众筹'
  else if (/release|announc|launch/i.test(haystack)) label = '发布 / 公告'
  else if (/interview/i.test(haystack)) label = '访谈'
  return `【${label}】来自 ${source} 的英文新闻，点开原文看全文；想省时间就看摘要。`
}

function zhForCommunityItem(item) {
  const source = item.source ?? ''
  if (/StackExchange/i.test(source)) {
    return '【英文问答】StackExchange 跑团版热门问题，看规则争议与判例，回答通常带规则引用。'
  }
  if (/机核|gcores/i.test(source)) {
    return '【中文文章 / 战报】机核跑团标签下的中文内容，可直接读，适合找灵感与看别人的团怎么跑。'
  }
  if (/EN World/i.test(source)) {
    return '【英文讨论帖】EN World 论坛玩家讨论，看欧美玩家对新书的看法与团务经验。'
  }
  return '【社区内容】玩家讨论或分享，点开看原帖。'
}

/** 卡片是给用户看的：把数据文件里写给维护者的备注（抓取方式、限流、价格核对过程）滤掉。 */
function publicNote(note) {
  const text = String(note ?? '').trim()
  if (!text) return ''
  const internal = /(抓取|抓官网|429|price\s*=|Cloudflare|CF\b|403|CDN|HEAD|未核验|没核验|别凭印象|Crawl-delay|JSON|API|robots|会 429)/i
  const kept = text
    .split(/[。；;]\s*/)
    .map((part) => part.trim())
    .filter((part) => part && !internal.test(part))
  const result = kept.join('；')
  return result.length > 46 ? `${result.slice(0, 45)}…` : result
}

function introForKind(kind, count) {
  switch (kind) {
    case 'dtrpg':
      return `这张卡是 DriveThruRPG / DMs Guild 的「最新上架」共 ${count} 条，每条下面先用中文说明它属于哪类素材、怎么用；标题与简介保留英文原文，点原文链接可直接下载或看详情。免费与 $10 内优先。`
    case 'chaosium':
      return `这张卡是混沌元素社（Chaosium，COC 母公司）官方博客的最新 ${count} 条，中文导读标出公告类型；标题保留英文原文，日期与作者来自官网。`
    case 'news':
      return `这张卡汇总海外 TRPG 行业新闻 ${count} 条（EN World / Paizo / Modiphius），中文导读标出新闻类型，标题与摘要为英文原文。`
    case 'community':
      return `这张卡是国内外跑团社区热帖 ${count} 条，中文导读说明每条来自哪个社区、适合怎么读；中文条目可直接读，英文问答适合查规则判例。`
    case 'modules':
      return '这张卡是本地精选模组库的筛选结果，全部条目本身是中文，按系统、难度与价格挑一个就能直接开团。'
    default:
      return ''
  }
}

async function buildCardDocBase(kind, args) {

  const store = freshStore()
  const blocks = []
  const doc = { title: 'TRPG 跑团智囊', subtitle: '', badges: [], blocks, footer: 'dsh-plugin-trpg · 数据来自公开站点与本地策划资料' }

  if (kind === 'help') {
    doc.title = 'TRPG 跑团智囊'
    doc.subtitle = '找新规则 / 找模组 / 规则速查 / 掷骰车卡'
    blocks.push({
      type: 'section',
      heading: '能查什么',
      lines: [
        'DTRPG 新上架 · Chaosium 动态 · 行业新闻 · 社区热帖',
        '模组推荐 · 规则速查 · 系统选型 · 术语指南',
        'COC 掷骰判定 · 理智检定 · 随机车卡 · 图文卡片',
      ],
    })
    doc.footer = '直接问：「最近有什么免费 COC 模组」「奖励骰怎么算」'
    return doc
  }

  if (kind === 'dtrpg') {
    const result = await fetchDtrpg({ source: args.source ?? 'dtrpg', limit: Math.min(8, optionalInt(args, 'limit', 6, 1, 10)), free: args.free === true, cheap: args.cheap === true, keyword: optionalString(args, 'keyword') ?? '' })
    doc.title = 'DriveThruRPG 最新上架'
    doc.subtitle = [args.free === true ? '免费' : '', args.cheap === true ? '$10 内' : '', optionalString(args, 'keyword') ?? ''].filter(Boolean).join(' · ') || '最新 25 条里筛选'
    doc.intro = introForKind('dtrpg', result.items.length)
    for (const item of result.items) {
      blocks.push({
        type: 'item',
        title: item.title,
        meta: `${item.price === 0 ? '免费' : `$${item.price}`} · ${item.publisher || '出版社未知'}${item.date ? ` · ${item.date}` : ''}`,
        zh: zhForStoreItem(item),
        body: item.summary?.slice(0, 120) ?? '',
        badge: item.price === 0 ? '免费' : undefined,
      })
    }
    return doc
  }

  if (kind === 'chaosium') {
    const result = await fetchChaosium({ limit: Math.min(8, optionalInt(args, 'limit', 6, 1, 8)), page: optionalInt(args, 'page', 1, 1, 4) })
    doc.title = 'Chaosium 最新动态'
    doc.subtitle = result.live ? '实时抓取' : '本地快照（实时抓取受限）'
    doc.intro = introForKind('chaosium', result.items.length)
    for (const item of result.items) {
      blocks.push({ type: 'item', title: item.title, meta: [item.date, item.author].filter(Boolean).join(' · '), zh: zhForBlogItem(item), body: item.summary })
    }
    return doc
  }

  if (kind === 'news') {
    const result = await fetchIndustryNews({ limit: Math.min(8, optionalInt(args, 'limit', 6, 1, 10)), source: optionalString(args, 'source') ?? 'all' })
    doc.title = 'TRPG 行业新闻'
    doc.subtitle = 'EN World · Paizo · Modiphius'
    doc.intro = introForKind('news', result.items.length)
    for (const item of result.items) {
      blocks.push({ type: 'item', title: item.title, meta: `${item.source}${item.date ? ` · ${item.date}` : ''}`, zh: zhForNewsItem(item), body: item.summary?.slice(0, 120) })
    }
    return doc
  }

  if (kind === 'community') {
    const result = await fetchCommunity({ region: optionalString(args, 'region') ?? 'all', limit: Math.min(8, optionalInt(args, 'limit', 6, 1, 10)) })
    doc.title = '跑团社区热帖'
    doc.subtitle = '中英双语社区'
    doc.intro = introForKind('community', result.items.length)
    for (const item of result.items) {
      blocks.push({ type: 'item', title: item.title, meta: [item.source, item.date, item.meta].filter(Boolean).join(' · '), zh: zhForCommunityItem(item), body: item.summary?.slice(0, 100) })
    }
    return doc
  }

  if (kind === 'module') {
    const name = requireString(args, 'name', '模组名')
    const item = findModule(name)
    if (!item) return undefined
    doc.title = item.titleZh
    doc.subtitle = item.titleEn || ''
    doc.badges = [item.systemZh || item.system, item.type, item.free ? '免费' : item.price]
    blocks.push({ type: 'section', heading: '基础信息', lines: [`人数：${item.players || '未知'}`, `时长：${item.duration || '未知'}`, `难度：${item.difficulty || '未知'}`, `来源：${item.source || ''}`] })
    if (item.summary) blocks.push({ type: 'section', heading: '简介', lines: [item.summary] })
    if (item.why) blocks.push({ type: 'section', heading: '为什么值得玩', lines: [item.why] })
    if (item.tips) blocks.push({ type: 'section', heading: '主持提示', lines: [item.tips] })
    return doc
  }

  if (kind === 'modules') {
    const list = filterModules({ system: optionalString(args, 'system'), free: args.free === true, cheap: args.cheap === true, difficulty: optionalString(args, 'difficulty'), keyword: optionalString(args, 'keyword') })
    doc.title = '模组推荐'
    doc.subtitle = `共 ${list.length} 个，按系统/难度/价格筛选`
    doc.intro = introForKind('modules', list.length)
    for (const item of list.slice(0, 8)) {
      blocks.push({ type: 'item', title: item.titleZh, meta: [item.systemZh || item.system, item.type, item.players, item.duration, item.free ? '免费' : item.price].filter(Boolean).join(' · '), body: item.summary?.slice(0, 100) })
    }
    return doc
  }

  if (kind === 'rule') {
    const name = requireString(args, 'name', '规则问题')
    const entry = findRule(name)
    if (!entry) return undefined
    doc.title = entry.title
    doc.subtitle = entry.system || '规则速查'
    blocks.push({ type: 'section', heading: '规则', lines: [entry.answer ?? ''] })
    if (entry.example) blocks.push({ type: 'section', heading: '示例', lines: [entry.example] })
    if (entry.page) doc.footer = `出处：${entry.page}`
    return doc
  }

  if (kind === 'dice') {
    const result = await runDice(args)
    doc.title = '掷骰结果'
    doc.subtitle = optionalString(args, 'label') ?? ''
    blocks.push({ type: 'section', heading: '结果', lines: result.split('\n') })
    return doc
  }

  if (kind === 'investigator') {
    const store = freshStore()
    const occupationArg = optionalString(args, 'occupation')
    const nameArg = optionalString(args, 'name')
    const looksLikeOccupation = Boolean(
      nameArg && store.occupations.some((job) => job.name === nameArg || (job.aliases ?? []).includes(nameArg)),
    )
    const occupation = occupationArg ?? (looksLikeOccupation ? nameArg : undefined)
    const personName = occupation === nameArg ? undefined : nameArg
    const sheet = generateInvestigator({
      occupation,
      age: optionalInt(args, 'age', 0, 15, 89) || undefined,
      name: personName,
    })
    doc.title = sheet.name
    doc.subtitle = `${sheet.age} 岁 · ${sheet.occupation}`
    doc.badges = [`HP ${sheet.hp}`, `SAN ${sheet.san}`, `MOV ${sheet.mov}`, `DB ${sheet.db}`]
    blocks.push({ type: 'kv', pairs: Object.entries(sheet.characteristics).map(([key, value]) => [key, String(value)]) })
    blocks.push({ type: 'section', heading: '技能', lines: sheet.skills.map((skill) => `${skill.name} ${skill.value}%`) })
    if (sheet.background) blocks.push({ type: 'section', heading: '背景', lines: [sheet.background] })
    return doc
  }

  if (kind === 'systems') {
    const name = optionalString(args, 'name')
    const list = name ? [findSystem(name)].filter(Boolean) : store.systems.slice(0, 8)
    doc.title = '规则系统选型'
    doc.subtitle = '按风格与上手难度选型'
    for (const entry of list) {
      blocks.push({ type: 'item', title: entry.nameZh, meta: [entry.nameEn, entry.genre, entry.difficulty].filter(Boolean).join(' · '), body: entry.summary?.slice(0, 110) })
    }
    return doc
  }

  if (kind === 'game') {
    const name = requireString(args, 'name', '规则名')
    const game = findGame(name)
    if (!game) return undefined
    const live = await fetchGameLive(game, 3).catch(() => ({ items: [], errors: [] }))
    doc.title = game.nameZh || game.nameEn
    doc.subtitle = [game.nameEn, game.publisherZh || game.publisher, game.releaseYear ? `${game.releaseYear}` : ''].filter(Boolean).join(' · ')
    doc.badges = [game.genre, game.dice].filter(Boolean)
    if (game.summary) doc.intro = game.summary.length > 168 ? game.summary.slice(0, 168).trimEnd() + '…' : game.summary
    const stores = (game.stores ?? []).slice(0, 3)
    if (stores.length) {
      blocks.push({
        type: 'section',
        heading: '在哪买 / 多少钱',
        lines: stores.map((store) => `${store.label}｜${store.free ? '免费' : money(store.price)}${publicNote(store.note) ? `｜${publicNote(store.note)}` : ''}\n${store.url ?? ''}`),
      })
    }
    const files = (game.files ?? []).slice(0, 3)
    if (files.length) {
      blocks.push({
        type: 'section',
        heading: '模组 / 扩展 / 免费材料',
        lines: files.map((file) => `${file.label}（${file.type ?? '补充'}）｜${file.free ? '免费' : money(file.price)}\n${file.url ?? ''}`),
      })
    }
    const community = (game.community ?? []).slice(0, 3)
    if (community.length) {
      blocks.push({ type: 'section', heading: '玩家社区', lines: community.map((entry) => `${entry.label}${entry.lang === 'cn' && !/中文/.test(entry.label ?? '') ? '（中文）' : ''}\n${entry.url ?? ''}`) })
    }
    const liveItems = (live.items ?? []).slice(0, 2)
    if (liveItems.length) {
      blocks.push({ type: 'section', heading: '最新资讯 / 社区动态' })
      for (const item of liveItems) {
        blocks.push({ type: 'item', title: item.title, meta: [item.date, item.source].filter(Boolean).join(' · '), zh: `【实时】${item.source || '社区'} 的最新动态，点开看原文与讨论。` })
      }
    }
    return doc
  }

  if (kind === 'meta') {
    const info = stats()
    doc.title = '数据状态'
    doc.subtitle = `数据版本 ${info.updatedAt || '未知'}`
    blocks.push({ type: 'kv', pairs: Object.entries(info).filter(([key]) => key !== 'updatedAt').map(([key, value]) => [KIND_LABEL[key] ?? key, String(value)]) })
    return doc
  }

  return doc
}

/**
 * 模型可以覆盖每一条的中文导读与卡片级概括：
 * - `intro`：整张卡的中文概括，一句话说清这张卡是什么
 * - `zh`：按条目顺序逐条给中文说明，用换行分隔
 */
async function buildCardDoc(kind, args) {
  const doc = await buildCardDocBase(kind, args)
  if (!doc) return doc
  const intro = optionalString(args, 'intro')
  if (intro) doc.intro = intro
  const zh = optionalString(args, 'zh')
  if (zh) {
    const lines = zh
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
    const items = doc.blocks.filter((block) => block.type === 'item')
    items.forEach((item, index) => {
      if (lines[index]) item.zh = lines[index]
    })
  }
  return doc
}

async function runDice(args) {
  const expression = optionalString(args, 'expression')
  const mode = optionalString(args, 'mode') ?? (args.dc !== undefined ? 'dnd' : args.target !== undefined ? 'coc' : 'roll')
  if (mode === 'san') {
    const target = optionalInt(args, 'target', 0, 1, 99)
    if (!target) throw new Error('理智检定需要 target（当前 SAN 值）')
    return cocSanCheck({ target, loss: optionalString(args, 'loss') ?? '1/1d6', label: optionalString(args, 'label') }).text
  }
  if (mode === 'opposed') {
    const attacker = optionalInt(args, 'target', 0, 1, 99)
    const defender = optionalInt(args, 'defender', 0, 1, 99)
    if (!attacker || !defender) throw new Error('对抗检定需要 target 与 defender 两个技能值')
    return cocOpposed(attacker, defender)
  }
  if (mode === 'dnd') {
    return dndCheck({
      dc: optionalInt(args, 'dc', 15, 1, 40),
      modifier: optionalInt(args, 'modifier', 0, -20, 30),
      advantage: optionalString(args, 'advantage') ?? 'normal',
      label: optionalString(args, 'label') ?? undefined,
    }).text
  }
  if (mode === 'coc') {
    const target = optionalInt(args, 'target', 0, 1, 99)
    if (!target) throw new Error('COC 判定需要 target（技能值/属性值，如 60）')
    return cocCheck({
      target,
      label: optionalString(args, 'label') ?? undefined,
      bonus: optionalInt(args, 'bonus', 0, 0, 2),
      penalty: optionalInt(args, 'penalty', 0, 0, 2),
      note: optionalString(args, 'note') ?? undefined,
    }).text
  }
  if (!expression) throw new Error('需要 expression（如 1d100、2d6+3、4d6kh3），或提供 target / dc 做判定')
  const result = rollDice(expression)
  return `🎲 掷骰 ${result.expression}\n${result.detail}`
}

/** Build every TRPG tool with the supplied defineTool implementation. */
export function createTools(define, options = {}) {
  const web = options.web
  /** Retrieve a URL through the Host web service when it is available. */
  const hostFetchText = typeof web?.fetch === 'function'
    ? async (url, signal) => {
        const result = await web.fetch({ url }, signal)
        const status = Number(result?.statusCode ?? 0)
        if (status && (status < 200 || status >= 300)) throw new Error(`HTTP ${status}`)
        const body = result?.body?.content
        if (typeof body !== 'string' || body.length === 0) throw new Error('空响应')
        return body
      }
    : undefined

  const tools = []

  tools.push(define({
    name: 'trpg_help',
    description:
      'TRPG 跑团咨询机器人的总菜单：能查什么、怎么问、有哪些工具。' +
      '当用户在 QQ 里发「帮助」「菜单」「指令」「你能干什么」「怎么用」，或第一次开口问跑团相关问题时调用。' +
      QQ_NOTE,
    parameters: {},
    output: output(),
    execute: guardTool('trpg_help', async () => out(renderHelp())),
  }))

  tools.push(define({
    name: 'trpg_search',
    description:
      '在所有 TRPG 资料（模组、规则、系统、术语、指南、社区）里做中英文模糊搜索。' +
      '当用户给的名字/关键词不确定属于哪一类时先调用，例如「奈亚」「奖励骰」「阿尔比恩」「跑团新手」。' +
      '返回命中列表与下一步该用哪个工具。',
    parameters: {
      query: { type: 'string', required: true, description: '用户输入的关键词，中英文均可。' },
      limit: { type: 'integer', description: '最多返回几条，1-12，默认 8。' },
    },
    output: output(),
    execute: guardTool('trpg_search', async (args) => {
      const query = requireString(args, 'query', '搜索关键词')
      const limit = optionalInt(args, 'limit', 8, 1, 12)
      const results = searchAll(query, limit)
      const store = freshStore()
      if (!results.length && store.modules.length === 0 && store.rules.length === 0) {
        return out('本地资料库还没加载出来（数据文件缺失），但实时源仍可用：可以问「DTRPG 最新免费模组」「Chaosium 有什么新闻」。')
      }
      return out(renderSearch({ query, hits: searchHits(results) }))
    }),
  }))

  tools.push(define({
    name: 'trpg_dtrpg',
    description:
      'DriveThruRPG / DMs Guild 的最新上架商品（RSS 实时抓取，按价格本地筛选）。' +
      '当用户问「最近有什么新规则/新模组」「有没有免费/便宜（$10 内）的 TRPG 下载」「DriveThruRPG 上 Chaosium 的新东西」时调用。' +
      '支持 free（只看免费）、cheap（$10 内）、keyword（标题/简介/出版社关键词）。' + QQ_NOTE,
    parameters: {
      source: { type: 'string', enum: ['dtrpg', 'dmsguild', 'all'], description: '站点：dtrpg=DriveThruRPG（默认），dmsguild=DMs Guild，all=两个都查。' },
      limit: { type: 'integer', description: '返回条数，1-15，默认 8。' },
      free: { type: 'boolean', description: '只看免费（$0.00）。' },
      cheap: { type: 'boolean', description: '只看 $10 以内。' },
      keyword: { type: 'string', description: '关键词，如 cthulhu、osr、solo、sci-fi。' },
    },
    output: output(),
    execute: guardTool('trpg_dtrpg', async (args) => {
      const result = await fetchDtrpg({
        source: optionalString(args, 'source') ?? 'dtrpg',
        limit: optionalInt(args, 'limit', 8, 1, 15),
        free: args.free === true,
        cheap: args.cheap === true,
        keyword: optionalString(args, 'keyword') ?? '',
      })
      return out(renderDtrpg(result, { free: args.free === true, cheap: args.cheap === true, keyword: optionalString(args, 'keyword') ?? '' }))
    }),
  }))

  tools.push(define({
    name: 'trpg_chaosium',
    description:
      '混沌元素社 Chaosium（《克苏鲁的呼唤》COC 母公司）官方博客最新动态：新规则、新扩展、新书、活动、Con 资讯。' +
      '当用户问「COC 官方最近有什么新东西」「混沌元素社/Chaosium 新规则/新扩展」「COC 新书」时调用。' +
      '实时抓取被 Cloudflare 挡住时会自动降级为本地快照（会明确标注）。' + QQ_NOTE,
    parameters: {
      limit: { type: 'integer', description: '返回条数，1-12，默认 8。' },
      page: { type: 'integer', description: '翻页，1-4，默认 1（越新越靠前）。' },
    },
    output: output(),
    execute: guardTool('trpg_chaosium', async (args) => {
      const result = await fetchChaosium({
        limit: optionalInt(args, 'limit', 8, 1, 12),
        page: optionalInt(args, 'page', 1, 1, 4),
        fetchText: hostFetchText,
      })
      return out(renderChaosium(result))
    }),
  }))

  tools.push(define({
    name: 'trpg_news',
    description:
      '英文 TRPG 行业新闻聚合：EN World 新闻区 + Paizo 官方博客 + Modiphius 新闻，按日期合并。' +
      '当用户问「TRPG 圈最近有什么新闻」「D&D/Pathfinder 官方最新消息」「行业动态」时调用（不限于 COC）。' + QQ_NOTE,
    parameters: {
      limit: { type: 'integer', description: '返回条数，1-15，默认 8。' },
      source: { type: 'string', enum: ['all', 'enworld', 'paizo', 'modiphius'], description: '来源：all（默认）/ enworld / paizo / modiphius。' },
    },
    output: output(),
    execute: guardTool('trpg_news', async (args) => {
      const result = await fetchIndustryNews({ limit: optionalInt(args, 'limit', 8, 1, 15), source: optionalString(args, 'source') ?? 'all' })
      return out(renderNews(result))
    }),
  }))

  tools.push(define({
    name: 'trpg_community',
    description:
      '国内外跑团社区的热门话题与经验贴：StackExchange RPG 热问（真实问答链接）、EN World 讨论区、机核 gcores 的中文 TRPG 文章。' +
      '当用户问「跑团圈最近在聊什么」「有没有经验贴/热门讨论」「国外玩家在问什么」时调用。' +
      '用户问「去哪找中文跑团资源/模组库/论坛」时传 channels=true，返回精选社区与资源渠道（中文与国际各列 limit 条，并提示还剩多少）。' + QQ_NOTE,
    parameters: {
      region: { type: 'string', enum: ['all', 'cn', 'intl'], description: '区域：all（默认）/ cn 中文 / intl 国际。' },
      limit: { type: 'integer', description: '返回条数，1-25，默认 8（channels=true 时是每个区域各列几条，默认 10）。' },
      channels: { type: 'boolean', description: 'true 时返回精选社区/资源渠道清单（论坛、模组库、跑团工具、官方社区）。' },
    },
    output: output(),
    execute: guardTool('trpg_community', async (args) => {
      const store = freshStore()
      const region = optionalString(args, 'region') ?? 'all'
      if (args.channels === true) {
        return out(renderChannels(store.community, region, optionalInt(args, 'limit', 10, 1, 25)))
      }
      const result = await fetchCommunity({ region, limit: optionalInt(args, 'limit', 8, 1, 15) })
      return out(renderCommunity(result))
    }),
  }))

  tools.push(define({
    name: 'trpg_modules',
    description:
      '本地精选模组/剧本库：按规则系统（COC7 / DND5e / PF2e / DG / Cyberpunk RED 等）、免费、难度、时长、关键词筛选，给推荐清单。' +
      '当用户问「有什么好上手的模组」「推荐几个免费 COC 模组」「DND 入门剧本」时调用。' + QQ_NOTE,
    parameters: {
      system: { type: 'string', description: '规则系统，如 coc、coc7、dnd、dnd5e、pf2e、dg、cyberpunk。' },
      free: { type: 'boolean', description: '只看免费模组。' },
      cheap: { type: 'boolean', description: '只看免费或低价。' },
      difficulty: { type: 'string', description: '难度关键词，如 新手/入门/简单/中等/硬核。' },
      keyword: { type: 'string', description: '标题/简介关键词，如 克苏鲁、宅邸、列车、鬼屋。' },
      limit: { type: 'integer', description: '返回条数，1-15，默认 10。' },
    },
    output: output(),
    execute: guardTool('trpg_modules', async (args) => {
      const list = filterModules({
        system: optionalString(args, 'system'),
        free: args.free === true,
        cheap: args.cheap === true,
        difficulty: optionalString(args, 'difficulty'),
        keyword: optionalString(args, 'keyword'),
      })
      const limit = optionalInt(args, 'limit', 10, 1, 15)
      return out(renderModules(list.slice(0, limit), {
        system: optionalString(args, 'system'),
        free: args.free === true || args.cheap === true,
        difficulty: optionalString(args, 'difficulty'),
        keyword: optionalString(args, 'keyword'),
      }))
    }),
  }))

  tools.push(define({
    name: 'trpg_module',
    description:
      '单个模组的详情：系统、人数、时长、难度、价格、简介、为什么值得玩、主持提示、获取地址。' +
      '当用户点名某个模组（如「暗黑边缘」「鬼屋」「The Haunting」）想看详情时调用；找不到会给出相近建议。' + QQ_NOTE,
    parameters: {
      name: { type: 'string', required: true, description: '模组中文名/英文名/别名。', },
    },
    output: output(),
    execute: guardTool('trpg_module', async (args) => {
      const name = requireString(args, 'name', '模组名')
      const item = findModule(name)
      if (item) return out(renderModule(item))
      const hits = searchAll(name, 5)
      return out(fit(`没找到「${name}」这个模组。\n\n相近条目：\n${hits.map((hit) => `· [${KIND_LABEL[hit.kind] ?? hit.kind}] ${labelOf(hit.entry)}`).join('\n') || '（本地库里没有相近条目，可先用 trpg_dtrpg 看最新上架，或用 trpg_modules 浏览全部）'}\n\n换个更短的关键词试试，比如「鬼屋」「列车」「医院」。`))
    }),
  }))

  tools.push(define({
    name: 'trpg_game',
    description:
      '按「规则名」查一个游戏/规则的全套情报：这是什么、为什么值得玩、新手怎么上手、官方入口、在哪买多少钱、' +
      '模组/扩展/免费材料的直接获取链接、玩家社区，以及该规则的最新资讯与社区动态（实时抓取）。' +
      '当用户说出任意 TRPG 规则名或简称时调用，例如「三角机构」「Triangle Agency」「TA」「克苏鲁」「DND」「母舰」「Delta Green」「FIST」。' +
      '用户问「XX 最近有什么新东西/哪里能下模组/有没有中文社区」时也用它。' + QQ_NOTE,
    parameters: {
      name: { type: 'string', required: true, description: '规则/游戏名，中文、英文、简称或别名均可，如「三角机构」「Triangle Agency」「coc7」。' },
    },
    output: output(),
    execute: guardTool('trpg_game', async (args) => {
      const name = requireString(args, 'name', '规则名')
      const game = findGame(name)
      if (!game) {
        const store = freshStore()
        const hits = searchAll(name, 4)
        const names = store.games.map((entry) => entry.nameZh || entry.nameEn).filter(Boolean)
        return out(
          fit(
            [
              `本地规则库里还没有「${name}」的条目。`,
              '',
              names.length ? `已收录：${names.join('、')}` : '',
              hits.length ? `\n相近条目：\n${hits.map((hit) => `· [${KIND_LABEL[hit.kind] ?? hit.kind}] ${labelOf(hit.entry)}`).join('\n')}` : '',
              '',
              '也可以直接用 trpg_dtrpg 搜商店新品，或用 trpg_systems 看系统选型。',
            ]
              .filter(Boolean)
              .join('\n'),
          ),
        )
      }
      const live = await fetchGameLive(game, 5).catch((error) => ({ items: [], errors: [error instanceof Error ? error.message : String(error)], sources: 0 }))
      return out(renderGame(game, live))
    }),
  }))

  tools.push(define({
    name: 'trpg_rules',
    description:
      'COC 7e / DND 5e / 通用跑团规则速查：技能判定、奖励骰惩罚骰、大成功大失败、对抗检定、战斗与重伤、理智与疯狂、幸运、推动、幕间成长、追逐、伤害加成、信用评级等。' +
      '当用户问「XX 规则怎么算/怎么判」时调用；给的是规则问题而不是查模组。' + QQ_NOTE,
    parameters: {
      name: { type: 'string', required: true, description: '规则问题或关键词，如「奖励骰」「大失败」「重伤」「理智」「对抗检定」。' },
      system: { type: 'string', description: '可选规则系统：coc / dnd，用于收窄。' },
    },
    output: output(),
    execute: guardTool('trpg_rules', async (args) => {
      const name = requireString(args, 'name', '规则关键词')
      const entry = findRule(name)
      if (entry) return out(renderRules([entry], name))
      const hits = searchAll(name, 8).filter((hit) => hit.kind === 'rule')
      if (hits.length) return out(renderRules(hits.map((hit) => hit.entry), name))
      const fallback = searchAll(name, 5)
      return out(`没找到「${name}」对应的规则条目。\n\n可能相关：\n${fallback.map((hit) => `· [${KIND_LABEL[hit.kind] ?? hit.kind}] ${labelOf(hit.entry)}`).join('\n') || '（本地规则库为空）'}\n\n换个说法试试，比如「奖惩骰」「大失败」「重伤判定」。`)
    }),
  }))

  tools.push(define({
    name: 'trpg_dice',
    description:
      '掷骰与判定：COC 7e 技能判定（target + bonus/penalty 奖励骰惩罚骰，自动判定极难/困难/常规/大成功/大失败）、COC 理智检定（mode=san, target, loss=1/1d6）、对抗检定（mode=opposed）、DND 5e d20 检定（dc + modifier + advantage）、以及任意骰式（1d100、2d6+3、4d6kh3）。' +
      '当用户说「掷个骰」「帮我判侦查 60」「奖励骰」「过个理智」「Dnd 过个 DC15 检定」时调用。',
    parameters: {
      mode: { type: 'string', enum: ['coc', 'san', 'opposed', 'dnd', 'roll'], description: '判定类型；不填时按 target/dc 自动判断。' },
      target: { type: 'integer', description: 'COC 技能值/属性值/当前 SAN（1-99）。' },
      defender: { type: 'integer', description: '对抗检定时对方的技能值（mode=opposed）。' },
      bonus: { type: 'integer', description: '奖励骰个数 0-2。' },
      penalty: { type: 'integer', description: '惩罚骰个数 0-2。' },
      loss: { type: 'string', description: '理智损失表达式，如 1/1d6 或 0/1d4。' },
      dc: { type: 'integer', description: 'DND 检定 DC（1-40），填了就走 d20 判定。' },
      modifier: { type: 'integer', description: 'DND 检定加值/减值。' },
      advantage: { type: 'string', enum: ['normal', 'advantage', 'disadvantage'], description: 'DND 优势/劣势。' },
      expression: { type: 'string', description: '骰式，如 1d100、2d6+3、4d6kh3。' },
      label: { type: 'string', description: '这次检定的名称，如「侦查」「图书馆使用」。' },
    },
    output: output(),
    execute: guardTool('trpg_dice', async (args) => out(await runDice(args))),
  }))

  tools.push(define({
    name: 'trpg_investigator',
    description:
      '随机生成一名 COC 7e 调查员（车卡）：3d6×5 属性、(2d6+6)×5 的 SIZ/INT/EDU、年龄修正、HP/MP/SAN/幸运/MOV/伤害加成、职业技能点与兴趣点、信用评级、随机姓名和背景。' +
      '当用户说「帮我车个卡」「来个随机调查员」「生成一个 1920 年代记者」时调用；可指定职业与年龄。',
    parameters: {
      occupation: { type: 'string', description: '职业关键词，如 记者、医生、侦探、警察、教授；不填随机。' },
      age: { type: 'integer', description: '年龄 15-89，不填随机。' },
      name: { type: 'string', description: '指定姓名，不填随机生成。' },
    },
    output: output(),
    execute: guardTool('trpg_investigator', async (args) => {
      const sheet = generateInvestigator({
        occupation: optionalString(args, 'occupation'),
        age: optionalInt(args, 'age', 0, 15, 89) || undefined,
        name: optionalString(args, 'name'),
      })
      return out(renderInvestigator(sheet))
    }),
  }))

  tools.push(define({
    name: 'trpg_glossary',
    description:
      '跑团术语速查：COC/DND 常见术语的中英对照与解释，如 KP、PL、Sancheck、幕间、房规、团录、模组、战役、One-shot、TPK、DMPC 等。' +
      '当用户问「XX 是什么意思」「术语/黑话」时调用。' + QQ_NOTE,
    parameters: {
      name: { type: 'string', description: '术语关键词；不填则返回常用术语表。' },
    },
    output: output(),
    execute: guardTool('trpg_glossary', async (args) => {
      const name = optionalString(args, 'name')
      if (!name) {
        const store = freshStore()
        if (!store.glossary.length) return out('术语库还没加载（数据文件缺失）。')
        return out(renderGlossary(store.glossary.slice(0, 8), '常用术语'))
      }
      const entry = findGlossary(name)
      if (entry) return out(renderGlossary([entry], name))
      const hits = searchAll(name, 6).filter((hit) => hit.kind === 'glossary')
      if (hits.length) return out(renderGlossary(hits.map((hit) => hit.entry), name))
      return out(`没找到术语「${name}」。可试：KP、PL、Sancheck、幕间、房规、TPK、One-shot。`)
    }),
  }))

  tools.push(define({
    name: 'trpg_guide',
    description:
      '跑团指南：新手入坑、怎么当 KP/DM、开团准备、第一次带团、模组选择、线上跑团工具、安全工具（X 卡）、团灭后怎么办等。' +
      '当用户问「怎么开始跑团」「第一次当 KP 怎么准备」「开团要准备什么」时调用。' + QQ_NOTE,
    parameters: {
      name: { type: 'string', description: '主题关键词，如 入坑、KP、开团、安全工具；不填返回推荐清单。' },
    },
    output: output(),
    execute: guardTool('trpg_guide', async (args) => {
      const name = optionalString(args, 'name')
      const store = freshStore()
      if (!name) {
        if (!store.guides.length) return out('指南库还没加载（数据文件缺失）。')
        return out(renderGuide(store.guides.slice(0, 6)))
      }
      const entry = findGuide(name)
      if (entry) return out(renderGuide([entry]))
      const hits = searchAll(name, 6).filter((hit) => hit.kind === 'guide')
      if (hits.length) return out(renderGuide(hits.map((hit) => hit.entry)))
      return out(`没找到「${name}」相关指南。可试：新手入坑、KP 准备、第一次带团、安全工具。`)
    }),
  }))

  tools.push(define({
    name: 'trpg_systems',
    description:
      'TRPG 规则系统介绍与选型：COC 7e、DND 5e、Pathfinder 2e、Delta Green、Cyberpunk RED、Blades in the Dark、PbtA、OSR、克苏鲁怪谭、RuneQuest 等，说清风格、上手难度、骰子机制和适合人群。' +
      '当用户问「新手玩什么系统」「COC 和 DND 有什么区别」「推荐个规则」时调用。' + QQ_NOTE,
    parameters: {
      name: { type: 'string', description: '系统名/关键词；不填返回选型总览。' },
    },
    output: output(),
    execute: guardTool('trpg_systems', async (args) => {
      const name = optionalString(args, 'name')
      const store = freshStore()
      if (!name) {
        if (!store.systems.length) return out('系统库还没加载（数据文件缺失）。')
        return out(renderSystems(store.systems.slice(0, 6)))
      }
      const entry = findSystem(name)
      if (entry) return out(renderSystems([entry]))
      const hits = searchAll(name, 6).filter((hit) => hit.kind === 'system')
      if (hits.length) return out(renderSystems(hits.map((hit) => hit.entry)))
      return out(`没找到系统「${name}」。可试：COC、DND、PF2e、DG、Cyberpunk RED、PbtA、OSR。`)
    }),
  }))

  tools.push(define({
    name: 'trpg_card',
    description:
      '把查询结果渲染成 1080 宽的深色 PNG 卡片（QQ 群里发图比长文本好看）。kind 选择：dtrpg / chaosium / news / community / module / modules / game / rule / dice / investigator / systems / help / meta（game=按规则名出卡，含模组扩展链接与最新动态）。' +
      '生成成功后必须调用 qqbot_send_file 把图片路径发到当前 QQ 会话。当用户说「来张图」「图文」「做成卡片」时调用。',
    parameters: {
      kind: { type: 'string', enum: ['dtrpg', 'chaosium', 'news', 'community', 'module', 'modules', 'game', 'rule', 'dice', 'investigator', 'systems', 'help', 'meta'], required: true, description: '卡片内容类型。' },
      name: { type: 'string', description: 'kind=module/rule/systems/game 时的名字（game 传规则名，如 三角机构）；kind=investigator 时是调查员姓名（职业用 occupation）。' },
      system: { type: 'string', description: 'kind=modules 时的系统筛选。' },
      free: { type: 'boolean', description: 'kind=dtrpg/modules 时只看免费。' },
      cheap: { type: 'boolean', description: 'kind=dtrpg/modules 时只看 $10 内。' },
      keyword: { type: 'string', description: 'kind=dtrpg/modules 的关键词。' },
      source: { type: 'string', description: 'kind=dtrpg/news 的来源。' },
      region: { type: 'string', description: 'kind=community 的区域。' },
      expression: { type: 'string', description: 'kind=dice 的骰式。' },
      target: { type: 'integer', description: 'kind=dice 的 COC 技能值。' },
      dc: { type: 'integer', description: 'kind=dice 的 DND DC。' },
      modifier: { type: 'integer', description: 'kind=dice 的 DND 加值。' },
      age: { type: 'integer', description: 'kind=investigator 的年龄。' },
      occupation: { type: 'string', description: 'kind=investigator 的职业关键词，如 记者、医生（不填随机）。' },
      limit: { type: 'integer', description: '条数，1-10，默认 6。' },
      intro: { type: 'string', description: '整张卡的中文概括（一句话说清这张卡是什么、适合谁看）；不填则自动生成。' },
      zh: { type: 'string', description: '逐条中文导读，按卡片条目顺序用换行分隔；不填则自动生成中文类型/来源说明。' },
    },
    output: output(),
    execute: guardTool('trpg_card', async (args) => {
      const kind = requireString(args, 'kind', '卡片类型')
      const doc = await buildCardDoc(kind, args)
      if (!doc) throw new Error('这个卡片类型需要 name 参数，或对应数据不存在')
      const imagePath = await renderCard(doc)
      try { cleanupOldCards(40) } catch { /* cleanup is best-effort */ }
      return out(renderCardHint(imagePath))
    }),
  }))

  tools.push(define({
    name: 'trpg_meta',
    description:
      'TRPG 插件的数据版本与抓取诊断：本地资料条数、实时数据源、缓存状态、最近抓取失败原因。' +
      '当用户问「数据是最新的吗」「为什么没抓到」「你有哪些数据源」时调用。',
    parameters: {},
    output: output(),
    execute: guardTool('trpg_meta', async () => {
      const store = freshStore()
      const info = stats()
      const sources = [
        ...dtrpgMeta().map((source) => ({ id: source.id, label: source.label, note: source.url })),
        { id: 'chaosium', label: 'Chaosium 官方博客', note: 'chaosium.com/blog（优先宿主 web 服务，Cloudflare 拦截时降级快照）' },
        ...newsSources().map((source) => ({ id: source.id, label: source.label, note: source.url })),
        { id: 'community', label: 'StackExchange / EN World / 机核', note: 'api.stackexchange.com + enworld.org RSS + gcores.com API' },
        { id: 'gamefeeds', label: '规则专属实时源', note: 'data/games.json 里每个游戏声明的 RSS / Flarum 讨论区 JSON' },
      ]
      const counts = {
        module: store.modules.length,
        rule: store.rules.length,
        system: store.systems.length,
        game: store.games.length,
        guide: store.guides.length,
        glossary: store.glossary.length,
        community: store.community.length,
        occupation: store.occupations.length,
      }
      const meta = renderMeta({ diagnostics: store.diagnostics, updatedAt: info.updatedAt, files: Object.keys(counts).length, counts }, { sources, cache: cacheStats() })
      return out(meta)
    }),
  }))

  return tools
}

/** Tool names for the plugin index. */
export const TOOL_NAMES = [
  'trpg_help',
  'trpg_search',
  'trpg_dtrpg',
  'trpg_chaosium',
  'trpg_news',
  'trpg_community',
  'trpg_modules',
  'trpg_module',
  'trpg_game',
  'trpg_rules',
  'trpg_dice',
  'trpg_investigator',
  'trpg_glossary',
  'trpg_guide',
  'trpg_systems',
  'trpg_card',
  'trpg_meta',
]
