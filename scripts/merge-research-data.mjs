/**
 * Merge the researcher deliverables into the plugin's data files.
 *
 * - trpg-research/data2/games.json  → dsh-plugin-trpg/data/games.json
 *   with Triangle Agency prices corrected to CNY (the Shopify store is
 *   configured in CNY: 465.00 means ¥465, not $4.65 / 4650 cents) and the free
 *   PDF links pointing at the canonical cdn.shopify.com host.
 * - trpg-research/data2/community-additions.json → appended to data/community.json
 *
 * Usage: node dsh-plugin-trpg/scripts/merge-research-data.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const pluginDir = here.replace(/scripts[\\/]$/, '')
const research = pluginDir.replace(/dsh-plugin-trpg[\\/]$/, 'trpg-research/data2') + '/'

const gamesDraft = JSON.parse(readFileSync(research + 'games.json', 'utf8'))
const channelsDraft = JSON.parse(readFileSync(research + 'community-additions.json', 'utf8'))
const communityPath = pluginDir + 'data/community.json'
const community = JSON.parse(readFileSync(communityPath, 'utf8'))

const CDN = 'https://cdn.shopify.com/s/files/1/0581/0464/3719/files/'

/** CNY price overrides for the Haunted Table store (verified 2026-11-01). */
const PRICE = {
  'triangle-agency-core-rulebook': '¥465（实体书 + 数字 PDF）',
  'digital-triangle-agency-core-rulebook-preorder': '¥233（仅数字 PDF）',
  'the-vault-12-missions-for-triangle-agency': '¥233（实体 + 数字 PDF）',
  'digital-the-vault-12-missions-for-triangle-agency-preorder': '¥117（仅数字 PDF）',
  'the-triangle-agenda-character-organizer': '¥117',
  'triangle-agency-dice-set-preorder': '¥117',
  'the-triangle-agency-fan-zine': '¥194',
  'modern-merch-bundle': '¥388',
  'retro-bundle': '¥388',
}

function handleOf(url) {
  const match = /\/products\/([a-z0-9-]+)/i.exec(url ?? '')
  return match ? match[1].toLowerCase() : ''
}

function fixTaPrices(game) {
  const fix = (entry) => {
    const handle = handleOf(entry.url)
    return { ...entry, price: PRICE[handle] ?? entry.price }
  }
  game.stores = (game.stores ?? []).map(fix)
  game.files = (game.files ?? []).map(fix)
}

function fixTaFiles(game) {
  const seen = new Set(game.files.map((file) => file.url))
  const add = (file) => {
    if (seen.has(file.url)) return
    seen.add(file.url)
    game.files.push(file)
  }
  game.files = game.files.map((file) => {
    if (!file.free) return file
    const name = /cdn\/shop\/files\/([^?]+?\.pdf)$/i.exec(file.url)?.[1]
    if (!name) return file
    return { ...file, url: `${CDN}${name}` }
  })
  // 官方 /pages/resources 上的其余免费 PDF（实测 200/206，Content-Type: application/pdf）。
  add({
    label: 'The Vault: 12 Missions（实体 + 数字 PDF）',
    type: '扩展',
    url: 'https://shop.hauntedtable.games/products/the-vault-12-missions-for-triangle-agency',
    price: '¥233（实体 + 数字 PDF）',
    free: false,
    note: '想拿实体书选这个；只想先跑任务买 ¥117 的数字版。',
  })
  add({
    label: 'The Triangle Agenda：角色整理册（实体）',
    type: '工具',
    url: 'https://shop.hauntedtable.games/products/the-triangle-agenda-character-organizer',
    price: '¥117',
    free: false,
    note: '面团用的角色整理册；可填写 PDF 免费，见上面的角色整理表。',
  })
  add({
    label: 'Triangle Agency 官方骰组（实体）',
    type: '道具',
    url: 'https://shop.hauntedtable.games/products/triangle-agency-dice-set-preorder',
    price: '¥117',
    free: false,
    note: '官方 d6 骰组，非必需，普通 d6 也能跑。',
  })
  add({
    label: '角色整理表（打印版 PDF）',
    type: '免费工具',
    url: `${CDN}Triangle_Agency_-_Character_Organization_Sheets_-_For_Print.pdf`,
    price: '免费',
    free: true,
    note: '面团用的打印版角色整理表；可填写版见上面那条。',
  })
  add({
    label: '官方素材与免费资源页（样张 / 角色表 / 授权 / 素材包）',
    type: '免费材料',
    url: 'https://shop.hauntedtable.games/pages/resources',
    price: '免费',
    free: true,
    note: '官方把样张、角色表、第三方授权、logo 素材都放在这一页，链接可能更新，以页面为准。',
  })
  return game
}

function fixTaNotes(game) {
  const strip = (entry) => {
    let note = entry.note
    if (note) {
      note = note
        .replace(/（?4650 美分）?/g, '（465.00 CNY）')
        .replace(/美分/g, 'CNY')
        .replace(/\$46\.50/g, '¥465')
        .replace(/\$23\.30/g, '¥233')
        .replace(/\$11\.70/g, '¥117')
    }
    if (/itch\.io|discord\.hauntedtable\.games|reddit\.com|forum\.rpg\.net|rpggeek\.com/i.test(entry.url ?? '')) {
      note = `${note ? `${note} ` : ''}（本机网络不可直连，插件只能给链接，价格/内容以你打开页面为准。）`
    }
    return { ...entry, note }
  }
  game.stores = game.stores.map(strip)
  game.files = game.files.map(strip)
  game.community = (game.community ?? []).map(strip)
  return game
}

function ensureLiveTag(game) {
  for (const source of game.live ?? []) {
    if (String(source.url ?? '').includes('forum.bo3studio.com')) {
      source.tag = 'triangle-agency'
      source.label = '三局两胜·三角机构版块新帖'
      source.note = 'Flarum JSON:API，filter[tag]=triangle-agency（三角机构 tag id 7）；比标题关键词准。实测 200。'
    }
    // Modiphius 是全站新闻混排，必须按关键词过滤，否则首页全是 Fallout/其它线。
    if (String(source.url ?? '').includes('modiphius.net')) {
      source.keywords = ['triangle', 'triangle agency']
      source.note = '全站新闻 Atom 混排，插件按 triangle 关键词过滤；命中率不高，命中时通常是分销/发售消息。'
    }
    if (String(source.url ?? '').includes('kickstarter.com')) {
      source.note = 'Kickstarter 项目更新 Atom（实测 200，10 条），延期/发货/生产进度都在这里，是该规则最权威的动态源。'
    }
  }
  return game
}

const games = []
for (const game of gamesDraft.games ?? []) {
  let next = game
  if (next.id === 'triangle-agency') {
    fixTaPrices(next)
    fixTaNotes(next)
    fixTaFiles(next)
    ensureLiveTag(next)
  }
  games.push(next)
}

writeFileSync(
  pluginDir + 'data/games.json',
  `${JSON.stringify(
    {
      updatedAt: '2026-11-01',
      note:
        '按规则名查询用。价格取自各自官方商店实测值；人民币为 Haunted Table 商城 CNY 现价，其余按页面货币标注，抓不到的写「以页面为准」。',
      games,
    },
    null,
    2,
  )}\n`,
  'utf8',
)

const knownUrls = new Set(community.channels.map((channel) => channel.url))
let added = 0
for (const channel of channelsDraft.channels ?? []) {
  if (!channel.url || knownUrls.has(channel.url)) continue
  knownUrls.add(channel.url)
  community.channels.push({
    id: channel.id,
    name: channel.name,
    kind: channel.kind,
    region: channel.region === 'cn' ? 'cn' : 'intl',
    url: channel.url,
    desc: channel.desc,
    note: channel.note ?? '',
  })
  added += 1
}
community.updatedAt = '2026-11-01'
community.note =
  (community.note ?? '') +
  ' 2026-11-01 补充：三角机构中文主社区（三局两胜 BO3 论坛）、骰子国度讨论区、小店/播客/英文站与「本机不可达，仅给链接」标注。'
writeFileSync(communityPath, `${JSON.stringify(community, null, 2)}\n`, 'utf8')

console.log(`games.json: ${games.length} games`)
console.log(`community.json: ${community.channels.length} channels (+${added})`)
