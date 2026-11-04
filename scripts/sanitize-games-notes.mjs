// data/games.json 里的 note 原本是写给维护者的（怎么抓、限流、核验过程）。
// 卡片要给人看，这里把维护者句子滤掉，只留对玩家有用的一句话，并压到 42 字内。
import { readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../data/games.json', import.meta.url)
const data = JSON.parse(readFileSync(file, 'utf8'))

const INTERNAL =
  /(抓取|自动抓|实测|403|429|404|Cloudflare|\bCF\b|price\s*=|products\.json|\bJSON\b|\bAPI\b|TLS|限流|重试|核验|未核实|别凭|不写死|浏览|货币|CNY|访问地|死链|robots|Crawl|美元|币种|库存|登录)/i

function sanitize(note) {
  const text = String(note ?? '').trim()
  if (!text) return ''
  const kept = text
    .split(/[。；;]\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 4 && !INTERNAL.test(part))
  const result = kept.join('；')
  if (!result) return ''
  return result.length > 42 ? `${result.slice(0, 41)}…` : result
}

let changed = 0
let dropped = 0
for (const game of data.games ?? []) {
  for (const key of ['stores', 'files', 'community', 'live']) {
    for (const entry of game[key] ?? []) {
      if (!entry.note) continue
      const clean = sanitize(entry.note)
      if (clean === entry.note) continue
      changed += 1
      if (clean) {
        entry.note = clean
      } else {
        delete entry.note
        dropped += 1
      }
    }
  }
}

data.updatedAt = '2026-11-01'
writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
console.log(`sanitized ${changed} notes (${dropped} removed entirely) across ${data.games.length} games`)
