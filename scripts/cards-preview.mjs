/**
 * Generate the three cards that carry the new Chinese-gloss layer:
 * dtrpg (每项中文类型说明) / community (每项中文来源说明) / game (规则名卡片).
 *
 * Usage: node dsh-plugin-trpg/scripts/cards-preview.mjs
 */

import { createFallbackDefineTool } from '../lib/core.js'
import { createTools } from '../lib/tools.js'

const define = createFallbackDefineTool()
const tools = createTools(define, {})
const byName = new Map(tools.map((tool) => [tool.name, tool]))
const card = byName.get('trpg_card')

const cases = [
  ['dtrpg-zh', { kind: 'dtrpg', free: true, limit: 3 }],
  ['community-zh', { kind: 'community', limit: 4 }],
  ['game-ta', { kind: 'game', name: '三角机构', limit: 4 }],
]

for (const [label, args] of cases) {
  const startedAt = Date.now()
  try {
    const value = await card.execute(args)
    const text = String(value?.text ?? '')
    const imagePath = text.replace(/^.*?卡片已生成：/, '').split('\n')[0].trim()
    console.log(`PASS ${label} (${Date.now() - startedAt}ms) ${imagePath}`)
  } catch (error) {
    console.log(`FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
