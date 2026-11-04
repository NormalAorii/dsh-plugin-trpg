import { getStore, findGame } from '../lib/store.js'
import { fetchGameLive } from '../lib/live/gamefeeds.js'

getStore()
const game = findGame('三角机构')
console.log('found:', game?.id, 'live sources:', (game?.live ?? []).map((s) => s.url))
const live = await fetchGameLive(game, 5)
console.log('errors:', live.errors)
for (const item of live.items) console.log(item.date, '|', item.source, '|', item.url)
