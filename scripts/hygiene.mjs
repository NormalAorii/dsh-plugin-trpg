// 输出卫生检查：跑一批工具，找出泄漏的 \n 字面量 / undefined / NaN / 空标题
import { createFallbackDefineTool } from '../lib/core.js'
import { createTools } from '../lib/tools.js'

const define = createFallbackDefineTool()
const tools = createTools(define, {})
const byName = new Map(tools.map((tool) => [tool.name, tool]))

const cases = [
  ['trpg_help', {}],
  ['trpg_search', { query: '奈亚' }],
  ['trpg_module', { name: '鬼屋' }],
  ['trpg_rules', { name: '奖励骰' }],
  ['trpg_dice', { mode: 'coc', target: 60, bonus: 1 }],
  ['trpg_dice', { mode: 'san', target: 55, loss: '1/1d6' }],
  ['trpg_dice', { mode: 'roll', expression: '4d6kh3' }],
  ['trpg_investigator', { occupation: '记者', age: 30 }],
  ['trpg_glossary', { name: 'KP' }],
  ['trpg_systems', {}],
  ['trpg_modules', { free: true }],
  ['trpg_guide', { name: '入坑' }],
  ['trpg_meta', {}],
]

const problems = []
for (const [name, args] of cases) {
  const tool = byName.get(name)
  try {
    const result = await tool.execute(args)
    const text = String(result?.text ?? result?.value?.text ?? '')
    if (!text.trim()) problems.push(`${name}: 空输出`)
    for (const pattern of ['\\n', 'undefined', 'NaN', '[object Object]']) {
      if (text.includes(pattern)) problems.push(`${name}: 含 ${JSON.stringify(pattern)} → ${text.slice(0, 120).replace(/\n/g, ' / ')}`)
    }
    if (/^\s*(undefined|NaN)/m.test(text)) problems.push(`${name}: 行首 undefined/NaN`)
  } catch (error) {
    problems.push(`${name}: 抛错 ${error?.message ?? error}`)
  }
}
console.log(problems.length ? problems.join('\n') : 'OK: 无输出卫生问题')
