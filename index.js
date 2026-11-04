/**
 * dsh-plugin-trpg — Cordis plugin entry.
 *
 * 为中文 TRPG 跑团 QQ 机器人提供 16 个查询工具：
 * 菜单、全库搜索、DriveThruRPG/DMs Guild 新上架、Chaosium 官方动态、
 * 行业新闻、社区热帖、模组库、规则速查、掷骰判定、随机车卡、
 * 术语、新手指南、系统选型、图文卡片（PNG）、数据诊断。
 * @module dsh-plugin-trpg
 */

import { loadDefineTool } from './lib/core.js'
import { createTools, TOOL_NAMES } from './lib/tools.js'
import { getStore } from './lib/store.js'

/** Cordis plugin name. */
export const name = 'dsh-plugin-trpg'

/** This plugin only requires the tool registry. */
export const inject = ['tools']

export { TOOL_NAMES }

/**
 * Model-facing hint. Kept short: it is injected for every agent of this
 * profile, not only QQ sessions.
 */
const SYSTEM_HINT = [
  'TRPG 跑团咨询（QQ 机器人）：用户问跑团相关问题时',
  '· 新规则/新模组/免费或便宜下载 → trpg_dtrpg（DriveThruRPG / DMs Guild），',
  '· COC 母公司 Chaosium 新规则新扩展 → trpg_chaosium，行业新闻 → trpg_news，社区热帖/经验贴 → trpg_community（channels=true 给资源渠道清单），',
  '· 用户点名某个规则/系统（如三角机构 Triangle Agency、COC、DND、PF2e）想了解它本身、最新资讯、社区动态、模组扩展的获取链接 → trpg_game（内置知识 + 该规则的实时社区源），',
  '· 模组推荐/详情 → trpg_modules / trpg_module，规则怎么判 → trpg_rules，术语 → trpg_glossary，',
  '· 新手入坑/带团 → trpg_guide，系统选型 → trpg_systems，掷骰与 COC/DND 判定 → trpg_dice，车卡 → trpg_investigator，',
  '· 拿不准属于哪类先用 trpg_search，菜单用 trpg_help。',
  '不要凭记忆编造模组价格、Chaosium 新品或社区帖；查不到就说明数据源受限。',
  '用户要「图 / 图文 / 卡片」时用 trpg_card 生成 PNG：卡片已自带中文概括与逐条中文导读，模型可用 intro（整卡概括）与 zh（逐条导读，换行分隔）参数补充自己的中文说明；成功后调用 qqbot_send_file 发到当前 QQ 会话。',
].join('')

/** Register the optional system-prompt hint without failing plugin startup. */
function registerHint(ctx) {
  try {
    const service =
      typeof ctx.get === 'function' ? ctx.get('systemPrompt') : ctx.systemPrompt
    if (!service || typeof service.section !== 'function') return
    service.section({
      name: 'dsh-plugin-trpg',
      order: 880,
      text: SYSTEM_HINT,
    })
  } catch (error) {
    ctx.logger?.warn?.(`[dsh-plugin-trpg] 注册系统提示失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Cordis entry point: register every TRPG tool on the tool registry. */
export async function apply(ctx) {
  try {
    const store = getStore()
    for (const diagnostic of store.diagnostics ?? []) {
      const message =
        typeof diagnostic === 'string'
          ? diagnostic
          : `${diagnostic?.file ?? 'data'}：${diagnostic?.message ?? diagnostic?.reason ?? ''}`
      ctx.logger?.warn?.(`[dsh-plugin-trpg] ${message}`)
    }

    const define = await loadDefineTool()
    const web = typeof ctx.get === 'function' ? ctx.get('web') : ctx.web
    for (const tool of createTools(define, { web })) {
      ctx.tools.register(tool)
    }

    registerHint(ctx)
  } catch (error) {
    ctx.logger?.warn?.(
      `[dsh-plugin-trpg] 启动失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
