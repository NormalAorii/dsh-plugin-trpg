// 人工预览：跑指定工具并把文本原文打出来（含实时/快照来源标记）
import { createFallbackDefineTool } from '../lib/core.js'
import { createTools } from '../lib/tools.js'

const define = createFallbackDefineTool()
const tools = createTools(define, {})
const byName = new Map(tools.map((tool) => [tool.name, tool]))

const cases = [
  ['trpg_community', { limit: 5 }],
  ['trpg_news', { limit: 6 }],
  ['trpg_dtrpg', { limit: 3, free: true }],
]

for (const [name, args] of cases) {
  const tool = byName.get(name)
  const started = Date.now()
  try {
    const result = await tool.execute(args)
    const text = result?.text ?? result?.value?.text ?? ''
    console.log(`\n===== ${name} ${JSON.stringify(args)} (${Date.now() - started}ms) =====`)
    console.log(text)
  } catch (error) {
    console.log(`\n===== ${name} FAILED: ${error?.message ?? error}`)
  }
}
