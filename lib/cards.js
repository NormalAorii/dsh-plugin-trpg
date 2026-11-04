/**
 * dsh-plugin-trpg / cards
 *
 * 生成图文攻略卡（PNG）：Node 侧负责排版（CJK 感知换行、暗色调查主题的配色与分区），
 * 再用 Windows PowerShell + System.Drawing 把绘制指令落成图片。
 * 返回的绝对路径交给 qqbot_send_file 发到 QQ。
 *
 * 设计目标：
 * - 零运行时依赖（只用 node:fs / node:path / node:os / node:child_process）
 * - 1080px 宽，高度按内容自动增长（上限 3000px，超出则截断并保留页脚）
 * - 绝不裁字：所有文本先按字形宽度测量再换行；行过长的原始文本先截断成「…」
 *
 * @module dsh-plugin-trpg/cards
 */

import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  statSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

/* -------------------------------------------------------------------------- */
/* 排版常量                                                                    */
/* -------------------------------------------------------------------------- */

const WIDTH = 1080
const PAD = 64
const CONTENT_WIDTH = WIDTH - PAD * 2
const MIN_HEIGHT = 720
const MAX_HEIGHT = 3000
const MARKER_RESERVE = 64 // 截断提示行预留高度，保证页脚不会被挤出画布

const BG = '#0b0910'
const PANEL = '#151022'
const PANEL_BORDER = '#2c2140'
const ACCENT = '#a855f7'
const ACCENT_DARK = '#3a2b52'
const GOLD = '#e0b34a'
const TEXT = '#f4efff'
const SOFT = '#d6cbe8'
const DIM = '#9a90ad'
const HAIRLINE = '#2a2138'
const CHIP_BG = '#261a38'
const CHIP_BORDER = '#4b3570'

const F_TITLE = 52
const F_SUBTITLE = 27
const F_BADGE = 21
const F_HEADING = 32
const F_BODY = 27
const F_ITEM_TITLE = 30
const F_ITEM_META = 23
const F_ITEM_BODY = 26
const F_ITEM_ZH = 26
const F_INTRO = 27
const F_KV = 26
const F_FOOTER = 21
const F_WHISPER = 23

const SIGNATURE = 'TRPG 跑团智囊'
const MAX_LINE_CHARS = 600
const MAX_FOOTER_LINES = 4
const CARD_DIR_NAME = 'dsh-trpg-cards'
const KEEP_OLD_CARDS = 40

/* -------------------------------------------------------------------------- */
/* 文本清洗                                                                    */
/* -------------------------------------------------------------------------- */

const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g

/** 去控制字符、统一换行。 */
function stripControls(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_RE, '')
    .replace(/\n{3,}/g, '\n\n')
}

/** 按 Unicode 码点截断，避免劈开代理对。 */
function capChars(text, limit) {
  const chars = Array.from(text)
  if (chars.length <= limit) return text
  return `${chars.slice(0, limit - 1).join('').trimEnd()}…`
}

/** 多行文本：逐行清洗 + 超长行截断。 */
function sanitizeText(value) {
  return stripControls(value)
    .split('\n')
    .map((line) => capChars(line.trimEnd(), MAX_LINE_CHARS))
    .join('\n')
    .replace(/^\n+|\n+$/g, '')
}

/** 单行文本：折叠所有空白。 */
function sanitizeInline(value) {
  return capChars(stripControls(value).replace(/\s+/g, ' ').trim(), MAX_LINE_CHARS)
}

/* -------------------------------------------------------------------------- */
/* 字形测量 + 换行（Microsoft YaHei UI，实测宽度表）                            */
/* -------------------------------------------------------------------------- */

/** 单个字符的前进宽度（像素）。数值由 YaHei UI 100px 实测标定。 */
function charWidth(ch, size) {
  const code = ch.codePointAt(0) ?? 0
  if (code === 9) return size * 1.6
  if (code < 0x20) return 0
  if (code < 0x80) {
    if (ch === ' ') return size * 0.32
    if (/[ilj.,:;'!|]/.test(ch)) return size * 0.35
    if (/[MWmw@%]/.test(ch)) return size * 0.95
    if (/[A-Z0-9]/.test(ch)) return size * 0.68
    return size * 0.57
  }
  if (code === 0x2026) return size * 0.82
  if (code === 0x2014 || code === 0x2013) return size * 1.08
  if (code >= 0x2000 && code <= 0x206f) return size * 0.62
  // 全角标点、CJK 统一表意文字、假名、全角字母数字：都是 1em
  return size * 1.0
}

/** 测量一段文本的像素宽度。 */
function measure(text, size) {
  let width = 0
  for (const ch of String(text ?? '')) width += charWidth(ch, size)
  return width
}

/** 行高：YaHei 的行距偏紧，用 1.5 倍字号做段落节奏。 */
function lineHeight(size) {
  return Math.round(size * 1.5)
}

/**
 * 按内容宽度折行：CJK 逐字断行，拉丁文优先在空格处断开。
 * @param {string} text
 * @param {number} size
 * @param {number} [maxWidth]
 * @returns {string[]}
 */
/** 拉丁词字符：只有写到一个单词中间时才回退到空格断点。 */
const WORD_CHAR = /[0-9A-Za-z@#%&]/

/** 不能出现在行首的标点（行首禁则）。 */
const NO_LINE_START = new Set([
  '。', '，', '、', '；', '：', '！', '？', '）', '》', '」', '』', '】', '〕', '…', '·',
  ',', '.', ';', ':', '!', '?', ')', ']', '}', '%',
])

function wrapText(text, size, maxWidth = CONTENT_WIDTH) {
  const limit = Math.max(maxWidth, size * 2)
  const out = []
  for (const rawParagraph of String(text ?? '').split('\n')) {
    const paragraph = rawParagraph.replace(/\s+/g, ' ').trim()
    if (!paragraph) {
      out.push('')
      continue
    }
    const chars = Array.from(paragraph)
    let line = ''
    let width = 0
    let spaceAt = -1
    let slashAt = -1
    let i = 0
    while (i < chars.length) {
      const ch = chars[i]
      const w = charWidth(ch, size)
      if (line.length > 0 && width + w > limit) {
        // 只有「正在写一个拉丁单词」时才回退到空格断开；中文按字断行，
        // 否则会出现「1923 / 年冬…」这种极短的首行。
        if (WORD_CHAR.test(ch) && spaceAt > 0) {
          const head = line.slice(0, spaceAt).trimEnd()
          const rest = line.slice(spaceAt + 1).trimStart()
          if (head) out.push(head)
          line = rest
          width = measure(rest, size)
          spaceAt = -1
          slashAt = -1
          continue
        }
        // 长 URL 没有空格可断：优先在 / - ? 之后折行，避免把路径切成两半。
        if (slashAt > 8) {
          const head = line.slice(0, slashAt)
          const rest = line.slice(slashAt)
          out.push(head)
          line = rest
          width = measure(rest, size)
          spaceAt = -1
          slashAt = -1
          continue
        }
        // 行首禁则：标点不落行首，直接挂在上一行末尾（允许轻微超宽）。
        if (NO_LINE_START.has(ch)) {
          out.push(`${line}${ch}`.trimEnd())
          line = ''
          width = 0
          spaceAt = -1
          slashAt = -1
          i += 1
          continue
        }
        out.push(line.trimEnd())
        line = ''
        width = 0
        spaceAt = -1
        slashAt = -1
        continue
      }
      if (ch === ' ') spaceAt = line.length
      line += ch
      if (ch === '/' || ch === '-' || ch === '?' || ch === '&') slashAt = line.length
      width += w
      i += 1
    }
    const tail = line.trim()
    if (tail) out.push(tail)
  }
  return out
}

/** 折行后限制行数，多出的用「…」收尾。 */
function wrapLimited(text, size, maxLines, maxWidth = CONTENT_WIDTH) {
  const all = wrapText(text, size, maxWidth)
  if (all.length <= maxLines) return all
  const kept = all.slice(0, maxLines)
  kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[…\s]+$/g, '')}…`
  return kept
}

/* -------------------------------------------------------------------------- */
/* 文档规整                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * @typedef {{
 *  title: string, subtitle?: string, badges?: string[], kind?: string,
 *  blocks: Array<
 *    | {type:'section', heading?: string, lines?: string[], dim?: boolean}
 *    | {type:'item', title: string, meta?: string, body?: string, badge?: string}
 *    | {type:'kv', pairs: Array<[string,string]>}
 *    | {type:'divider'}>,
 *  footer?: string
 * }} CardDoc
 */

/** @param {unknown} doc @returns {{title:string, subtitle:string, badges:string[], kind:string, blocks:Array<object>, footer:string}} */
function normalizeDoc(doc) {
  const source = doc && typeof doc === 'object' ? doc : {}
  const badges = (Array.isArray(source.badges) ? source.badges : [])
    .map(sanitizeInline)
    .filter(Boolean)
    .slice(0, 6)
  const blocks = (Array.isArray(source.blocks) ? source.blocks : [])
    .map(normalizeBlock)
    .filter(Boolean)
  return {
    title: sanitizeInline(source.title) || SIGNATURE,
    subtitle: sanitizeInline(source.subtitle),
    intro: sanitizeText(source.intro),
    kind: sanitizeInline(source.kind),
    badges,
    blocks,
    footer: sanitizeInline(source.footer),
  }
}

/** @param {unknown} block */
function normalizeBlock(block) {
  if (!block || typeof block !== 'object') return null
  const raw = /** @type {any} */ (block)
  switch (raw.type) {
    case 'section': {
      const lines = (Array.isArray(raw.lines) ? raw.lines : [])
        .map((line) => sanitizeText(line))
        .filter((line) => line.length > 0)
      const heading = sanitizeInline(raw.heading)
      if (!heading && lines.length === 0) return null
      return { type: 'section', heading, lines, dim: raw.dim === true }
    }
    case 'item': {
      const title = sanitizeInline(raw.title)
      if (!title) return null
      return {
        type: 'item',
        title,
        meta: sanitizeInline(raw.meta),
        zh: sanitizeText(raw.zh),
        body: sanitizeText(raw.body),
        badge: sanitizeInline(raw.badge),
      }
    }
    case 'kv': {
      const pairs = (Array.isArray(raw.pairs) ? raw.pairs : [])
        .map((pair) => {
          if (!Array.isArray(pair) || pair.length < 2) return null
          const label = sanitizeInline(pair[0])
          const value = sanitizeInline(pair[1])
          if (!label && !value) return null
          return [label, value]
        })
        .filter(Boolean)
      if (pairs.length === 0) return null
      return { type: 'kv', pairs }
    }
    case 'divider':
      return { type: 'divider' }
    default:
      return null
  }
}

/* -------------------------------------------------------------------------- */
/* 绘制指令（Node -> PowerShell/System.Drawing）                               */
/* -------------------------------------------------------------------------- */

/** @param {Array<object>} ops */
function pushText(ops, text, x, y, size, color, bold = false) {
  ops.push({ type: 'text', text, x: Math.round(x), y: Math.round(y), size, color, bold })
}

/** 小圆角徽章（药丸形）。 */
function pushChip(ops, label, x, y, textY) {
  const chipH = F_BADGE + 16
  const chipW = Math.round(measure(label, F_BADGE) + 32)
  ops.push({ type: 'roundrect', x: Math.round(x), y: Math.round(y), w: chipW, h: chipH, r: chipH / 2, color: CHIP_BG })
  ops.push({ type: 'frame', x: Math.round(x), y: Math.round(y), w: chipW, h: chipH, r: chipH / 2, color: CHIP_BORDER, t: 1 })
  pushText(ops, label, x + 16, textY, F_BADGE, GOLD, true)
  return chipW
}

/**
 * 条目卡：圆角面板 + 徽章 + 标题 + 右对齐 meta + 正文。
 * @returns {{height:number, ops:Array<object>}}
 */
function buildItem(block, topY) {
  const inner = 26
  const panelW = CONTENT_WIDTH
  const left = PAD + inner
  const right = PAD + panelW - inner
  const contentW = panelW - inner * 2
  const ops = []
  let cursor = topY + inner

  if (block.badge) {
    const chipH = F_BADGE + 16
    pushChip(ops, block.badge, left, cursor, cursor + Math.round((chipH - F_BADGE * 1.32) / 2) + 1)
    cursor += chipH + 14
  }

  const metaW = block.meta ? Math.round(measure(block.meta, F_ITEM_META)) : 0
  // 标题太长时 meta 不挤在同一行（否则英文长标题会被压成一条窄柱）。
  const sameLine = Boolean(block.meta) && Math.round(measure(block.title, F_ITEM_TITLE)) + metaW + 44 <= contentW
  const titleMax = sameLine ? contentW - metaW - 22 : contentW
  const titleLines = wrapText(block.title, F_ITEM_TITLE, titleMax)
  const titleLH = lineHeight(F_ITEM_TITLE)
  if (sameLine) {
    pushText(ops, block.meta, right - metaW, cursor + Math.round((F_ITEM_TITLE - F_ITEM_META) * 0.72), F_ITEM_META, GOLD)
  }
  titleLines.forEach((line, index) => {
    pushText(ops, line, left, cursor + index * titleLH, F_ITEM_TITLE, TEXT, true)
  })
  cursor += titleLines.length * titleLH

  if (block.meta && !sameLine) {
    cursor += 8
    pushText(ops, block.meta, left, cursor, F_ITEM_META, GOLD)
    cursor += Math.round(F_ITEM_META * 1.5)
  }

  // 中文导读行：左侧紫色竖条 + 正文色文字，比英文原文更靠前、更亮，保证「一眼能读懂这是什么」。
  if (block.zh) {
    const zhLH = lineHeight(F_ITEM_ZH)
    const zhLines = wrapText(block.zh, F_ITEM_ZH, contentW - 24)
    cursor += 12
    ops.push({
      type: 'rect',
      x: left,
      y: Math.round(cursor - 3),
      w: 4,
      h: Math.round(zhLines.length * zhLH - 6),
      color: ACCENT,
    })
    zhLines.forEach((line, index) => {
      pushText(ops, line, left + 24, cursor + index * zhLH, F_ITEM_ZH, SOFT)
    })
    cursor += zhLines.length * zhLH
  }

  if (block.body) {
    const bodyLH = lineHeight(F_ITEM_BODY)
    const bodyLines = wrapText(block.body, F_ITEM_BODY, contentW)
    cursor += 10
    bodyLines.forEach((line, index) => {
      pushText(ops, line, left, cursor + index * bodyLH, F_ITEM_BODY, DIM)
    })
    cursor += bodyLines.length * bodyLH
  }

  const height = cursor - topY + inner
  return {
    height,
    ops: [
      { type: 'roundrect', x: PAD, y: Math.round(topY), w: panelW, h: Math.round(height), r: 14, color: PANEL },
      { type: 'frame', x: PAD, y: Math.round(topY), w: panelW, h: Math.round(height), r: 14, color: PANEL_BORDER, t: 1 },
      ...ops,
    ],
  }
}

/**
 * 键值块：面板内「标签 左 / 值 右」两列，值过长自动折行。
 * @returns {{height:number, ops:Array<object>}}
 */
function buildKv(block, topY) {
  const pairs = block.pairs
  if (!pairs.length) return { height: 0, ops: [] }

  const inner = 24
  const panelW = CONTENT_WIDTH
  const innerW = panelW - inner * 2
  const left = PAD + inner
  const right = PAD + panelW - inner
  const labelW = Math.min(
    Math.round(innerW * 0.42),
    Math.max(...pairs.map(([label]) => Math.ceil(measure(label, F_KV)))),
  )
  const valueX = left + labelW + 22
  const valueW = right - valueX
  const lh = lineHeight(F_KV)
  const rowGap = 18

  const rows = pairs.map(([label, value]) => {
    const labelLines = wrapText(label, F_KV, Math.max(labelW, F_KV * 2))
    const valueLines = wrapText(value, F_KV, Math.max(valueW, F_KV * 2))
    return { labelLines, valueLines, height: Math.max(labelLines.length, valueLines.length) * lh }
  })

  const bodyH = rows.reduce((sum, row) => sum + row.height, 0) + Math.max(0, rows.length - 1) * rowGap
  const height = inner * 2 + bodyH
  const ops = [
    { type: 'roundrect', x: PAD, y: Math.round(topY), w: panelW, h: Math.round(height), r: 14, color: PANEL },
    { type: 'frame', x: PAD, y: Math.round(topY), w: panelW, h: Math.round(height), r: 14, color: PANEL_BORDER, t: 1 },
  ]

  let cursor = topY + inner
  rows.forEach((row, index) => {
    row.labelLines.forEach((line, lineIndex) => {
      pushText(ops, line, left, cursor + lineIndex * lh, F_KV, DIM)
    })
    const valueH = row.valueLines.length * lh
    const valueTop = cursor + Math.round((row.height - valueH) / 2)
    row.valueLines.forEach((line, lineIndex) => {
      const single = row.valueLines.length === 1
      const x = single ? right - measure(line, F_KV) : valueX
      pushText(ops, line, x, valueTop + lineIndex * lh, F_KV, SOFT)
    })
    cursor += row.height
    if (index < rows.length - 1) {
      ops.push({ type: 'rect', x: left, y: Math.round(cursor + rowGap / 2), w: innerW, h: 1, color: HAIRLINE })
      cursor += rowGap
    }
  })

  return { height, ops }
}

/* -------------------------------------------------------------------------- */
/* 页脚                                                                        */
/* -------------------------------------------------------------------------- */

function formatDate(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** @param {{footer:string}} doc */
function footerParts(doc) {
  const lines = doc.footer ? wrapLimited(doc.footer, F_FOOTER, MAX_FOOTER_LINES) : []
  const signature = wrapText(`${SIGNATURE} · ${formatDate(new Date())}`, F_FOOTER)
  return { lines, signature }
}

/** 页脚绘制；返回页脚结束时的 y。 */
function drawFooter(ops, parts, startY) {
  let y = startY + 18
  ops.push({ type: 'rect', x: PAD, y: Math.round(y), w: CONTENT_WIDTH, h: 1, color: HAIRLINE })
  y += 22
  for (const line of parts.lines) {
    pushText(ops, line, PAD, y, F_FOOTER, SOFT)
    y += lineHeight(F_FOOTER)
  }
  if (parts.lines.length) y += 6
  for (const line of parts.signature) {
    pushText(ops, line, PAD, y, F_FOOTER, DIM)
    y += lineHeight(F_FOOTER)
  }
  return y
}

/** 用一次性探针算出页脚总高度（与 drawFooter 严格一致）。 */
function footerHeight(parts) {
  const probe = []
  return drawFooter(probe, parts, 0)
}

/* -------------------------------------------------------------------------- */
/* 版面构建                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 构建一整张卡的绘制指令与画布高度。
 * @param {CardDoc} doc
 * @returns {{width:number, height:number, ops:Array<object>}}
 */
function buildCard(doc) {
  const d = normalizeDoc(doc)
  const footer = footerParts(d)
  const footerH = footerHeight(footer)
  const contentLimit = MAX_HEIGHT - PAD - footerH - MARKER_RESERVE

  const ops = []
  let y = PAD

  // 顶部强调条：紫色主条 + 左上金色短段
  ops.push({ type: 'rect', x: 0, y: 0, w: WIDTH, h: 4, color: ACCENT })
  ops.push({ type: 'rect', x: 0, y: 4, w: 128, h: 2, color: GOLD })

  // 徽章行
  if (d.badges.length) {
    const chipH = F_BADGE + 16
    let bx = PAD
    let by = y + 12
    for (const badge of d.badges) {
      const chipW = Math.round(measure(badge, F_BADGE) + 32)
      if (bx > PAD && bx + chipW > WIDTH - PAD) {
        bx = PAD
        by += chipH + 10
      }
      pushChip(ops, badge, bx, by, by + Math.round((chipH - F_BADGE * 1.32) / 2) + 1)
      bx += chipW + 12
    }
    y = by + chipH + 22
  }

  // 标题
  for (const line of wrapLimited(d.title, F_TITLE, 3)) {
    pushText(ops, line, PAD, y, F_TITLE, TEXT, true)
    y += lineHeight(F_TITLE)
  }

  // 标题下的细强调线：整条暗线 + 左侧紫色粗段
  y += 12
  ops.push({ type: 'rect', x: PAD, y: Math.round(y), w: CONTENT_WIDTH, h: 1, color: ACCENT_DARK })
  ops.push({ type: 'rect', x: PAD, y: Math.round(y) - 1, w: 168, h: 3, color: ACCENT })
  y += 24

  // 副标题
  if (d.subtitle) {
    for (const line of wrapLimited(d.subtitle, F_SUBTITLE, 3)) {
      pushText(ops, line, PAD, y, F_SUBTITLE, DIM)
      y += lineHeight(F_SUBTITLE)
    }
    y += 14
  }

  // 卡片级中文概括：紫色竖条 + 亮色正文，让「这张卡在说什么」先于英文条目被读到。
  if (d.intro) {
    const introLines = wrapLimited(d.intro, F_INTRO, 7, CONTENT_WIDTH - 26)
    if (introLines.length) {
      const introLH = lineHeight(F_INTRO)
      ops.push({
        type: 'rect',
        x: PAD,
        y: Math.round(y - 3),
        w: 5,
        h: Math.round(introLines.length * introLH - 8),
        color: ACCENT,
      })
      introLines.forEach((line, index) => {
        pushText(ops, line, PAD + 26, y + index * introLH, F_INTRO, SOFT)
      })
      y += introLines.length * introLH + 22
    }
  }

  // 内容块
  let truncated = false
  blocks: for (const block of d.blocks) {
    if (block.type === 'divider') {
      if (y + 40 > contentLimit) {
        truncated = true
        break blocks
      }
      ops.push({ type: 'rect', x: PAD, y: Math.round(y + 8), w: CONTENT_WIDTH, h: 1, color: HAIRLINE })
      y += 40
      continue
    }

    if (block.type === 'section') {
      const headingLines = block.heading ? wrapLimited(block.heading, F_HEADING, 2) : []
      if (headingLines.length) {
        const headingLH = lineHeight(F_HEADING)
        const headingH = headingLines.length * headingLH
        if (y + headingH + 14 > contentLimit) {
          truncated = true
          break blocks
        }
        ops.push({ type: 'rect', x: PAD, y: Math.round(y + 4), w: 6, h: headingH - 8, color: ACCENT })
        headingLines.forEach((line, index) => {
          pushText(ops, line, PAD + 22, y + index * headingLH, F_HEADING, GOLD, true)
        })
        y += headingH + 14
      }

      for (const rawLine of block.lines) {
        const bulletMatch = /^[-•·*]\s+/.exec(rawLine)
        const body = bulletMatch ? rawLine.replace(/^[-•·*]\s+/, '') : rawLine
        const wrapped = wrapText(body, F_BODY)
        if (!wrapped.length) {
          y += 10
          continue
        }
        for (let index = 0; index < wrapped.length; index += 1) {
          if (y + lineHeight(F_BODY) > contentLimit) {
            truncated = true
            break blocks
          }
          if (bulletMatch) {
            if (index === 0) {
              ops.push({
                type: 'rect',
                x: PAD + 7,
                y: Math.round(y + F_BODY * 0.62),
                w: 7,
                h: 7,
                color: GOLD,
              })
            }
            pushText(ops, wrapped[index], PAD + 28, y, F_BODY, block.dim ? DIM : SOFT)
          } else {
            pushText(ops, wrapped[index], PAD, y, F_BODY, block.dim ? DIM : SOFT)
          }
          y += lineHeight(F_BODY)
        }
        y += bulletMatch ? 8 : 6
      }
      y += 20
      continue
    }

    if (block.type === 'item') {
      const built = buildItem(block, y)
      if (y + built.height > contentLimit) {
        truncated = true
        break blocks
      }
      ops.push(...built.ops)
      y += built.height + 20
      continue
    }

    if (block.type === 'kv') {
      const built = buildKv(block, y)
      if (y + built.height > contentLimit) {
        truncated = true
        break blocks
      }
      ops.push(...built.ops)
      y += built.height + 20
      continue
    }
  }

  if (truncated) {
    y += 6
    pushText(ops, '… 内容过多，已截断', PAD, y, F_WHISPER, DIM)
    y += lineHeight(F_WHISPER) + 8
  }

  y = drawFooter(ops, footer, y)
  const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(y + PAD)))

  // 背景必须最先画，否则会盖住内容
  ops.unshift({ type: 'rect', x: 0, y: 0, w: WIDTH, h: height, color: BG })

  return { width: WIDTH, height, ops }
}

/* -------------------------------------------------------------------------- */
/* PowerShell 光栅化脚本                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 用 System.Drawing 把 ops 画成 PNG。
 * 沙箱禁止带管道的子进程（spawn EPERM），所以 stdio 完全忽略，
 * PowerShell 的报错写进同目录的 .log 文件，Node 侧再读回来。
 */
const PS_SCRIPT = [
  'param([string]$SpecPath, [string]$OutPath)',
  '$ErrorActionPreference = "Stop"',
  '$LogPath = "$OutPath.log"',
  'try {',
  '  Add-Type -AssemblyName System.Drawing',
  '  $spec = Get-Content -Raw -Encoding UTF8 $SpecPath | ConvertFrom-Json',
  '  $w = [int]$spec.width',
  '  $h = [int]$spec.height',
  '  $bmp = New-Object System.Drawing.Bitmap($w, $h)',
  '  $g = [System.Drawing.Graphics]::FromImage($bmp)',
  '  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias',
  '  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit',
  '  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality',
  '  $families = @((New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name })',
  '  $family = "Microsoft YaHei UI"',
  '  if ($families -notcontains $family) {',
  '    if ($families -contains "Microsoft YaHei") { $family = "Microsoft YaHei" }',
  '    elseif ($families -contains "Noto Sans SC") { $family = "Noto Sans SC" }',
  '    elseif ($families -contains "SimHei") { $family = "SimHei" }',
  '    else { $family = "Arial" }',
  '  }',
  '  function ConvertTo-Color([string]$hex) {',
  '    $c = $hex.TrimStart("#")',
  '    $a = 255',
  '    if ($c.Length -eq 8) { $a = [Convert]::ToInt32($c.Substring(0, 2), 16); $c = $c.Substring(2) }',
  '    $r = [Convert]::ToInt32($c.Substring(0, 2), 16)',
  '    $gg = [Convert]::ToInt32($c.Substring(2, 2), 16)',
  '    $b = [Convert]::ToInt32($c.Substring(4, 2), 16)',
  '    return [System.Drawing.Color]::FromArgb($a, $r, $gg, $b)',
  '  }',
  '  function New-RoundPath([float]$x, [float]$y, [float]$pw, [float]$ph, [float]$radius) {',
  '    $p = New-Object System.Drawing.Drawing2D.GraphicsPath',
  '    $d = [float]($radius * 2)',
  '    if ($d -gt $pw) { $d = [float]$pw }',
  '    if ($d -gt $ph) { $d = [float]$ph }',
  '    if ($d -le 0) {',
  '      $p.AddRectangle((New-Object System.Drawing.RectangleF($x, $y, $pw, $ph)))',
  '    } else {',
  '      $p.AddArc($x, $y, $d, $d, 180, 90)',
  '      $p.AddArc(($x + $pw - $d), $y, $d, $d, 270, 90)',
  '      $p.AddArc(($x + $pw - $d), ($y + $ph - $d), $d, $d, 0, 90)',
  '      $p.AddArc($x, ($y + $ph - $d), $d, $d, 90, 90)',
  '      $p.CloseFigure()',
  '    }',
  '    return $p',
  '  }',
  '  $sf = [System.Drawing.StringFormat]::GenericTypographic',
  '  $fonts = @{}',
  '  foreach ($op in $spec.ops) {',
  '    switch ($op.type) {',
  '      "rect" {',
  '        $brush = New-Object System.Drawing.SolidBrush((ConvertTo-Color $op.color))',
  '        $g.FillRectangle($brush, [float]$op.x, [float]$op.y, [float]$op.w, [float]$op.h)',
  '        $brush.Dispose()',
  '      }',
  '      "roundrect" {',
  '        $path = New-RoundPath ([float]$op.x) ([float]$op.y) ([float]$op.w) ([float]$op.h) ([float]$op.r)',
  '        $brush = New-Object System.Drawing.SolidBrush((ConvertTo-Color $op.color))',
  '        $g.FillPath($brush, $path)',
  '        $brush.Dispose()',
  '        $path.Dispose()',
  '      }',
  '      "frame" {',
  '        $path = New-RoundPath ([float]$op.x) ([float]$op.y) ([float]$op.w) ([float]$op.h) ([float]$op.r)',
  '        $pen = New-Object System.Drawing.Pen((ConvertTo-Color $op.color), [float]$op.t)',
  '        $g.DrawPath($pen, $path)',
  '        $pen.Dispose()',
  '        $path.Dispose()',
  '      }',
  '      "text" {',
  '        $style = [System.Drawing.FontStyle]::Regular',
  '        if ($op.bold) { $style = [System.Drawing.FontStyle]::Bold }',
  '        $key = "$($op.size)-$style"',
  '        if ($fonts.ContainsKey($key)) { $font = $fonts[$key] }',
  '        else {',
  '          $font = New-Object System.Drawing.Font($family, [float]$op.size, $style, [System.Drawing.GraphicsUnit]::Pixel)',
  '          $fonts[$key] = $font',
  '        }',
  '        $brush = New-Object System.Drawing.SolidBrush((ConvertTo-Color $op.color))',
  '        $g.DrawString([string]$op.text, $font, $brush, [float]$op.x, [float]$op.y, $sf)',
  '        $brush.Dispose()',
  '      }',
  '    }',
  '  }',
  '  $g.Dispose()',
  '  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)',
  '  $bmp.Dispose()',
  '} catch {',
  '  Set-Content -Path $LogPath -Value ($_.Exception.Message + " / " + $_.ScriptStackTrace) -Encoding UTF8',
  '  exit 1',
  '}',
  'if (Test-Path $LogPath) { Remove-Item $LogPath -Force }',
].join('\n')

/* -------------------------------------------------------------------------- */
/* 临时目录 / 落盘                                                             */
/* -------------------------------------------------------------------------- */

function cardDir() {
  const dir = path.join(tmpdir(), CARD_DIR_NAME)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 读取 PowerShell 侧错误日志（stderr 不可用，只能靠文件）。 */
function readLog(file) {
  try {
    return readFileSync(file, 'utf8').trim().slice(0, 400)
  } catch {
    return ''
  }
}

function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/* -------------------------------------------------------------------------- */
/* 公开 API                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 渲染一张 TRPG 图文卡，返回 PNG 绝对路径。
 * @param {CardDoc} doc
 * @returns {string} 绝对路径
 */
export function renderCard(doc) {
  if (process.platform !== 'win32') {
    throw new Error(
      `图文卡片渲染需要 Windows 的 PowerShell + System.Drawing（当前平台：${process.platform}），暂不支持在本机出图。`,
    )
  }

  const spec = buildCard(doc)
  const dir = cardDir()
  const kind = slugify(/** @type {any} */ (doc)?.kind)
  const stamp = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 8)
  const baseName = `trpg-card-${kind || stamp}-${random}`
  const outPath = path.join(dir, `${baseName}.png`)
  const specPath = path.join(dir, `${baseName}.json`)
  const scriptPath = path.join(dir, 'render-card.ps1')
  const logPath = `${outPath}.log`

  writeFileSync(specPath, JSON.stringify(spec), 'utf8')
  writeFileSync(scriptPath, PS_SCRIPT, 'utf8')

  const candidates = ['powershell.exe', 'pwsh.exe']
  let lastError
  for (const exe of candidates) {
    // 沙箱禁止 piped 子进程，stdio 必须完全忽略，错误走 .log 侧文件。
    // 注意：windowsHide:true 会让 libuv 用 CREATE_NO_WINDOW 建进程，在受限
    // 沙箱/无控制台的父进程下子进程会以 0xC0000142 (DLL init failed) 猝死，
    // 所以这里必须让 PowerShell 继承父控制台（windowsHide:false）。
    const result = spawnSync(
      exe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath, specPath, outPath],
      { timeout: 120000, windowsHide: false, stdio: 'ignore' },
    )
    if (result.error) {
      lastError = result.error
      continue
    }
    if (existsSync(outPath) && statSync(outPath).size > 2048) {
      rmSync(logPath, { force: true })
      rmSync(specPath, { force: true })
      cleanupOldCards(KEEP_OLD_CARDS)
      return outPath
    }
    const detail = readLog(logPath)
    lastError =
      detail ||
      (typeof result.status === 'number' && result.status !== 0
        ? `PowerShell 退出码 ${result.status}`
        : '图片已生成但内容为空')
  }

  rmSync(specPath, { force: true })
  throw new Error(
    `图文卡片渲染失败（需要 Windows PowerShell + System.Drawing）：${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  )
}

/**
 * 清理旧卡片，保留最新的 keep 张。
 * @param {number} [keep=40]
 * @returns {number} 删除的张数
 */
export function cleanupOldCards(keep = 40) {
  const limit = Number.isFinite(keep) ? Math.max(0, Math.floor(Number(keep))) : KEEP_OLD_CARDS
  const dir = path.join(tmpdir(), CARD_DIR_NAME)
  let removed = 0
  try {
    const entries = readdirSync(dir)
      .filter((name) => name.endsWith('.png'))
      .map((name) => {
        const file = path.join(dir, name)
        let mtime = 0
        try {
          mtime = statSync(file).mtimeMs
        } catch {
          /* ignore */
        }
        return { file, mtime }
      })
      .sort((a, b) => b.mtime - a.mtime)

    for (const entry of entries.slice(limit)) {
      try {
        rmSync(entry.file, { force: true })
        removed += 1
      } catch {
        /* best effort */
      }
    }

    // 顺手清掉遗留的 spec json（成功渲染时已删除，失败时才残留）
    const staleBefore = Date.now() - 6 * 60 * 60 * 1000
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const file = path.join(dir, name)
      try {
        if (statSync(file).mtimeMs < staleBefore) rmSync(file, { force: true })
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* 目录不存在或不可读：当作 0 */
  }
  return removed
}
