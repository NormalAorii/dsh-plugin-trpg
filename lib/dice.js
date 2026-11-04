/**
 * dsh-plugin-trpg / dice
 *
 * 掷骰与判定引擎：通用骰式（NdM±K、取高/取低）、COC 7e 技能判定
 * （奖励骰/惩罚骰、大成功/极难/困难/常规/大失败）、COC 理智检定、
 * D&D 5e d20 检定（优势/劣势/DC）。纯函数，无外部依赖。
 * @module dsh-plugin-trpg/dice
 */

const MAX_DICE = 200

/** Cryptographically-flavoured uniform integer in [1, sides]. */
function d(sides) {
  const n = Math.max(1, Math.trunc(sides))
  return Math.floor(Math.random() * n) + 1
}

/** Roll one d100 as tens+units; tens/units 0 = 100. */
function d100Tens() {
  return Math.floor(Math.random() * 10)
}
function d100Units() {
  return Math.floor(Math.random() * 10)
}
function assemble(tens, units) {
  const value = tens * 10 + units
  return value === 0 ? 100 : value
}

/**
 * Parse and roll a classic dice expression.
 * Supported: `XdY`, `+K`/`-K` flat modifiers, `khN`/`klN` keep highest/lowest of
 * the rolled dice, e.g. `4d6kh3`, `2d6+3`, `1d100`, `3d8-1`.
 * @param {string} expression
 */
export function rollDice(expression) {
  const input = String(expression ?? '').replace(/\s+/g, '').toLowerCase()
  const match = /^(\d{0,3})d(\d{1,4})((?:kh|kl)?\d{0,3})?([+-]\d{1,4})?$/.exec(input)
  if (!match) throw new Error(`看不懂骰式「${expression}」，试试 1d100、2d6+3、4d6kh3`)
  const count = Math.min(MAX_DICE, Math.max(1, Number.parseInt(match[1] || '1', 10)))
  const sides = Math.max(2, Number.parseInt(match[2], 10))
  const keepRaw = match[3] || ''
  const flat = Number.parseInt(match[4] || '0', 10)
  const keepMode = keepRaw.startsWith('kh') ? 'kh' : keepRaw.startsWith('kl') ? 'kl' : ''
  const keepCount = keepMode ? Math.max(1, Number.parseInt(keepRaw.slice(2) || '1', 10)) : 0

  const rolls = Array.from({ length: count }, () => d(sides))
  let kept = rolls.slice()
  if (keepMode) {
    const sorted = rolls.slice().sort((a, b) => (keepMode === 'kh' ? b - a : a - b))
    kept = sorted.slice(0, Math.min(keepCount, rolls.length))
  }
  const total = kept.reduce((sum, value) => sum + value, 0) + flat
  const detail = keepMode
    ? `${count}d${sides}: [${rolls.join(', ')}] 取${keepMode === 'kh' ? '高' : '低'}${kept.length} [${kept.join(', ')}]`
    : `${count}d${sides}: [${rolls.join(', ')}]`
  return {
    expression: input,
    rolls,
    kept,
    flat,
    total,
    detail: `${detail}${flat ? ` ${flat > 0 ? '+' : ''}${flat}` : ''} = ${total}`,
  }
}

/** One COC d100 roll with up to two bonus/penalty dice. */
export function rollPercentile(bonus = 0, penalty = 0) {
  // COC never stacks a bonus die and a penalty die: they cancel out first.
  const b = Math.max(0, Math.min(2, Math.trunc(bonus)))
  const p = Math.max(0, Math.min(2, Math.trunc(penalty)))
  const extra = Math.max(0, b - p)
  const extraPenalty = Math.max(0, p - b)
  const tens = [d100Tens()]
  for (let i = 0; i < extra; i += 1) tens.push(d100Tens())
  for (let i = 0; i < extraPenalty; i += 1) tens.push(d100Tens())
  const units = d100Units()
  const values = tens.map((t) => assemble(t, units))
  const mode = extra > extraPenalty ? 'bonus' : extraPenalty > extra ? 'penalty' : 'normal'
  let chosen
  let keptTens
  if (mode === 'bonus') {
    const best = Math.min(...values)
    chosen = best
    keptTens = tens[values.indexOf(best)]
  } else if (mode === 'penalty') {
    const worst = Math.max(...values)
    chosen = worst
    keptTens = tens[values.indexOf(worst)]
  } else {
    chosen = assemble(tens[0], units)
    keptTens = tens[0]
  }
  return { roll: chosen, units, tens: keptTens, all: values, mode, bonus: extra, penalty: extraPenalty }
}

/** Classify one d100 result against a skill/characteristic target. */
export function classify(roll, target) {
  const t = Math.max(1, Math.trunc(target))
  if (roll === 1) return { level: 'critical', zh: '大成功', icon: '🌟' }
  if (roll <= Math.floor(t / 5)) return { level: 'extreme', zh: '极难成功', icon: '💎' }
  if (roll <= Math.floor(t / 2)) return { level: 'hard', zh: '困难成功', icon: '🔥' }
  if (roll <= t) return { level: 'regular', zh: '常规成功', icon: '✅' }
  if (roll === 100 || (t < 50 && roll >= 96)) return { level: 'fumble', zh: '大失败', icon: '💀' }
  return { level: 'fail', zh: '失败', icon: '❌' }
}

/**
 * COC 7e skill check.
 * @param {{target:number, label?:string, bonus?:number, penalty?:number, note?:string}} options
 */
export function cocCheck(options) {
  const target = Math.max(1, Math.min(99, Math.trunc(Number(options.target) || 0)))
  const bonus = Math.max(0, Math.trunc(Number(options.bonus) || 0))
  const penalty = Math.max(0, Math.trunc(Number(options.penalty) || 0))
  const roll = rollPercentile(bonus, penalty)
  const tier = classify(roll.roll, target)
  const label = options.label ? String(options.label) : '技能'
  const dice = roll.mode === 'bonus'
    ? `奖励骰×${roll.bonus}：候选 [${roll.all.join(', ')}] → 取 ${roll.roll}`
    : roll.mode === 'penalty'
      ? `惩罚骰×${roll.penalty}：候选 [${roll.all.join(', ')}] → 取 ${roll.roll}`
      : `D100 = ${roll.roll}`
  const thresholds = `目标 ${target}：极难≤${Math.floor(target / 5)} / 困难≤${Math.floor(target / 2)} / 常规≤${target}`
  const lines = [
    `🎲 ${label}检定 · ${tier.icon} ${tier.zh}`,
    dice,
    thresholds,
  ]
  if (options.note) lines.push(String(options.note))
  return { roll: roll.roll, tier, target, text: lines.join('\n'), bonus, penalty }
}

/** COC 7e opposed check between two targets. */
export function cocOpposed(attacker, defender) {
  const a = cocCheck({ target: attacker, label: '主动方' })
  const b = cocCheck({ target: defender, label: '对抗方' })
  const rank = { fumble: -1, fail: 0, regular: 1, hard: 2, extreme: 3, critical: 4 }
  const result = rank[a.tier.level] === rank[b.tier.level]
    ? '平手（更高技能值或守方获胜，视房规/情境）'
    : rank[a.tier.level] > rank[b.tier.level] ? '主动方胜出' : '对抗方胜出'
  return [a.text, '', b.text, '', `🏁 结果：${result}`].join('\n')
}

/**
 * COC 7e sanity check. `loss` is either a number or a dice expression like
 * `1d6`; success reduces to the smaller loss, failure applies the bigger one.
 * @param {{target:number, loss:string, label?:string}} options
 */
export function cocSanCheck(options) {
  const target = Math.max(1, Math.min(99, Math.trunc(Number(options.target) || 0)))
  const check = cocCheck({ target, label: options.label ? `理智（${options.label}）` : '理智' })
  const [successLoss, failLoss] = String(options.loss ?? '1d6').split('/').map((part) => part.trim())
  const success = check.tier.level !== 'fail' && check.tier.level !== 'fumble'
  const lossExpr = success ? successLoss || '0' : failLoss || successLoss || '1d6'
  let loss = 0
  try {
    loss = /^\d+$/.test(lossExpr) ? Number(lossExpr) : rollDice(lossExpr).total
  } catch {
    loss = 0
  }
  const lines = [check.text, '', success ? `理智损失：${lossExpr} → -${loss} SAN` : `理智损失：${lossExpr} → -${loss} SAN`]
  return { ...check, success, loss, text: lines.join('\n') }
}

/** D&D 5e d20 check. */
export function dndCheck(options) {
  const dc = Math.max(1, Math.trunc(Number(options.dc) || 15))
  const modifier = Math.trunc(Number(options.modifier) || 0)
  const mode = options.advantage === true || options.advantage === 'advantage' ? 'advantage'
    : options.disadvantage === true || options.advantage === 'disadvantage' ? 'disadvantage' : 'normal'
  let rolls = [d(20)]
  if (mode !== 'normal') rolls.push(d(20))
  const chosen = mode === 'advantage' ? Math.max(...rolls) : mode === 'disadvantage' ? Math.min(...rolls) : rolls[0]
  const total = chosen + modifier
  const success = total >= dc
  const label = options.label ? String(options.label) : '检定'
  const lines = [
    `🎲 ${label} · D20 检定`,
    `${mode === 'normal' ? `D20: ${chosen}` : `${mode === 'advantage' ? '优势' : '劣势'}：候选 [${rolls.join(', ')}] → 取 ${chosen}`}${modifier ? ` ${modifier > 0 ? '+' : ''}${modifier}` : ''} = ${total}`,
    `DC ${dc} → ${success ? '✅ 成功' : '❌ 失败'}`,
  ]
  if (chosen === 20) lines.push('🌟 天然 20：大成功')
  if (chosen === 1) lines.push('💀 天然 1：大失败')
  return { total, success, text: lines.join('\n') }
}

/** COC damage bonus / build from STR+SIZ (7e table). */
export function damageBonus(str, siz) {
  const total = Math.trunc(Number(str) || 0) + Math.trunc(Number(siz) || 0)
  let db = '0'
  let build = 0
  if (total <= 64) { db = '-2'; build = -2 }
  else if (total <= 84) { db = '-1'; build = -1 }
  else if (total <= 124) { db = '0'; build = 0 }
  else if (total <= 164) { db = '+1d4'; build = 1 }
  else if (total <= 204) { db = '+1d6'; build = 2 }
  else if (total <= 284) { db = '+2d6'; build = 3 }
  else if (total <= 364) { db = '+3d6'; build = 4 }
  else { db = '+4d6'; build = 5 }
  return { total, db, build }
}

/** Movement rate from DEX/STR/SIZ comparison and age (7e). */
export function movement(dex, str, siz, age = 30) {
  const d = Math.trunc(Number(dex) || 0)
  const s = Math.trunc(Number(str) || 0)
  const z = Math.trunc(Number(siz) || 0)
  let mov = 7
  if (d < s && z < s) mov = 5
  else if (d > s || z > s) mov = 8
  else if (d === s && z === s) mov = 7
  else mov = 6
  if (age >= 40 && age < 50) mov -= 1
  else if (age >= 50 && age < 60) mov -= 2
  else if (age >= 60 && age < 70) mov -= 3
  else if (age >= 70 && age < 80) mov -= 4
  else if (age >= 80) mov -= 5
  return Math.max(1, mov)
}
