import { writeFileSync } from 'node:fs'
import { requestText } from '../lib/core.js'
import { parseStoreItem } from '../lib/live/dtrpg.js'

const FEEDS = {
  dtrpg: 'https://www.drivethrurpg.com/rss.php',
  dmsguild: 'https://www.dmsguild.com/rss.php',
}
const snapshot = { updatedAt: new Date().toISOString().slice(0, 10), note: 'DriveThruRPG / DMs Guild 最新上架快照，实时 RSS 抓取失败时降级使用。' }
for (const [source, url] of Object.entries(FEEDS)) {
  try {
    const xml = await requestText(url, { timeoutMs: 25000, headers: { accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' } })
    const chunks = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1])
    const items = chunks.map((chunk) => parseStoreItem(chunk, source)).filter((item) => item.title && item.url).slice(0, 30)
    snapshot[source] = items
    console.log(source, items.length, 'items; free:', items.filter((i) => i.price === 0).length)
  } catch (error) {
    console.error(source, 'FAILED', error.message)
  }
}
writeFileSync(new URL('../data/dtrpg-snapshot.json', import.meta.url), JSON.stringify(snapshot, null, 2) + '\n')
console.log('written')
