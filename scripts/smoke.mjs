/**
 * Smoke test: build every TRPG tool with the host-independent defineTool
 * fallback and execute it once against real (or snapshot) data.
 *
 * Usage (from the workspace root): node dsh-plugin-trpg/scripts/smoke.mjs
 */

import { createFallbackDefineTool } from '../lib/core.js'
import { createTools, TOOL_NAMES } from '../lib/tools.js'

const define = createFallbackDefineTool()
const tools = createTools(define, {})
const byName = new Map(tools.map((tool) => [tool.name, tool]))

const missing = TOOL_NAMES.filter((toolName) => !byName.has(toolName))
if (missing.length) {
  console.error(`FAIL: 缺少工具 ${missing.join(', ')}`)
  process.exitCode = 1
}

const cases = [
  ['trpg_help', {}],
  ['trpg_search', { query: '奈亚' }],
  ['trpg_dtrpg', { limit: 3, free: true }],
  ['trpg_chaosium', { limit: 3 }],
  ['trpg_news', { limit: 3 }],
  ['trpg_community', { limit: 4 }],
  ['trpg_modules', {}],
  ['trpg_module', { name: '鬼屋' }],
  ['trpg_game', { name: '三角机构' }],
  ['trpg_game', { name: 'COC' }],
  ['trpg_rules', { name: '奖励骰' }],
  ['trpg_dice', { target: 60, bonus: 1, label: '侦查' }],
  ['trpg_dice', { expression: '4d6kh3' }],
  ['trpg_dice', { mode: 'san', target: 55, loss: '1/1d6' }],
  ['trpg_dice', { mode: 'dnd', dc: 15, modifier: 3, advantage: 'advantage' }],
  ['trpg_investigator', { occupation: '记者' }],
  ['trpg_glossary', {}],
  ['trpg_guide', {}],
  ['trpg_systems', {}],
  ['trpg_card', { kind: 'help' }],
  ['trpg_meta', {}],
]

let failures = 0
for (const [toolName, args] of cases) {
  const tool = byName.get(toolName)
  if (!tool) continue
  const startedAt = Date.now()
  try {
    const value = await tool.execute(args)
    const body = String(value?.text ?? '')
    const elapsed = Date.now() - startedAt
    if (!body.trim()) throw new Error('返回空文本')
    const head = body.split('\n').slice(0, 2).join(' / ').slice(0, 90)
    console.log(`PASS ${toolName} (${elapsed}ms, ${body.length}ch) ${head}`)
  } catch (error) {
    failures += 1
    console.log(`FAIL ${toolName}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log(`\n${tools.length} tools, ${cases.length} cases, ${failures} failure(s)`)
if (failures > 0) process.exitCode = 1
