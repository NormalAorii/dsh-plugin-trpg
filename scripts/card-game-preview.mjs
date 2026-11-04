// Renders the game card for 三角机构 without going through the host, so the
// PNG can be inspected quickly after a code change.
import { createFallbackDefineTool } from '../lib/core.js'
import { createTools } from '../lib/tools.js'

const define = createFallbackDefineTool()
const tools = new Map(createTools(define, {}).map((tool) => [tool.name, tool]))
const card = tools.get('trpg_card')
const result = await card.execute({ kind: 'game', name: '三角机构' })
const text = String(result?.text ?? result ?? '')
console.log(text)
