/**
 * dsh-plugin-trpg / investigator
 *
 * COC 7e 随机调查员生成器：3d6×5 基础属性、(2d6+6)×5 的 SIZ/INT/EDU、
 * 年龄修正、HP/MP/SAN/幸运/MOV/伤害加成，职业技能点 = EDU×2、兴趣点 = INT×2。
 * 职业来自 data/occupations.json（缺失时用内置兜底表）。
 * @module dsh-plugin-trpg/investigator
 */

import { rollDice, damageBonus, movement } from './dice.js'
import { getStore } from './store.js'

const SURNAMES = ['史密斯', '布朗', '米勒', '威尔逊', '泰勒', '安德森', '卡特', '沃德', '格雷', '布莱克', '莫里斯', '海耶斯', '道森', '兰开斯特', '惠特尼', '罗斯', '麦克雷', '菲尔普斯']
const GIVEN = ['亚瑟', '伊芙琳', '亨利', '玛格丽特', '托马斯', '艾琳', '乔治', '多萝西', '詹姆斯', '海伦', '查尔斯', '罗丝', '威廉', '爱丽丝', '爱德华', '艾格尼丝', '弗雷德里克', '薇薇安']

const FALLBACK_OCCUPATIONS = [
  { id: 'detective', name: '侦探', nameEn: 'Private Investigator', creditMin: 20, creditMax: 45, skills: ['侦查', '聆听', '心理学', '话术', '法律', '图书馆使用', '射击（手枪）', '潜行'] },
  { id: 'journalist', name: '记者', nameEn: 'Journalist', creditMin: 9, creditMax: 30, skills: ['侦查', '聆听', '图书馆使用', '话术', '心理学', '摄影', '历史', '母语'] },
  { id: 'doctor', name: '医生', nameEn: 'Doctor of Medicine', creditMin: 30, creditMax: 80, skills: ['医学', '急救', '心理学', '生物学', '拉丁语', '药剂学', '侦查', '聆听'] },
  { id: 'antiquarian', name: '古物学家', nameEn: 'Antiquarian', creditMin: 20, creditMax: 40, skills: ['考古学', '历史', '图书馆使用', '估价', '拉丁语', '侦查', '话术', '艺术与手艺（修复）'] },
  { id: 'professor', name: '教授', nameEn: 'Professor', creditMin: 20, creditMax: 70, skills: ['图书馆使用', '历史', '心理学', '拉丁语', '说服', '侦查', '母语', '科学（人类学）'] },
  { id: 'police', name: '警察', nameEn: 'Police Officer', creditMin: 9, creditMax: 30, skills: ['侦查', '聆听', '心理学', '法律', '射击（手枪）', '格斗（斗殴）', '急救', '汽车驾驶'] },
  { id: 'occultist', name: '神秘学家', nameEn: 'Occultist', creditMin: 9, creditMax: 65, skills: ['神秘学', '图书馆使用', '历史', '心理学', '话术', '侦查', '拉丁语', '艺术与手艺（占卜）'] },
  { id: 'dilettante', name: '花花公子/名媛', nameEn: 'Dilettante', creditMin: 50, creditMax: 99, skills: ['艺术与手艺', '射击（步枪）', '话术', '汽车驾驶', '心理学', '侦查', '聆听', '骑术'] },
]

/** COC 7e 技能基础值（母语/闪避随属性变化，单独处理）。 */
const BASE_SKILLS = {
  会计: 5, 人类学: 1, 估价: 5, 考古学: 1, 魅惑: 15, 攀爬: 20, 乔装: 5,
  汽车驾驶: 20, 电气维修: 10, 话术: 5, 急救: 30, 历史: 5, 恐吓: 15,
  跳跃: 20, 法律: 5, 图书馆使用: 20, 聆听: 20, 锁匠: 1, 机械维修: 10,
  医学: 1, 博物学: 10, 导航: 10, 潜行: 20, 表演: 5, 说服: 10, 心理学: 10,
  骑术: 5, 侦查: 25, 生存: 10, 游泳: 20, 投掷: 20, 追踪: 10, 神秘学: 5,
  潜水: 1, 爆破: 1, 读唇: 1, 催眠: 1, 炮术: 1, 计算机: 5, 电子学: 1,
  操作重械: 1, 摄影: 5, 拉丁语: 1, 药剂学: 1, 生物学: 1, 母语: 0, 闪避: 0,
}

/** COC 7e base value of a skill for this investigator. */
function baseOf(name, characteristics) {
  const key = String(name ?? '')
  if (key === '母语') return characteristics.EDU
  if (key === '闪避') return Math.floor(characteristics.DEX / 2)
  if (key.startsWith('格斗')) return 25
  if (key.startsWith('射击')) return 20
  if (key.startsWith('艺术与手艺')) return 5
  if (key.startsWith('科学')) return 1
  return BASE_SKILLS[key] ?? 5
}

const INTEREST_POOL = ['侦查', '聆听', '图书馆使用', '心理学', '潜行', '急救', '话术', '闪避', '说服']

function pick(list) {
  return list[Math.floor(Math.random() * list.length)]
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function round5(value) {
  return Math.round(value / 5) * 5
}

function ageAdjust(age) {
  const adj = { str: 0, con: 0, dex: 0, app: 0, edu: 0 }
  if (age <= 19) { adj.str = -5; adj.siz = -5; adj.edu = -5 }
  else if (age <= 39) { /* unchanged */ }
  else if (age <= 49) { adj.str = -5; adj.con = -5; adj.dex = -5; adj.app = -5; adj.edu = 5 }
  else if (age <= 59) { adj.str = -10; adj.con = -10; adj.dex = -10; adj.app = -10; adj.edu = 10 }
  else if (age <= 69) { adj.str = -20; adj.con = -20; adj.dex = -20; adj.app = -20; adj.edu = 20 }
  else if (age <= 79) { adj.str = -40; adj.con = -40; adj.dex = -40; adj.app = -40; adj.edu = 40 }
  else { adj.str = -80; adj.con = -80; adj.dex = -80; adj.app = -80; adj.edu = 80 }
  return adj
}

function roll3d6x5() {
  return rollDice('3d6').total * 5
}

function roll2d6p6x5() {
  return (rollDice('2d6').total + 6) * 5
}

function findOccupation(requested) {
  const store = getStore()
  const pool = store.occupations?.length ? store.occupations : FALLBACK_OCCUPATIONS
  const keyword = String(requested ?? '').trim().toLowerCase()
  if (!keyword) return { occupation: pick(pool), pool }
  const hit = pool.find((job) => `${job.name} ${job.nameEn ?? ''} ${(job.aliases ?? []).join(' ')}`.toLowerCase().includes(keyword))
    ?? pool.find((job) => (job.skills ?? []).some((skill) => String(skill).includes(keyword)))
  return { occupation: hit ?? pick(pool), pool, matched: Boolean(hit) }
}

function distribute(points, skills, cap, characteristics) {
  const allocable = skills.filter((skill) => baseOf(skill, characteristics) < cap)
  const pool = allocable.length ? allocable : skills
  const values = new Map(skills.map((skill) => [skill, baseOf(skill, characteristics)]))
  let left = points
  let guard = 0
  while (left > 0 && guard < 600) {
    guard += 1
    const skill = pick(pool)
    const step = Math.min(5, left)
    const current = values.get(skill) ?? baseOf(skill, characteristics)
    if (current + step > cap) continue
    values.set(skill, current + step)
    left -= step
  }
  return [...values.entries()].map(([name, value]) => ({ name, value }))
}

/**
 * Generate one COC 7e investigator.
 * @param {{occupation?:string, age?:number, name?:string, seedNote?:string}} options
 */
export function generateInvestigator(options = {}) {
  const age = Math.min(89, Math.max(15, Math.trunc(Number(options.age) || randInt(20, 55))))
  const adj = ageAdjust(age)
  const base = {
    STR: roll3d6x5(),
    CON: roll3d6x5(),
    DEX: roll3d6x5(),
    APP: roll3d6x5(),
    POW: roll3d6x5(),
    SIZ: roll2d6p6x5(),
    INT: roll2d6p6x5(),
    EDU: roll2d6p6x5(),
  }
  const characteristics = {
    STR: Math.max(5, base.STR + (adj.str ?? 0)),
    CON: Math.max(5, base.CON + (adj.con ?? 0)),
    DEX: Math.max(5, base.DEX + (adj.dex ?? 0)),
    APP: Math.max(5, base.APP + (adj.app ?? 0)),
    POW: base.POW,
    SIZ: Math.max(5, base.SIZ + (adj.siz ?? 0)),
    INT: base.INT,
    EDU: Math.max(5, base.EDU + (adj.edu ?? 0)),
  }
  const { occupation } = findOccupation(options.occupation)
  const skills = Array.isArray(occupation.skills) && occupation.skills.length ? occupation.skills : FALLBACK_OCCUPATIONS[0].skills
  const occPoints = characteristics.EDU * 2
  const intPoints = characteristics.INT * 2
  const occSkills = distribute(occPoints, skills, 70, characteristics)
  const interest = distribute(intPoints, INTEREST_POOL, 60, characteristics)
  const merged = new Map()
  const coreSkills = ['母语', '闪避']
  for (const skill of coreSkills) merged.set(skill, baseOf(skill, characteristics))
  for (const skill of [...occSkills, ...interest]) {
    merged.set(skill.name, Math.max(merged.get(skill.name) ?? 0, skill.value))
  }
  const credit = round5(randInt(
    Math.min(occupation.creditMin ?? 10, occupation.creditMax ?? 40),
    Math.max(occupation.creditMin ?? 10, occupation.creditMax ?? 40),
  ))
  merged.set('信用评级', credit)
  const skillList = [...merged.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  const hp = Math.floor((characteristics.CON + characteristics.SIZ) / 10)
  const mp = Math.floor(characteristics.POW / 5)
  const db = damageBonus(characteristics.STR, characteristics.SIZ)
  const mov = movement(characteristics.DEX, characteristics.STR, characteristics.SIZ, age)
  const luck = age <= 19
    ? Math.max(rollDice('3d6').total, rollDice('3d6').total) * 5
    : rollDice('3d6').total * 5
  const name = String(options.name ?? '').trim() || `${pick(GIVEN)}·${pick(SURNAMES)}`
  const background = `出生于 ${randInt(1880, 1910)} 年的${pick(['波士顿', '伦敦', '芝加哥', '新奥尔良', '阿卡姆', '利物浦'])}，${pick([
    '因为一桩无法解释的失踪案开始接触神秘事件',
    '在旧书店里翻到一本不该存在的笔记',
    '收到一封来自已故友人的信',
    '在报纸上读到一篇被撤回的报道后无法释怀',
  ])}。`
  return {
    name,
    age,
    occupation: occupation.name,
    occupationEn: occupation.nameEn ?? '',
    characteristics,
    hp,
    mp,
    san: characteristics.POW,
    luck,
    mov,
    db: db.db,
    build: db.build,
    skills: skillList,
    credit,
    background,
    gear: pick([
      ['笔记本', '钢笔', '手电筒', '怀表'],
      ['相机', '胶卷', '火柴', '小刀'],
      ['急救包', '眼镜', '威士忌酒壶'],
      ['左轮手枪（.38）', '备用子弹', '烟斗'],
    ]).slice(),
    note: options.occupation ? '' : '随机职业；指定职业可再问一次，例如「生成一个医生调查员」。',
  }
}
