/**
 * dsh-plugin-trpg / render
 *
 * 把各工具的查询结果渲染成适合 QQ 单条消息的纯文本。每段都有长度上限，
 * 先给结论再给细节，链接保持可点。所有函数返回 {text} 对象供 define 的
 * output.render 使用。
 * @module dsh-plugin-trpg/render
 */

const LIMIT = 1700

/** Trim to a QQ-safe length with a hint. */
export function fit(text, max = LIMIT) {
  const value = String(text ?? '').trim()
  if (value.length <= max) return value
  return `${value.slice(0, max - 30).trimEnd()}…\n（内容过长已截断）`
}

export function money(price) {
  if (price === null || price === undefined || price === '') return '价格未知'
  if (price === 0) return '免费'
  if (typeof price === 'string') {
    const raw = price.trim()
    if (!raw) return '价格未知'
    // 已经写明币种或说明（¥465 / 免费 / 以官网为准）时原样返回，别把人民币当美元。
    if (/[¥$€£]|元|人民币|RMB|USD|EUR|免费|为准|未知|详见|见官网|随/i.test(raw)) return raw
    const parsed = Number(raw.replace(/[^0-9.]/g, ''))
    if (!Number.isFinite(parsed) || parsed <= 0) return raw
    return `$${parsed.toFixed(2).replace(/\.00$/, '')}`
  }
  const numeric = Number(price)
  if (!Number.isFinite(numeric)) return String(price)
  if (numeric === 0) return '免费'
  return `$${numeric.toFixed(2).replace(/\.00$/, '')}`
}

function dateLabel(item) {
  return item.date ? String(item.date).slice(0, 10) : ''
}

function linkLine(url) {
  return url ? `· ${url}` : ''
}

/** Main menu / help card. */
export function renderHelp() {
  return [
    '🎲 TRPG 跑团智囊 · 能力菜单',
    '',
    '【找新东西】',
    '· trpg_dtrpg — DriveThruRPG / DMs Guild 最新上架，可筛免费、10 美元内、关键词',
    '· trpg_chaosium — 混沌元素社（COC 母公司）最新规则/扩展/活动',
    '· trpg_news — 英文 TRPG 行业新闻（EN World / Paizo / Modiphius）',
    '· trpg_community — 跑团社区热门话题（StackExchange / EN World / 机核；channels=true 看去哪找资源）',
    '',
    '【找模组 / 规则】',
    '· trpg_game — 按规则名查：简介+在哪买+模组扩展链接+实时资讯与社区（如「三角机构」）',
    '· trpg_modules — 按系统/难度/时长/免费筛模组，含入坑推荐',
    '· trpg_module — 单个模组详情（简介、为什么玩、主持提示）',
    '· trpg_rules — COC 7e / DND 5e 规则速查（判定、战斗、理智、追逐…）',
    '· trpg_systems — 规则系统介绍与选型建议',
    '· trpg_glossary — 跑团术语中英对照',
    '· trpg_guide — 入坑、当 KP/DM、开团准备指南',
    '',
    '【跑团现场】',
    '· trpg_dice — 掷骰：COC 判定/奖惩骰/理智、DND 优势、通用骰式',
    '· trpg_investigator — COC 7e 随机车卡（属性/技能/背景一次生成）',
    '',
    '【其它】',
    '· trpg_search — 全库模糊搜索（模组名/规则/术语/系统都行）',
    '· trpg_card — 把结果渲染成 PNG 卡片发到群里',
    '· trpg_meta — 数据版本与抓取诊断',
    '',
    '直接问就行，比如「最近有什么免费 COC 模组」「COC 奖励骰怎么算」「给我一个 1920 年代调查员」',
  ].join('\n')
}

/** Newest DriveThruRPG goods. */
export function renderDtrpg(result, filters = {}) {
  const lines = []
  const tags = []
  if (filters.free) tags.push('免费')
  if (filters.cheap) tags.push('$10 内')
  if (filters.keyword) tags.push(`关键词「${filters.keyword}」`)
  lines.push(`🛒 DriveThruRPG 最新上架${tags.length ? `（${tags.join(' / ')}）` : ''}`)
  lines.push('')
  if (!result.items.length) {
    lines.push('这一批新上架里没有符合条件的条目，试试去掉筛选或换关键词。')
  } else {
    result.items.forEach((item, index) => {
      const price = money(item.price)
      lines.push(`${index + 1}. ${item.title}`)
      lines.push(`   ${price} · ${item.publisher || '出版社未知'}${item.date ? ` · ${dateLabel(item)}` : ''}`)
      if (item.summary) lines.push(`   ${item.summary.slice(0, 110)}`)
      lines.push(`   ${item.url}`)
    })
  }
  lines.push('')
  if (!result.live) lines.push('⚠️ 实时抓取失败，展示的是本地快照（可能不是最新）；稍后重试通常会恢复。')
  lines.push('数据源：drivethrurpg.com/rss.php（RSS 只给最新 25 条，按价格本地过滤）')
  return fit(lines.join('\n'))
}

/** Chaosium blog. */
export function renderChaosium(result) {
  const lines = ['🐙 混沌元素社 Chaosium 最新动态']
  if (result.live === false) lines.push('（当前为本地快照，实时抓取被 Cloudflare 拦截）')
  lines.push('')
  result.items.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.title}`)
    const meta = [item.date, item.author ? `作者 ${item.author}` : ''].filter(Boolean).join(' · ')
    if (meta) lines.push(`   ${meta}`)
    if (item.summary) lines.push(`   ${item.summary}`)
    lines.push(`   ${item.url}`)
    if (index < result.items.length - 1) lines.push('')
  })
  lines.push('')
  lines.push('来源：chaosium.com/blog（COC / RuneQuest / Pendragon 母公司官方博客）')
  return fit(lines.join('\n'))
}

/** Industry news digest. */
export function renderNews(result) {
  const lines = ['📰 TRPG 行业新闻速览']
  lines.push('')
  result.items.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.title}`)
    lines.push(`   ${item.source}${item.date ? ` · ${dateLabel(item)}` : ''}`)
    if (item.summary) lines.push(`   ${item.summary.slice(0, 120)}`)
    lines.push(`   ${item.url}`)
    if (index < result.items.length - 1) lines.push('')
  })
  if (result.errors?.length) lines.push(`\n⚠️ ${result.errors.join('；')}`)
  return fit(lines.join('\n'))
}

/** Curated community channels (where to find TRPG content). */
export function renderChannels(channels, region = 'all', limit = 10) {
  const list = channels.filter((entry) => region === 'all' || entry.region === region)
  const lines = ['📌 跑团社区与资源渠道', '']
  if (!list.length) {
    lines.push('渠道数据还没加载（community.json 缺失）。')
    return fit(lines.join('\n'))
  }
  const cn = list.filter((entry) => entry.region === 'cn')
  const intl = list.filter((entry) => entry.region !== 'cn')
  const shown = { cn: 0, intl: 0 }
  const block = (title, items, key) => {
    if (!items.length) return
    const slice = items.slice(0, limit)
    shown[key] = slice.length
    lines.push(title)
    slice.forEach((entry) => {
      lines.push(`· ${entry.name}${entry.kind ? `（${entry.kind}）` : ''}`)
      if (entry.desc) lines.push(`   ${entry.desc.slice(0, 110)}`)
      lines.push(`   ${entry.url}`)
    })
    lines.push('')
  }
  block('🇨🇳 中文', cn, 'cn')
  block('🌍 国际', intl, 'intl')
  const hiddenCn = cn.length - shown.cn
  const hiddenIntl = intl.length - shown.intl
  if (hiddenCn > 0 || hiddenIntl > 0) {
    lines.push(`共 ${list.length} 条渠道（中文 ${cn.length} / 国际 ${intl.length}），上面各列了 ${limit} 条。`)
    if (hiddenCn > 0) lines.push(`· 还有 ${hiddenCn} 条中文渠道：说「更多中文渠道」或指定类型（模组库 / 论坛 / 工具 / 播客 / 视频 / 社群）。`)
    if (hiddenIntl > 0) lines.push(`· 还有 ${hiddenIntl} 条国际渠道：说「更多国际渠道」或指定类型。`)
  }
  return fit(lines.join('\n'), 3200)
}

/** Community hot topics. */
export function renderCommunity(result) {
  const lines = ['💬 跑团社区热门话题']
  const cn = result.items.filter((item) => item.region === 'cn')
  const intl = result.items.filter((item) => item.region !== 'cn')
  const block = (title, items) => {
    if (!items.length) return
    lines.push('', title)
    items.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.title}`)
      const meta = [item.meta, item.date, item.tags?.length ? `#${item.tags.join(' #')}` : ''].filter(Boolean).join(' · ')
      if (meta) lines.push(`   ${meta}`)
      if (item.summary) lines.push(`   ${item.summary.slice(0, 100)}`)
      lines.push(`   ${item.url}`)
    })
  }
  block('🇨🇳 中文社区', cn)
  block('🌍 国际社区', intl)
  if (!cn.length) lines.push('\n（中文社区最近没抓到 TRPG 相关新帖，可换 region=intl 只看国际）')
  if (result.errors?.length) lines.push(`\n⚠️ ${result.errors.join('；')}`)
  return fit(lines.join('\n'))
}

/** Module list. */
export function renderModules(modules, filters = {}) {
  const lines = ['📚 模组/剧本推荐']
  const tags = []
  if (filters.system) tags.push(filters.system)
  if (filters.free) tags.push('免费')
  if (filters.difficulty) tags.push(filters.difficulty)
  if (filters.keyword) tags.push(`「${filters.keyword}」`)
  if (tags.length) lines[0] += `（${tags.join(' / ')}）`
  lines.push('')
  if (!modules.length) {
    lines.push('没找到匹配的模组。试试换系统名（COC7 / DND5e / PF2e / DG…）或去掉筛选。')
    return fit(lines.join('\n'))
  }
  modules.slice(0, 10).forEach((item, index) => {
    const price = item.free ? '免费' : money(item.price)
    lines.push(`${index + 1}. ${item.titleZh}${item.titleEn && item.titleEn !== item.titleZh ? `（${item.titleEn}）` : ''}`)
    lines.push(`   ${item.systemZh || item.system} · ${item.type || '模组'} · ${item.players || '人数未知'} · ${item.duration || '时长未知'} · 难度 ${item.difficulty || '?'} · ${price}`)
    if (item.summary) lines.push(`   ${item.summary.slice(0, 100)}`)
    lines.push(`   ${item.url}`)
  })
  if (modules.length > 10) lines.push(`\n（共 ${modules.length} 个，只列前 10 个；需要更多用 trpg_modules limit）`)
  return fit(lines.join('\n'))
}

/** One module in detail. */
export function renderModule(item) {
  const lines = [`📖 ${item.titleZh}`, '']
  if (item.titleEn && item.titleEn !== item.titleZh) lines.push(`原名：${item.titleEn}`)
  lines.push(`系统：${item.systemZh || item.system}｜类型：${item.type || '模组'}｜人数：${item.players || '未知'}`)
  lines.push(`时长：${item.duration || '未知'}｜难度：${item.difficulty || '未知'}｜价格：${item.free ? '免费' : money(item.price)}`)
  if (item.source) lines.push(`来源：${item.source}`)
  lines.push('')
  if (item.summary) lines.push(`简介：${item.summary}`)
  if (item.why) lines.push(`为什么值得玩：${item.why}`)
  if (item.tips) lines.push(`主持提示：${item.tips}`)
  if (item.tags?.length) lines.push(`标签：${item.tags.join(' / ')}`)
  lines.push('')
  lines.push(item.url)
  return fit(lines.join('\n'), 2200)
}

/** Search result list. */
export function renderSearch(results) {
  const lines = [`🔎 搜索「${results.query}」`]
  lines.push('')
  if (!results.hits.length) {
    lines.push('没有命中。可以试试更短的关键词，或直接说「COC 模组」「DND 规则」「车卡」。')
    return fit(lines.join('\n'))
  }
  results.hits.slice(0, 10).forEach((hit, index) => {
    lines.push(`${index + 1}. [${hit.label}] ${hit.title}`)
    if (hit.subtitle) lines.push(`   ${hit.subtitle}`)
    lines.push(`   ${hit.url || ''}`)
  })
  lines.push('')
  lines.push('用对应工具看详情：trpg_module / trpg_rules / trpg_glossary / trpg_systems / trpg_guide')
  return fit(lines.join('\n'))
}

/** Rule Q&A. */
export function renderRules(entries, query) {
  const lines = [`📐 规则速查：${query}`]
  lines.push('')
  entries.forEach((entry, index) => {
    lines.push(`${index + 1}. ${entry.title}${entry.system ? `（${entry.system}）` : ''}`)
    if (entry.answer) lines.push(entry.answer)
    if (entry.example) lines.push(`例：${entry.example}`)
    if (entry.page) lines.push(`出处：${entry.page}`)
    if (index < entries.length - 1) lines.push('')
  })
  return fit(lines.join('\n'), 2600)
}

/** Glossary entry. */
export function renderGlossary(entries, query) {
  const lines = [`📘 术语速查：${query}`]
  lines.push('')
  entries.forEach((entry, index) => {
    lines.push(`${index + 1}. ${entry.term}${entry.termEn ? `（${entry.termEn}）` : ''}`)
    if (entry.explain) lines.push(entry.explain)
    if (entry.usage) lines.push(`用法：${entry.usage}`)
    if (index < entries.length - 1) lines.push('')
  })
  return fit(lines.join('\n'), 2200)
}

/** System comparison / intro. */
export function renderSystems(systems) {
  const lines = ['🎯 规则系统选型']
  lines.push('')
  systems.forEach((system, index) => {
    const name = system.nameZh || system.name || '未命名系统'
    const dice = system.dice || system.tags?.find((tag) => /^d\d+|骰|percentile|d100|d20/i.test(String(tag))) || ''
    lines.push(`${index + 1}. ${name}${system.nameEn ? ` / ${system.nameEn}` : ''}`)
    lines.push(`   风格：${system.style || system.genre || '?'}｜上手难度：${system.difficulty || '?'}${dice ? `｜骰子：${dice}` : ''}`)
    if (system.publisher) lines.push(`   出版：${system.publisher}`)
    if (system.tagline) lines.push(`   ${system.tagline}`)
    if (system.intro) lines.push(`   ${system.intro}`)
    if (system.goodFor) lines.push(`   适合：${system.goodFor}`)
    if (system.beginnerPath) lines.push(`   新手路线：${system.beginnerPath}`)
    if (system.chineseSupport) lines.push(`   中文化：${system.chineseSupport}`)
    if (system.url) lines.push(`   ${system.url}`)
    if (index < systems.length - 1) lines.push('')
  })
  lines.push('')
  lines.push('想深入某个系统就报名字，我用 trpg_rules 查它的判定规则。')
  return fit(lines.join('\n'), 2400)
}

/** Guide article. */
export function renderGuide(guides) {
  const lines = ['🧭 跑团指南']
  lines.push('')
  guides.forEach((guide, index) => {
    lines.push(`${index + 1}. ${guide.title}`)
    if (guide.audience) lines.push(`   面向：${guide.audience}`)
    if (guide.category) lines.push(`   分类：${guide.category}`)
    const body = guide.body ?? guide.summary
    if (body) String(body).split('\n').forEach((line) => { if (line.trim()) lines.push(`   ${line.trim()}`) })
    if (guide.steps?.length) guide.steps.forEach((step) => lines.push(`   • ${step}`))
    if (guide.url) lines.push(`   ${guide.url}`)
    if (index < guides.length - 1) lines.push('')
  })
  return fit(lines.join('\n'), 2400)
}

/** Character sheet. */
export function renderInvestigator(sheet) {
  const lines = [`🎭 随机调查员：${sheet.name}（${sheet.age} 岁 / ${sheet.occupation}）`]
  lines.push('')
  lines.push('属性：' + Object.entries(sheet.characteristics).map(([key, value]) => `${key} ${value}`).join('  '))
  lines.push(`HP ${sheet.hp}｜MP ${sheet.mp}｜SAN ${sheet.san}｜幸运 ${sheet.luck}｜MOV ${sheet.mov}｜DB ${sheet.db}（体格 ${sheet.build}）`)
  lines.push('')
  lines.push('职业技能：')
  sheet.skills.forEach((skill) => lines.push(`· ${skill.name} ${skill.value}%`))
  if (sheet.background) {
    lines.push('')
    lines.push(`背景：${sheet.background}`)
  }
  if (sheet.gear?.length) lines.push(`随身物品：${sheet.gear.join('、')}`)
  if (sheet.note) lines.push(`提示：${sheet.note}`)
  return fit(lines.join('\n'), 2400)
}

/** Data status. */
export function renderMeta(info, extras = {}) {
  const counts = info.counts || {}
  const lines = ['🔧 TRPG 插件数据状态']
  lines.push('')
  lines.push(`数据版本：${info.updatedAt || '未知'}｜数据文件：${info.files ?? Object.keys(counts).length} 个`)
  const countLabel = { module: '模组', rule: '规则', system: '系统', game: '规则/游戏', guide: '指南', glossary: '术语', community: '社区', occupation: '职业' }
  Object.entries(counts).forEach(([key, value]) => lines.push(`· ${countLabel[key] ?? key}：${value} 条`))
  if (info.diagnostics?.length) {
    lines.push('')
    lines.push('数据加载警告：')
    info.diagnostics.slice(0, 8).forEach((entry) => {
      if (typeof entry === 'string') lines.push(`· ${entry}`)
      else lines.push(`· ${entry?.file ?? '数据'}：${entry?.message ?? entry?.detail ?? '未知问题'}`)
    })
  }
  if (extras.sources?.length) {
    lines.push('')
    lines.push('实时数据源：')
    extras.sources.forEach((source) => lines.push(`· ${source.label || source.id}：${source.note || source.url}`))
  }
  if (extras.cache?.length) {
    lines.push('')
    lines.push(`缓存条目：${extras.cache.length} 个`)
  }
  lines.push('')
  lines.push('数据源：DriveThruRPG RSS / DMs Guild RSS / Chaosium 官方博客 / EN World / Paizo / StackExchange / 机核 + 本地策划资料')
  return fit(lines.join('\n'), 2200)
}

/** One game / rulebook: intro, links, files, community, plus live news. */
export function renderGame(game, live = {}, extras = {}) {
  const lines = [`🎲 ${game.nameZh || game.nameEn}${game.nameEn && game.nameZh ? `（${game.nameEn}）` : ''}`]
  const meta = [game.publisherZh || game.publisher, game.releaseYear ? `${game.releaseYear} 年` : '', game.genre, game.dice].filter(Boolean)
  if (meta.length) lines.push(meta.join(' · '))
  lines.push('')
  if (game.summary) {
    lines.push('【这是什么】')
    lines.push(game.summary)
    lines.push('')
  }
  if (game.why) {
    lines.push('【为什么值得玩】')
    lines.push(game.why)
    lines.push('')
  }
  if (game.beginner) {
    lines.push('【新手怎么上手】')
    lines.push(game.beginner)
    lines.push('')
  }
  if (game.chineseSupport) {
    lines.push('【中文支持】')
    lines.push(game.chineseSupport)
    lines.push('')
  }

  const official = game.official ?? {}
  const officialLinks = [
    official.site ? `官网 ${official.site}` : '',
    official.chinesePublisher ? `中文出版/代理 ${official.chinesePublisher}` : '',
    official.discord ? `Discord ${official.discord}` : '',
  ].filter(Boolean)
  if (officialLinks.length) {
    lines.push('【官方入口】')
    officialLinks.forEach((line) => lines.push(`· ${line}`))
    lines.push('')
  }

  const stores = Array.isArray(game.stores) ? game.stores : []
  if (stores.length) {
    lines.push('【在哪买 / 多少钱】')
    stores.slice(0, 4).forEach((store) => {
      const price = store.free ? '免费' : money(store.price)
      lines.push(`· ${store.label}｜${price}`)
      if (store.url) lines.push(`  ${store.url}`)
    })
    lines.push('')
  }

  const files = Array.isArray(game.files) ? game.files : []
  if (files.length) {
    lines.push('【模组 / 扩展 / 免费材料（可直接拿）】')
    // 免费材料排前面：用户要「能直接拿到的文件链接」时，先看到样张和免费 PDF。
    const orderedFiles = [...files].sort((a, b) => Number(Boolean(b.free)) - Number(Boolean(a.free)))
    orderedFiles.slice(0, 4).forEach((file) => {
      const price = file.free ? '免费' : money(file.price)
      lines.push(`· ${file.label}${file.type ? `（${file.type}）` : ''}｜${price}`)
      if (file.url) lines.push(`  ${file.url}`)
    })
    lines.push('')
  }

  const community = Array.isArray(game.community) ? game.community : []
  if (community.length) {
    lines.push('【玩家社区】')
    community.slice(0, 3).forEach((entry) => {
      lines.push(`· ${entry.label}${entry.lang === 'cn' && !/中文/.test(entry.label ?? '') ? '（中文）' : ''}`)
      if (entry.url) lines.push(`  ${entry.url}`)
    })
    lines.push('')
  }

  const liveItems = Array.isArray(live.items) ? live.items : []
  lines.push('【最新资讯 / 社区动态（实时）】')
  if (liveItems.length) {
    liveItems.slice(0, 4).forEach((item) => {
      lines.push(`· ${dateLabel(item)} ${item.title}（${item.source || '来源'}）`)
      if (item.url) lines.push(`  ${item.url}`)
    })
  } else if (Array.isArray(game.live) && game.live.length) {
    lines.push('· 这次没抓到实时更新（源站超时或被拦截），可以直接看这些源：')
    game.live.slice(0, 4).forEach((source) => lines.push(`  ${source.label}：${source.url}`))
  } else {
    lines.push('· 这个规则暂未配置实时源，可看上面的官方入口与社区。')
  }
  if (!liveItems.length && live.errors?.length) {
    lines.push(`· 抓取失败：${live.errors.slice(0, 2).join('；')}`)
  }
  if (extras.note) {
    lines.push('')
    lines.push(extras.note)
  }
  return fit(lines.join('\n'), 3200)
}

/** Generic error-friendly text builder for card meta. */
export function renderCardHint(path) {
  return fit([`🖼 卡片已生成：${path}`, '下一步：用 qqbot_send_file 把图片发到当前 QQ 会话。'].join('\n'))
}
