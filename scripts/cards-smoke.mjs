#!/usr/bin/env node
/**
 * dsh-plugin-trpg / cards smoke test
 *
 * 构建 5 种真实卡片（菜单 / 新品清单 / 模组详情 / 社区摘要 / 规则速查），
 * 逐张渲染并校验：文件存在、PNG magic、IHDR 宽度 == 1080、高度在 720–3000 之间。
 * 渲染出的 PNG 会留在系统临时目录里方便人眼检查，验证完可手动删除。
 *
 * 运行：node dsh-plugin-trpg/scripts/cards-smoke.mjs
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { renderCard, cleanupOldCards } from '../lib/cards.js'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const EXPECTED_WIDTH = 1080
const MIN_HEIGHT = 720
const MAX_HEIGHT = 3000

/** @type {Array<{name: string, doc: object}>} */
const CASES = [
  {
    name: 'menu',
    doc: {
      kind: 'menu',
      title: 'TRPG 跑团智囊',
      subtitle: 'QQ 群里的跑团参谋：规则速查、模组推荐、随机车卡、社区热帖',
      badges: ['COC 7E', 'DND 5E', 'GV 试玩'],
      blocks: [
        {
          type: 'section',
          heading: '能做什么',
          lines: [
            '- 规则速查：判定难度、奖励骰、对抗检定，一次说清',
            '- 模组推荐：按人数 / 时长 / 恐怖度筛，附获取渠道',
            '- 随机车卡与掷骰：3d6 连点、1d100 检定、疯狂发作表',
          ],
        },
        {
          type: 'kv',
          pairs: [
            ['规则速查', '发送「COC 判定」'],
            ['模组推荐', '发送「模组 3人 4小时」'],
            ['随机车卡', '发送「车卡 COC 1920s」'],
            ['社区热帖', '发送「跑团热帖」'],
          ],
        },
        {
          type: 'item',
          badge: '新功能',
          title: 'DriveThruRPG 新品速递',
          meta: '每日 08:00',
          body: '抓取当天上架的免费与低价模组，标注英文原名、页数与作者，方便直接下单。',
        },
        { type: 'divider' },
        { type: 'section', heading: '使用提示', lines: ['所有数值以规则书为准，卡片只做速查，不替代守秘人判断。'], dim: true },
        // 空块必须被安全接受
        { type: 'section', lines: [] },
        { type: 'kv', pairs: [] },
      ],
      footer: '发送「帮助」查看完整指令菜单',
    },
  },
  {
    name: 'releases',
    doc: {
      kind: 'releases',
      title: '本周新品速递',
      subtitle: 'DriveThruRPG 免费与低价模组 · 2026 年第 44 周',
      badges: ['DriveThruRPG', '免费 / Pay What You Want'],
      blocks: [
        {
          type: 'item',
          title: 'The Lantern of Ashford',
          meta: '免费 · 28 页',
          badge: 'COC',
          body: '一桩发生在英格兰乡间的灯塔失踪案，适合 2–4 名调查员，单次 3 小时结团。附 4 张手绘线索卡。',
        },
        {
          type: 'item',
          title: 'Salt & Iron: A Viking Bestiary',
          meta: 'US$4.99 · 96 页',
          badge: 'DND 5E',
          body: '北欧风格怪物图鉴，收录 42 种生物，含 6 个可复用遭遇表与一份船只航行规则。',
        },
        {
          type: 'item',
          title: 'Cthulhu Confidential: Three Scenarios',
          meta: 'US$9.99 · 152 页',
          badge: 'GUMSHOE',
          body: '三个单调查员剧本，强调线索链而非战斗；每个剧本标注了最短通关路径与最坏结局。',
        },
        { type: 'divider' },
        {
          type: 'section',
          heading: '捡漏提示',
          lines: [
            '- 部分作者会在上架 48 小时内降价，先加收藏再观望',
            '- Pay What You Want 的模组建议至少给 US$1，支持作者继续写',
          ],
          dim: true,
        },
      ],
      footer: '价格与页数以 DriveThruRPG 页面为准',
    },
  },
  {
    name: 'module',
    doc: {
      kind: 'module',
      title: '《猩红文档》The Scarlet Documents：1920 年代阿卡姆调查员战役',
      subtitle: '一个从图书馆借阅记录开始的六年长团，适合喜欢线索墙与考古调查的小队',
      badges: ['战役', '6 章', '2–4 人'],
      blocks: [
        {
          type: 'kv',
          pairs: [
            ['作者 / 出版', 'M. R. Halloway · Chaosium 授权第三方'],
            ['页数', '214 页（含 32 页玩家 handout）'],
            ['预计时长', '6 章 × 3 次 × 4 小时 ≈ 72 小时'],
            ['难度', '中高：调查为主，后期有 2 场强制战斗'],
          ],
        },
        {
          type: 'section',
          heading: '故事梗概',
          lines: [
            '1923 年冬，米斯卡塔尼克大学图书馆管理员在整理闭架书库时，发现一批从未登记借出的「猩红文档」。每份文档都指向同一个家族，而借阅记录上的名字，早在十年前就已下葬。',
            '调查员从借阅卡、邮局投递记录与当地报纸的三方对照开始，逐步拼出一条横跨阿卡姆、金斯波特与因斯茅斯的货物路线。战役没有单一反派，真相随调查进度分层揭开。',
          ],
        },
        {
          type: 'section',
          heading: '老手提示',
          lines: [
            '- 第二章的档案室是全战役信息枢纽，务必让玩家建立自己的线索表',
            '- 若小队缺少图书馆使用技能，守秘人可把关键线索改到报社档案科',
            '- 第五章的战斗不是必败局，但撤退会比硬拼留下更多可玩线索',
          ],
        },
        {
          type: 'item',
          title: '推荐人群',
          meta: '适合新手守秘人',
          body: '章节结构清晰，每章都有独立的调查目标与复盘段落，是少数可以直接照书跑的战役。缺点是文本密度大，需要提前做 NPC 速查表。',
        },
      ],
      footer: '模组评价来自社区讨论，非官方评分',
    },
  },
  {
    name: 'community',
    doc: {
      kind: 'community',
      title: '国内跑团社区摘要',
      subtitle: '最近 48 小时值得看的讨论 · 采集自公开板块',
      badges: ['社区', '48 小时'],
      blocks: [
        {
          type: 'item',
          title: '新人第一次当守秘人，开场怎么讲？',
          meta: '312 回复',
          badge: 'COC',
          body: '高赞回答给出「三句话开场」模板：时间地点、异常细节、玩家为什么不能走。评论区整理了一份可直接套用的冷开场清单。',
        },
        {
          type: 'item',
          title: '骰子灌铅式离谱判定合集',
          meta: '1.2 万浏览',
          badge: '整活',
          body: '连续 5 个 01 的截图引发连锁晒图，附带「如何优雅地接受玩家大成功」讨论，适合下饭。',
        },
        {
          type: 'item',
          title: '写长团设定的五个坏习惯',
          meta: '186 回复',
          badge: '方法',
          body: '作者认为最常见的坑是「设定即剧情」：写了一万字世界观，却没有一句能直接变成玩家今晚要做的事。文中给出把设定改写成场景的表格方法。',
        },
        { type: 'divider' },
        {
          type: 'section',
          heading: '争议话题（谨慎围观）',
          lines: ['「战斗规则是否应该简化」再次开战，双方各执一词，建议直接看结论贴。'],
          dim: true,
        },
      ],
      footer: '摘要由机器人整理，观点不代表本服务立场',
    },
  },
  {
    name: 'rules',
    doc: {
      kind: 'rules',
      title: 'COC 第七版 · 判定速查',
      subtitle: '跑团中途最常翻到的那一页：难度、奖励骰与对抗判定',
      badges: ['COC 7E', '速查'],
      blocks: [
        {
          type: 'kv',
          pairs: [
            ['常规成功', '技能值 × 1'],
            ['困难成功', '技能值 ÷ 2（向下取整）'],
            ['极难成功', '技能值 ÷ 5（向下取整）'],
            ['大成功 / 大失败', '01 / 100（或技能值 ≥ 50 时的 96–100）'],
          ],
        },
        {
          type: 'section',
          heading: '检定怎么掷',
          lines: [
            '- 先声明要达成的目标，再由守秘人决定难度等级',
            '- 奖励骰 / 惩罚骰：多掷一个十位骰，取更优或更差的结果',
            '- 一次行动只掷一次；重复尝试要有代价或时间成本',
            '- 对抗检定：双方各掷，成功等级更高者胜；平手时主动方获胜',
          ],
        },
        {
          type: 'section',
          heading: '常见误区',
          lines: [
            '把「查找线索」当成必须成功的动作。线索应当推动故事，掷骰只决定获取的速度与代价。失败可以是「线索找到了，但你留下了痕迹」。',
            'A failed Library Use roll should never stop the scenario. Give the clue, but let the failure cost time, sanity, or expose the investigators to the antagonist.',
          ],
          dim: true,
        },
        {
          type: 'section',
          heading: '战斗一轮流程',
          lines: [
            '- 按 DEX 从高到低行动，同 DEX 时比较敏捷或由守秘人裁定',
            '- 枪械在近距离回合内可连续射击，遵守武器射速',
            '- 受到伤害后做体质检定，失败则进入重伤状态',
          ],
        },
      ],
      footer: '数值速查，规则原文以《克苏鲁的呼唤》第七版规则书为准',
    },
  },
]

/** 只读 PNG 头部解析 IHDR。 */
function inspectPng(file) {
  if (!existsSync(file)) throw new Error('文件不存在')
  const bytes = statSync(file).size
  const buffer = readFileSync(file)
  if (buffer.length < 33) throw new Error(`文件过小（${buffer.length} 字节）`)
  if (!buffer.subarray(0, 8).equals(PNG_MAGIC)) throw new Error('PNG magic 不匹配')
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') throw new Error('缺少 IHDR 数据块')
  return { bytes, width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

const beforeCleanup = cleanupOldCards(400) // 先清一次旧图，保证本次结果干净
const results = []
let failures = 0

for (const testCase of CASES) {
  try {
    const startedAt = Date.now()
    const file = renderCard(testCase.doc)
    const elapsed = Date.now() - startedAt
    const info = inspectPng(file)
    if (info.width !== EXPECTED_WIDTH) throw new Error(`宽度 ${info.width} ≠ ${EXPECTED_WIDTH}`)
    if (info.height < MIN_HEIGHT || info.height > MAX_HEIGHT) {
      throw new Error(`高度 ${info.height} 超出 ${MIN_HEIGHT}–${MAX_HEIGHT}`)
    }
    results.push({ name: testCase.name, file, ...info, elapsed })
    console.log(`PASS ${testCase.name.padEnd(10)} ${info.width}x${info.height}  ${info.bytes} B  ${elapsed} ms`)
    console.log(`     ${file}`)
  } catch (error) {
    failures += 1
    console.error(`FAIL ${testCase.name.padEnd(10)} ${error instanceof Error ? error.message : String(error)}`)
  }
}

const removed = cleanupOldCards(40)
console.log(`\n[cards-smoke] ${results.length}/${CASES.length} 渲染成功，宽度全部 ${EXPECTED_WIDTH}px`)
console.log(`[cards-smoke] cleanupOldCards: 预清理 ${beforeCleanup} 张，保留 40 张时清理 ${removed} 张`)
if (failures > 0) {
  console.error(`[cards-smoke] ${failures} 个用例失败`)
  process.exitCode = 1
}
