/* [v247] AI 助手悬浮入口（右下角圆形按钮 + 对话面板）
   ------------------------------------------------------------------
   ① 顶部栏：渐变图标 + 「映剧AI 助手」+「免费」标签 + 清空 + 关闭
   ② 状态行：● 你正在「分镜管理」   ← 用户要求「顶部有你正在干嘛」
   ③ 空状态：标题「哪一步需要帮忙？」+ 说明 + 4 条预选（第 2 条高亮）
   ④ 对话态：流式逐字 + 工具执行状态行 + 写操作确认卡
   ⑤ 底部快捷入口：项目列表 / 资产库 / 充值积分 / 个人设置（真实路由）
   ⑥ 输入框：500 字 · Shift+Enter 换行 · 圆形发送

   [v248] 主题跟随系统（`html.dark` 由 ThemeContext 控制）
   ------------------------------------------------------------------
   v247 的全部色值是硬编码暗色 → 系统在亮色模式下，助手会糊一块黑在浅色页面上。
   改造原则：**亮色作默认值，`dark:` 里原样保留 v247 的暗色值** → 暗色观感零变化。
   品牌紫 #6366F1 / #8B5CF6 两套主题都不变（品牌色不该随主题漂移）；
   中性色收进下面的 C 常量，避免 40+ 处重复写双值。

   🔴 不影响现有功能的四个约束：
   1. 不覆盖右侧任务栏：`TaskCenterSidebar` 是 w-72(288px) 常驻在 xl 屏右侧，
      直接 right-6 会压住任务卡片按钮 → 按 taskCollapsed 偏移 19.5rem(312px)。
   2. 只挂在 UserLayout 尾部 → admin / tenant / 登录页天然没有。
   3. z-index 用 z-30（顶栏 z-40、Sheet/Dialog z-50）→ 弹窗打开时不会浮上去挡按钮。
   4. 关闭态 pointer-events-none；点外部关闭只挂 mousedown 且不 preventDefault
      → 点到页面元素时事件正常透传。

   🔴 写操作必须用户点确认才落库（后端 /assistant/confirm 才真正 update），
   模型自己说「已改好」不算数 —— 确认卡是内嵌在流里的，不是弹窗。 */

import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  Boxes,
  Check,
  CircleDollarSign,
  Clapperboard,
  FileText,
  History,
  Loader2,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '@/contexts/AppContext';
import {
  type ConfirmPayload,
  type ConversationSummary,
  type PendingCard,
  type AuditResult,
  confirmToolCall,
  deleteConversation,
  fetchAudit,
  listConversations,
  listMessages,
  rejectToolCall,
  streamAssistantChat,
} from '@/services/assistant';
import { cn } from '@/lib/utils';
/* [v255] 拖入剧本 → 直接生成项目。
   🔴 解析复用剧本页的同一套规则（parseScriptText / extractDocxText），
   绝不在这里另写一份正则 —— 否则「弹窗能解析、助手解析不了」的不一致迟早出问题。 */
import { extractDocxText, parseScriptText } from '@/components/scripts/ScriptImportDialog';
import { api } from '@/services/api';
/* [v257] 空状态里的示例问题点一下 → 由本组件接住并发送（见下方 ASSISTANT_ASK_EVENT 监听） */
import { ASSISTANT_ASK_EVENT } from '@/components/common/AskAssistant';

/* [v248] 主题中性色 token：`亮色值 dark:暗色值`
   暗色一侧都是 v247 的原始色值，改这里等于改两套主题，JSX 里不再写中性色字面量。 */
const C = {
  /** 面板外描边 / 顶栏、状态行、底栏的分隔线 */
  line: 'border-[#E6E9F2] dark:border-[#1C2230]',
  /** 次级描边：输入框、取消按钮 */
  line2: 'border-[#DDE1EC] dark:border-[#2A3342]',
  /** 一级文字：标题、改后值 */
  ink1: 'text-[#161A27] dark:text-[#E9EBF0]',
  /** 二级文字：正文、消息体 */
  ink2: 'text-[#39404F] dark:text-[#C9CEDB]',
  /** 三级文字：说明、状态行、快捷入口 */
  ink3: 'text-[#6E7686] dark:text-[#8A91A3]',
  /** 四级文字：图标、分隔点 */
  ink4: 'text-[#9AA1B2] dark:text-[#5A6175]',
  /** 五级文字：占位符、字数计数、禁用态 */
  ink5: 'text-[#B0B6C6] dark:text-[#4E5566]',
  /** 预选按钮 / 确认卡底 */
  card: 'bg-[#F7F8FD] dark:bg-[#12161F]',
  /** 图标按钮与链接的 hover 底 */
  hover: 'hover:bg-[#EEF1FA] dark:hover:bg-[#161B26]',
  /** 助手消息气泡 / pending 三点底 */
  bubble: 'bg-[#F2F4FB] dark:bg-[#151A23]',
  /** 输入框底 */
  field: 'bg-[#FAFBFE] dark:bg-[#10141B]',
};


/** 当前页面语义：「● 你正在「XXX」」+ 传给后端的 pageContext */
const PAGE_LABELS: Array<[RegExp, string]> = [
  [/^\/$/, '项目列表'],
  [/^\/project\/[^/]+\/script-edit/, '剧本管理'],
  [/^\/project\/[^/]+\/storyboard-management/, '分镜管理'],
  [/^\/project\/[^/]+\/render-studio/, '合成导出'],
  [/^\/project\/[^/]+/, '创作工作台'],
  [/^\/assets\/tasks/, '资产生成任务'],
  [/^\/assets/, '资产管理'],
  [/^\/credits/, '积分管理'],
  [/^\/settings/, '个人设置'],
  [/^\/models/, '模型配置'],
];

/* [v305] 前两条保留通用（新用户真的需要），后两条由体检结果动态替换成
   「带真实数字的本项目问题」—— 用户一眼就知道该点哪个，比写死的通用问题有用得多。
   体检没结果 / 没选项目时，回退到原来的通用文案，**不出现空按钮**。 */
const PRESETS_FALLBACK = [
  '第一次使用，怎么开始？',
  '这个项目卡在哪一步了？',
  '视频生成失败怎么办？',
  '视频模型分别多少积分？',
];

/** 由体检结果生成两条具体问题（带上数量，让用户知道点了能解决什么）
 *  [v307] 🔴 必须优先挑「在当前页面真能修」的问题。
 *  原先只按严重度排序，结果最高优先级的常是 A1（没挂参考图）——
 *  那条助手没有对应工具，用户点了只会被告知「做不到」。
 *  可修的挑不出来时，才退回严重度最高的那条（至少让用户知道有这问题）。
 *  🔴 判据用 t.fixableHere（后端按真实页面算的），不要再拿 !!t.fixWith 近似 ——
 *  那只说明「有工具」，不说明「这页有」。 */
function presetsFromAudit(audit: AuditResult | null): string[] {
  if (!audit || audit.tasks.length === 0) return PRESETS_FALLBACK;
  const bySeverity = [...audit.tasks].sort((a, b) => a.severity.localeCompare(b.severity));
  const fixable = bySeverity.filter((t) => canFixHere(t));
  const pick = (fixable.length > 0 ? fixable : bySeverity).slice(0, 2);
  const top = pick.map((t) => (t.count > 1 ? `${t.count} ${t.unit}${t.fact}，怎么处理？` : `${t.fact}，怎么处理？`));
  return [PRESETS_FALLBACK[0], PRESETS_FALLBACK[1], ...top].slice(0, 4);
}

/** [v307 自检] 一条体检任务在「当前页面」是否真能修。
 *  唯一判据是后端给的 fixableHere —— 工具是按页面注入的，前端猜不出来。
 *  fixableHere 为 undefined（旧后端）时按不可修处理：宁可少给一个按钮，
 *  也不能给一个点了会说「做不到」的按钮。 */
function canFixHere(t: { fixWith: string; fixableHere?: boolean }): boolean {
  return !!t.fixWith && t.fixableHere === true;
}

const SHORTCUTS = [
  { label: '项目列表', to: '/', icon: Clapperboard },
  { label: '资产库', to: '/assets', icon: Boxes },
  { label: '充值积分', to: '/credits', icon: CircleDollarSign },
  { label: '个人设置', to: '/settings', icon: Settings },
];

/** 工具名的中文展示（只影响提示文案，不影响任何逻辑） */
const TOOL_LABEL: Record<string, string> = {
  query_projects: '正在查项目',
  query_project_detail: '正在看项目详情',
  query_pipeline_status: '正在查流水线',
  query_points: '正在查积分',
  update_project_fields: '准备修改字段',
  /* [v249b] 剧本 / 分镜 / 资产三页工具 */
  query_script: '正在读剧本',
  update_episode_fields: '准备修改剧集',
  rewrite_episode: '准备重写剧集',
  query_storyboard: '正在读分镜',
  update_shot: '准备修改分镜',
  batch_update_shots: '准备批量修改分镜',
  regenerate_shot: '准备重绘分镜',
  generate_shot_video: '准备生成分镜视频',
  query_assets: '正在读资产',
  update_asset_fields: '准备修改资产',
  review_asset_image: '准备审核图片',
  regenerate_asset: '准备重绘资产',
  /* [v252] 新建 */
  create_project: '准备新建项目',
  create_asset: '准备新建资产',
  /* [v253] 缺口补齐：项目 / 流水线 / 导出 */
  delete_project: '准备删除项目',
  query_visual_styles: '正在查画面风格',
  set_project_style: '正在设置画面风格',
  pause_pipeline: '正在暂停流水线',
  resume_pipeline: '正在恢复流水线',
  cancel_pipeline: '准备取消流水线',
  query_render_outputs: '正在查成片',
  compose_episode: '准备合成成片',
  delete_render_output: '准备删除成片',
  /* 剧本 / 幕 */
  generate_script: '准备生成剧本',
  expand_characters: '准备补全角色描述',
  create_episode: '正在新建剧集',
  delete_episode: '准备删除剧集',
  create_scene: '正在新建幕',
  update_scene: '准备修改幕',
  delete_scene: '准备删除幕',
  /* 分镜 / 镜头 / 提示词 / 视频历史 */
  create_shot: '正在新建分镜',
  delete_shot: '准备删除分镜',
  move_shot: '正在调整分镜顺序',
  query_shot_lenses: '正在查镜头',
  create_shot_lens: '正在加镜头',
  update_shot_lens: '准备修改镜头',
  delete_shot_lens: '准备删除镜头',
  generate_shot_lenses: '正在拆镜头',
  optimize_shot_prompt: '准备优化提示词',
  expand_shot_prompt: '准备扩写提示词',
  generate_storyboard: '准备生成分镜',
  query_shot_video_history: '正在查视频历史',
  review_video_history: '正在标记视频',
  cancel_shot_video: '正在取消视频生成',
  /* 资产 / 音色 */
  set_asset_cover: '正在设置封面',
  delete_asset_image: '准备删除资产图',
  add_asset_reference: '正在挂参考图',
  query_asset_references: '正在查参考图',
  expand_asset_description: '准备扩写资产描述',
  query_voice_presets: '正在查音色',
  apply_asset_voice: '正在套用音色',
  clear_asset_voice: '正在清除音色',
  generate_assets_batch: '准备批量出图',
  reverse_look: '准备造型反推',
  /* 配音 */
  query_narration_tasks: '正在查配音任务',
  retry_narration: '准备重试配音',
  cancel_narration: '正在取消配音',
};

/** [v251] 历史里恢复确认卡时的标题（名词短语；TOOL_LABEL 是进行时文案，不能复用） */
const TOOL_TITLE: Record<string, string> = {
  update_project_fields: '修改项目字段',
  update_episode_fields: '修改剧集字段',
  rewrite_episode: '改写剧集',
  update_shot: '修改分镜',
  batch_update_shots: '批量修改分镜',
  regenerate_shot: '重绘分镜',
  generate_shot_video: '生成分镜视频',
  update_asset_fields: '修改资产',
  review_asset_image: '审核资产图片',
  regenerate_asset: '重绘资产',
  create_project: '新建项目',
  create_asset: '新建资产',
  /* [v253] 缺口补齐（只列会出确认卡的那些，名词短语） */
  delete_project: '删除项目',
  cancel_pipeline: '取消流水线',
  compose_episode: '合成成片',
  delete_render_output: '删除成片',
  generate_script: '生成剧本',
  expand_characters: '角色描绘',
  delete_episode: '删除剧集',
  update_scene: '修改幕',
  delete_scene: '删除幕',
  delete_shot: '删除分镜',
  update_shot_lens: '修改镜头',
  delete_shot_lens: '删除镜头',
  optimize_shot_prompt: '优化提示词',
  expand_shot_prompt: '扩写提示词',
  generate_storyboard: '生成分镜',
  delete_asset_image: '删除资产图',
  expand_asset_description: '扩写资产描述',
  generate_assets_batch: '批量生成资产图',
  reverse_look: '造型反推',
  retry_narration: '重试配音',
};

/** [v251] 把落库的 tool_calls JSON 还原成痕迹行（ok 未知，渲染成中性灰） */
const parseToolTraces = (raw?: string | null): ToolTrace[] | undefined => {
  if (!raw?.trim()) return undefined;
  try {
    const arr = JSON.parse(raw) as Array<{ function?: { name?: string } }>;
    const out = arr
      .map((c) => c?.function?.name)
      .filter((n): n is string => Boolean(n))
      .map((name) => ({ name, running: false }));
    return out.length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
};

interface ToolTrace {
  name: string;
  running: boolean;
  ok?: boolean;
}

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  pending?: boolean;
  tools?: ToolTrace[];
  confirm?: ConfirmPayload;
  confirmState?: 'pending' | 'done' | 'rejected' | 'error';
  confirmText?: string;
  /* [v256] 拖入剧本后的「解析结果卡」。
     🔴 不用 confirm 那套复用：confirm 的语义是「模型的写操作等你点头」，
     而这张卡是**前端自己算出来的解析结果展示**，没有模型参与，两者混用会把状态机搞乱。 */
  scriptCard?: {
    script: PendingScript;
    state: 'pending' | 'done' | 'error';
    text?: string;
  };
}

/**
 * [v255] 待导入的剧本：拖进来先在前端解析，等模型问清项目名、用户点确认建好项目后，
 * 才拿着这个 File 去调 importScript。
 *
 * 🔴 File 只存在内存里，绝不提前上传 —— 用户可能拖错文件、或者中途取消建项目，
 * 提前上传会在服务端留下一堆没人认领的临时文件。
 */
interface PendingScript {
  file: File;
  /* 解析统计（前端正则算出，和后端落库用的是同一套规则） */
  episodes: number;
  scenes: number;
  dialogues: number;
  unclassified: number;
  characters: string[];
  /* [v256] 未识别行的原文。以前只报个数量，用户问「那 10 行到底是什么」时
     前后端都给不出答案（模型只有摘要、后端要落库才解析）→ 直接留下来，卡上可展开看。 */
  unclassifiedLines: Array<{ line: number; text: string }>;
  /** 解析不出分集标记时为 false —— 这种文件导进去也是空项目，要当场拦住 */
  ok: boolean;
}

/** [v256] 从文件名推一个默认项目名：「穿越亮剑_现代狙击手_剧本 (1).docx」→「穿越亮剑_现代狙击手」 */
const guessProjectName = (fileName: string): string =>
  fileName
    .replace(/\.(docx|md|txt)$/i, '')
    .replace(/[\s_-]*\(?\d+\)?$/g, '')
    .replace(/[\s_-]*(剧本|脚本|script)$/i, '')
    .trim() || '未命名项目';

const MAX_LEN = 500;
/* [v249] 当前会话 id 的本地留存。🔴 独立 key，绝不碰 yingju_ai_theme / yingju_task_collapsed
   这些既有 key —— 助手自己的状态不跟任何现有功能共用存储。 */
const CONV_KEY = 'yingju_ai_conv';

/** 相对时间：刚刚 / N 分钟前 / 今天 HH:mm / 昨天 HH:mm / MM-DD */
const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/** 解析后端时间。🔴 后端返回的是 Java `Date.toString()`
 *  —— `"Mon Oct 26 11:16:00 CST 2026"`，直接 `new Date()` 会把 `CST` 当成**美国中部时间**（UTC-6），
 *  和本地 UTC+8 差 14 小时 → 算出来是负数（实测时间显示空白就是这么来的）。
 *  所以这里把时区名剥掉、按本地时间重建。同时兼容 ISO，等后端改成 ISO 后这段也不会坏。 */
const parseTime = (raw: string | null): Date | null => {
  if (!raw) return null;
  const direct = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (!Number.isNaN(direct.getTime()) && !/^[A-Za-z]{3}\s/.test(raw)) return direct;
  const m = raw.match(/^[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+\S+\s+(\d{4})$/);
  if (m && MONTHS[m[1]] !== undefined) {
    const d = new Date(
      Number(m[6]),
      MONTHS[m[1]],
      Number(m[2]),
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return Number.isNaN(direct.getTime()) ? null : direct;
};

const relTime = (raw: string | null): string => {
  const d = parseTime(raw);
  if (!d) return '';
  const diff = Date.now() - d.getTime();
  if (diff < 0) return ''; // 时钟漂移，宁可不显示
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (dayDiff === 0) return `今天 ${hhmm}`;
  if (dayDiff === 1) return `昨天 ${hhmm}`;
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const uid = () => Math.random().toString(36).slice(2, 10);

/** [v251] 后端 pendingCards → 界面上的待确认卡（字段与流式 confirm 载荷对齐） */
const toRestoredCardMsg = (c: PendingCard): Msg => ({
  id: `pc-${c.toolCallId}`,
  role: 'assistant',
  content: '',
  confirm: {
    toolCallId: c.toolCallId,
    /* projectId 历史卡用不到（确认只认 toolCallId），留空避免类型分叉 */
    projectId: '',
    projectName: c.projectName ?? '',
    changes: c.changes ?? [],
    kind: c.kind,
    title: c.toolName ? (TOOL_TITLE[c.toolName] ?? c.toolName) : undefined,
    target: c.target,
    ignoredFields: c.ignoredFields,
    credits: c.credits,
    balance: c.balance,
    balanceAfter: c.balanceAfter,
  },
  confirmState: 'pending',
});

/**
 * [v249b] 确认卡：字段类（原有）与积分类（三页工具新增）共用一张卡。
 * 🔴 积分类必须把「花多少 / 花完还剩多少」写在卡上 —— 只说「需要花钱」，
 *    用户没法判断值不值，等于逼他先点了才知道。
 * 字段类沿用原来的 diff 列表，一个像素没动。
 */
const ConfirmCard: React.FC<{
  confirm: ConfirmPayload;
  state: 'pending' | 'done' | 'rejected' | 'error';
  text?: string;
  busy: boolean;
  onConfirm: () => void;
  onReject: () => void;
}> = ({ confirm, state, text, busy, onConfirm, onReject }) => {
  const isCredits = confirm.kind === 'credits';
  const isCreateProject = confirm.toolName === 'create_project';
  const noBalance = typeof confirm.balance === 'number' && confirm.credits
    ? confirm.balance < confirm.credits
    : false;
  return (
    <div className="mt-1 rounded-xl border border-[#6366F1]/30 bg-[#F7F8FD] p-3 dark:border-[#6366F1]/35 dark:bg-[#12161F]">
      <div className="flex items-center gap-1.5 text-[11.5px] text-[#5457E0] dark:text-[#A5A8FF]">
        <AlertTriangle className="h-3.5 w-3.5" />
        {isCredits ? '将消耗积分 · 需你确认' : '需要你确认'}
        {/* 老工具没有 title，退回显示项目名，保持原外观 */}
        <span className={cn('truncate', C.ink3)}>
          · {confirm.title ?? confirm.projectName}
        </span>
      </div>

      {confirm.title && confirm.target && (
        <div className={cn('mt-1 truncate text-[11px]', C.ink4)}>{confirm.target}</div>
      )}

      {(confirm.changes ?? []).length > 0 && (
        <div className="mt-2 space-y-1.5">
          {(confirm.changes ?? []).map((c) => (
            <div key={c.field} className={cn('text-[12px] leading-relaxed', C.ink2)}>
              <span className={C.ink3}>{c.label}</span>
              <span className={cn('mx-1.5', C.ink4)}>·</span>
              <span className={cn('line-through', C.ink3)}>{String(c.before ?? '空')}</span>
              <span className="mx-1 text-[#6366F1]">→</span>
              <span className={C.ink1}>{String(c.after ?? '空')}</span>
            </div>
          ))}
        </div>
      )}

      {(confirm.ignoredFields?.length ?? 0) > 0 && (
        <div className="mt-1.5 text-[10.5px] text-[#9AA1B2] dark:text-[#7A8296]">
          已忽略不可改字段：{confirm.ignoredFields?.join('、')}
        </div>
      )}

      {isCredits && (
        <div className={cn('mt-2.5 flex items-center justify-between rounded-lg px-2.5 py-1.5', C.field)}>
          <span className={cn('text-[11px]', C.ink3)}>消耗</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[13px] font-semibold tabular-nums text-[#5457E0] dark:text-[#A5A8FF]">
              -{confirm.credits}
            </span>
            <span className={cn('text-[10.5px] tabular-nums', C.ink4)}>
              {typeof confirm.balance === 'number'
                ? `余额 ${confirm.balance} → ${confirm.balanceAfter ?? Math.max(0, confirm.balance - (confirm.credits ?? 0))}`
                : '积分'}
            </span>
          </div>
        </div>
      )}

      {noBalance && (
        <div className="mt-1 text-[10.5px] text-[#C4564F] dark:text-[#E07A76]">
          余额不足，确认后会失败，建议先去充值
        </div>
      )}

      {state === 'pending' ? (
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={onReject}
            className={cn(
              'flex-1 rounded-lg border py-1.5 text-[12px] transition-colors',
              C.line2,
              C.hover,
              'text-[#5B6478] dark:text-[#A8AFC0]',
            )}
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#6366F1] py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#5457E0] disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            {isCredits ? '确认消耗' : isCreateProject ? '确认创建' : '确认修改'}
          </button>
        </div>
      ) : (
        <div
          className={cn(
            'mt-2.5 flex items-center gap-1.5 text-[11.5px]',
            state === 'done' && 'text-[#3F7D57] dark:text-[#5BB98C]',
            state === 'rejected' && C.ink3,
            state === 'error' && 'text-[#C4564F] dark:text-[#E07A76]',
          )}
        >
          {state === 'done' && <Check className="h-3 w-3" />}
          {state === 'error' && <AlertTriangle className="h-3 w-3" />}
          {text}
        </div>
      )}
    </div>
  );
};

/**
 * [v256] 剧本解析结果卡 —— 拖入后立刻摆在对话流里，先让用户看清「解析成什么样」，再决定建不建。
 *
 * 用户原话：「怎么刚拖进去就发送第一段话了，不是应该剧本解析中，然后给个界面看解析结果吗」。
 * 还有一句更关键：「10 行未识别的是什么内容」—— 模型只拿到摘要，答不了；这里直接把原文列出来。
 *
 * 🔴 整张卡不经过模型：统计、人物、未识别行全是前端正则算出来的确定结果。
 */
const ScriptParseCard: React.FC<{
  script: PendingScript;
  state: 'pending' | 'done' | 'error';
  text?: string;
  busy: boolean;
  onCreate: (name: string, autoAssets: boolean) => void;
  onDismiss: () => void;
}> = ({ script, state, text, busy, onCreate, onDismiss }) => {
  const [name, setName] = useState(() => guessProjectName(script.file.name));
  const [autoAssets, setAutoAssets] = useState(false);
  const [showUnc, setShowUnc] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  /* 🔴 展开未识别原文后卡片会变高，底部的「创建项目」很容易被挤出可视区
     （实测截图中按钮被底部快捷入口压掉一半）→ 展开时把这半张卡滚进视野。 */
  useEffect(() => {
    if (!showUnc) return;
    const t = setTimeout(() => boxRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }), 60);
    return () => clearTimeout(t);
  }, [showUnc]);

  const stats: Array<{ label: string; value: number; warn: boolean }> = [
    { label: '集', value: script.episodes, warn: false },
    { label: '幕', value: script.scenes, warn: false },
    { label: '对白', value: script.dialogues, warn: false },
    { label: '未识别', value: script.unclassified, warn: script.unclassified > 0 },
  ];

  return (
    <div
      ref={boxRef}
      className="mt-1 rounded-xl border border-[#6366F1]/30 bg-[#F7F8FD] p-3 dark:border-[#6366F1]/35 dark:bg-[#12161F]"
    >
      <div className="flex items-center gap-1.5 text-[11.5px] text-[#5457E0] dark:text-[#A5A8FF]">
        <FileText className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 truncate">{script.file.name}</span>
      </div>
      <div className={cn('mt-0.5 text-[10.5px]', C.ink4)}>
        {/* 小文件按 KB 取整会显示「0 KB」，看着像没读到内容 */}
        {script.file.size < 1024
          ? `${script.file.size} B`
          : `${(script.file.size / 1024).toFixed(0)} KB`}{' '}
        · 已解析
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1.5">
        {stats.map((s) => (
          <div
            key={s.label}
            className={cn(
              'rounded-lg py-1.5 text-center',
              s.warn ? 'bg-[#FBF1DF] dark:bg-[#241C0E]' : 'bg-[#6366F1]/[0.07]',
            )}
          >
            <p
              className={cn(
                'text-[13px] font-semibold tabular-nums',
                s.warn ? 'text-[#9A6B22] dark:text-[#D9A94B]' : 'text-[#5457E0] dark:text-[#A5A8FF]',
              )}
            >
              {s.value}
            </p>
            <p className={cn('text-[10px]', C.ink4)}>{s.label}</p>
          </div>
        ))}
      </div>

      {script.characters.length > 0 && (
        <div className={cn('mt-2 text-[11px] leading-relaxed', C.ink3)}>
          人物：<span className={C.ink2}>{script.characters.join('、')}</span>
        </div>
      )}

      {script.unclassified > 0 && (
        <div className="mt-1.5">
          <button
            type="button"
            onClick={() => setShowUnc((v) => !v)}
            className="text-[11px] text-[#6366F1] hover:underline"
          >
            {showUnc ? '收起' : `查看那 ${script.unclassified} 行未识别的原文`}
          </button>
          {showUnc && (
            <div className={cn('mt-1.5 max-h-32 overflow-y-auto rounded-lg px-2 py-1.5', C.field)}>
              {script.unclassifiedLines.length === 0 ? (
                <p className={cn('text-[10.5px]', C.ink4)}>（原文没保留下来）</p>
              ) : (
                script.unclassifiedLines.map((l) => (
                  <div key={l.line} className="flex gap-1.5 py-0.5 text-[10.5px] leading-snug">
                    <span className={cn('w-7 shrink-0 text-right font-mono tabular-nums', C.ink5)}>
                      {l.line}
                    </span>
                    <span className={cn('min-w-0 flex-1 break-words', C.ink3)}>{l.text}</span>
                  </div>
                ))
              )}
              {script.unclassified > script.unclassifiedLines.length && (
                <p className={cn('pt-1 text-[10px]', C.ink4)}>
                  仅显示前 {script.unclassifiedLines.length} 行
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {state === 'pending' ? (
        <>
          <div className={cn('mt-2.5 rounded-lg px-2.5 py-1.5', C.field)}>
            <label className={cn('text-[10.5px]', C.ink4)} htmlFor="v256-project-name">
              项目名称
            </label>
            <input
              id="v256-project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              placeholder="给这个项目起个名字"
              className={cn(
                'mt-0.5 w-full bg-transparent text-[12.5px] outline-none',
                'placeholder:text-[#B0B6C6] dark:placeholder:text-[#4E5566]',
                C.ink1,
              )}
            />
          </div>

          <label className="mt-2 flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              checked={autoAssets}
              onChange={(e) => setAutoAssets(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#6366F1]"
            />
            <span className={cn('text-[11.5px] leading-snug', C.ink2)}>
              同时生成资产图
              <span className={cn('block text-[10.5px]', C.ink4)}>会消耗积分；不勾就只导入剧本</span>
            </span>
          </label>

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onDismiss}
              disabled={busy}
              className={cn(
                'flex-1 rounded-lg border py-1.5 text-[12px] transition-colors',
                C.line2,
                C.hover,
                'text-[#5B6478] dark:text-[#A8AFC0]',
              )}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || !name.trim()}
              onClick={() => onCreate(name.trim(), autoAssets)}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#6366F1] py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#5457E0] disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              创建项目
            </button>
          </div>
        </>
      ) : (
        <div
          className={cn(
            'mt-2.5 flex items-start gap-1.5 text-[11.5px] leading-relaxed',
            state === 'done' && 'text-[#3F7D57] dark:text-[#5BB98C]',
            state === 'error' && 'text-[#C4564F] dark:text-[#E07A76]',
          )}
        >
          {state === 'done' && <Check className="mt-0.5 h-3 w-3 shrink-0" />}
          {state === 'error' && <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />}
          <span className="min-w-0">{text}</span>
        </div>
      )}
    </div>
  );
};

export const AssistantDock: React.FC<{
  taskCollapsed?: boolean;
  /** 当前所在项目（作为工具默认上下文，减少模型猜 ID） */
  projectId?: string | null;
  /** [v254] 当前项目名（只用于状态行显示「你正在「项目名」·「页面」」） */
  projectName?: string | null;
}> = ({ taskCollapsed, projectId, projectName }) => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  /* [v256] 拖入剧本：解析在前端完成，结果做成一张卡片塞进对话流。
     🔴 不再需要「待导入剧本」这类全局 state —— 卡片自己持有 File 和统计，
     这样即使连拖两个文件，两张卡也互不覆盖。 */
  const [scriptDrag, setScriptDrag] = useState(false);
  const [scriptParsing, setScriptParsing] = useState(false);
  /** 正在创建的是哪张卡（存 msgId），用于只在那一张卡上转圈 */
  const [scriptCreating, setScriptCreating] = useState<string | null>(null);
  /* 拖入失败的内联提示。🔴 不用 toast —— 用户明确否决过弹窗式反馈 */
  const [scriptHint, setScriptHint] = useState('');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  /* [v249] 会话 id 从 localStorage 恢复：刷新页面后接着上一次会话聊，而不是从零开始。 */
  const [convId, setConvId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CONV_KEY);
    } catch {
      return null;
    }
  });
  const [confirmBusy, setConfirmBusy] = useState<string | null>(null);
  /* [v249] 历史视图 */
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [convs, setConvs] = useState<ConversationSummary[]>([]);
  const [convLoading, setConvLoading] = useState(false);
  const [convFailed, setConvFailed] = useState(false);
  /* [v305] 体检：面板一打开就自动跑一次（不经过模型，零积分）。
     用户不用先开口问，进来就知道这个项目有哪几件事要做。 */
  const [audit, setAudit] = useState<AuditResult | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const auditAbortRef = useRef<AbortController | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { refreshProjects } = useApp();
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** 保证「自动恢复上次会话」只跑一次，避免用户在面板里切来切去时被覆盖 */
  const hydratedRef = useRef(false);

  const pageLabel = useMemo(
    () => PAGE_LABELS.find(([re]) => re.test(location.pathname))?.[1] ?? null,
    [location.pathname],
  );

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  /* [v305] 体检：面板打开 或 切项目时重跑。纯后端规则、零积分，所以不必吝啬调用。
     🔴 必须能取消：用户快速切项目时会连发多次，旧请求回来晚于新请求就会把
        上一个项目的问题显示在新项目上 —— 那种错最伤信任。 */
  useEffect(() => {
    if (!open || !projectId) {
      setAudit(null);
      return;
    }
    auditAbortRef.current?.abort();
    const ac = new AbortController();
    auditAbortRef.current = ac;
    /* [v307 自检] 必须把当前页面传过去：后端据此判断每条任务「在这页点了能不能真修」。
       漏传的后果是清单把不可修的项也渲染成可点按钮 → 用户点了只听到「我做不到」。 */
    void fetchAudit(projectId, pageLabel ?? undefined, ac.signal).then((r) => {
      /* 被取消的请求不要写 state，否则会覆盖新项目的结果 */
      if (ac.signal.aborted) return;
      setAudit(r);
    });
    return () => ac.abort();
  }, [open, projectId, pageLabel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  /* 面板关闭时中止在跑的流（否则会继续烧 token，用户还看不到）
     [v249] 顺带把视图复位成对话 —— 否则关掉再打开会停在历史列表，用户会以为对话丢了 */
  useEffect(() => {
    if (open) return;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setView('chat');
  }, [open]);

  /* [v249] 会话 id 落 localStorage：刷新后接着上次会话，而不是凭空开新的。
     清空（新对话）时移除 key，下次发消息自然建新会话。 */
  useEffect(() => {
    try {
      if (convId) localStorage.setItem(CONV_KEY, convId);
      else localStorage.removeItem(CONV_KEY);
    } catch {
      /* 隐私模式等场景写不了，不影响对话 */
    }
  }, [convId]);

  /* [v249] 打开面板时恢复上次会话的消息（只跑一次，且只读）。
     🔴 失败静默：历史拉不到就当新会话，绝不给用户弹错误、也绝不阻塞输入框。 */
  useEffect(() => {
    if (!open || hydratedRef.current) return;
    hydratedRef.current = true;
    if (!convId) return;
    void (async () => {
      const r = await listMessages(convId);
      if (!r.ok) return; // 静默降级
      if (r.items.length === 0) {
        // 会话已被删除或没有可展示内容 → 丢掉这个 id，回到空状态
        setConvId(null);
        return;
      }
      setMessages((prev) =>
        prev.length > 0
          ? prev
          : r.items.map((m) => ({
              id: m.id,
              role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
              content: m.content,
            })),
      );
    })();
  }, [open, convId]);

  const patchMsg = useCallback((id: string, fn: (m: Msg) => Msg) => {
    setMessages((list) => list.map((m) => (m.id === id ? fn(m) : m)));
  }, []);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busy) return;
      const aid = uid();
      setMessages((list) => [
        ...list,
        { id: uid(), role: 'user', content: text },
        { id: aid, role: 'assistant', content: '', pending: true, tools: [] },
      ]);
      setInput('');
      setBusy(true);
      const ac = new AbortController();
      abortRef.current = ac;

      try {
        await streamAssistantChat(
          { message: text, conversationId: convId, projectId, pageContext: pageLabel, signal: ac.signal },
          (e) => {
            if (e.name === 'meta') {
              const cid = e.data.conversationId;
              if (typeof cid === 'string') setConvId(cid);
              return;
            }
            if (e.name === 'delta') {
              const t = typeof e.data.text === 'string' ? e.data.text : '';
              if (!t) return;
              patchMsg(aid, (m) => ({ ...m, pending: false, content: m.content + t }));
              return;
            }
            if (e.name === 'tool_start') {
              const name = typeof e.data.name === 'string' ? e.data.name : 'tool';
              patchMsg(aid, (m) => ({ ...m, tools: [...(m.tools ?? []), { name, running: true }] }));
              return;
            }
            if (e.name === 'tool_result') {
              patchMsg(aid, (m) => {
                const list = [...(m.tools ?? [])];
                for (let i = list.length - 1; i >= 0; i--) {
                  if (list[i].running) {
                    list[i] = { ...list[i], running: false, ok: Boolean(e.data.ok) };
                    break;
                  }
                }
                return { ...m, tools: list };
              });
              return;
            }
            if (e.name === 'confirm_required') {
              const payload = e.data as unknown as ConfirmPayload;
              patchMsg(aid, (m) => ({ ...m, pending: false, confirm: payload, confirmState: 'pending' }));
              return;
            }
            if (e.name === 'error') {
              const msg = typeof e.data.message === 'string' ? e.data.message : '助手出错了';
              patchMsg(aid, (m) => ({ ...m, pending: false, content: `${m.content}${m.content ? '\n' : ''}${msg}` }));
              return;
            }
            if (e.name === 'done') {
              patchMsg(aid, (m) => ({ ...m, pending: false }));
            }
          },
        );
      } catch (err) {
        if (ac.signal.aborted) return; // 用户主动关闭面板，不显示错误
        const msg = err instanceof Error ? err.message : '连接失败';
        patchMsg(aid, (m) => ({ ...m, pending: false, content: `${m.content}${m.content ? '\n' : ''}${msg}` }));
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, convId, projectId, pageLabel, patchMsg],
  );

  /* [v257] 空状态里的示例问题（AskAssistantChip）点一下 → 展开面板并直接发送。
     🔴 用 ref 取最新的 send：send 的依赖里有 busy/convId/conversationId 等，
        直接把它放进监听 effect 的依赖会让事件被反复解绑重绑、且可能用过期闭包发出旧会话。
     🔴 只监听一次（空依赖），send 变了只更新 ref。 */
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);
  useEffect(() => {
    const onAsk = (e: Event) => {
      const text = (e as CustomEvent<{ text?: unknown }>).detail?.text;
      if (typeof text !== 'string' || !text.trim()) return;
      setOpen(true);
      void sendRef.current(text);
    };
    window.addEventListener(ASSISTANT_ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASSISTANT_ASK_EVENT, onAsk);
  }, []);

  /**
   * [v255] 把拖入/粘贴进来的剧本先本地解析，再把摘要作为一条消息发给模型。
   *
   * 🔴 这里**不建项目、不上传**：
   *   ① 建项目要用户先说出名字（他选的「先问一句再建」）；
   *   ② 提前上传的话，用户中途反悔会在服务端留下没人认领的数据。
   * 真正落库发生在「新建项目」确认卡点了确认之后（见 doConfirm）。
   */
  const handleScriptFile = useCallback(
    async (f: File) => {
      setScriptHint('');
      const name = f.name.toLowerCase();
      if (!/\.(docx|md|txt)$/.test(name)) {
        setScriptHint('只支持 .docx / .md / .txt 剧本文件');
        return;
      }
      if (f.size > 5 * 1024 * 1024) {
        setScriptHint('文件超过 5MB，请拆分后再拖');
        return;
      }
      setScriptParsing(true);
      try {
        const raw = name.endsWith('.docx') ? await extractDocxText(f) : await f.text();
        if (!raw.trim()) {
          setScriptHint('没能从这个文件里读出文字');
          return;
        }
        const lines = parseScriptText(raw);
        const episodes = lines.filter((l) => l.type === 'episode').length;
        const scenes = lines.filter((l) => l.type === 'scene').length;
        const dialogues = lines.filter((l) => l.type === 'dialogue').length;
        const unclassified = lines.filter((l) => l.type === 'unclassified').length;
        const characters = Array.from(
          new Set(
            lines
              .filter((l) => l.type === 'note' && l.speaker === '人物')
              .flatMap((l) => l.text.split(/[、,，\s]+/))
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ).slice(0, 10);
        /* 解析不出分集标记 → 后端也会 400 拒绝，不如当场拦住，别让用户白等一轮 */
        if (episodes === 0) {
          setScriptHint(`「${f.name}」里没找到「第N集」或「EP N」标记，不是能识别的剧本格式`);
          return;
        }
        const unclassifiedLines = lines
          .filter((l) => l.type === 'unclassified')
          .map((l) => ({ line: l.line, text: l.text }))
          .slice(0, 40);
        /* [v256] 🔴 不再自动把摘要发给模型。
           用户原话：「怎么刚拖进去就发送第一段话了，不是应该剧本解析中，然后给个界面看解析结果吗」。
           解析结果是确定性数据，该由界面展示；模型既不掌握原文、也只能猜，
           把「10 行未识别」这种问题甩给它答不了。 */
        setMessages((list) => [
          ...list,
          {
            id: uid(),
            role: 'assistant',
            content: '',
            scriptCard: {
              script: {
                file: f,
                episodes,
                scenes,
                dialogues,
                unclassified,
                characters,
                unclassifiedLines,
                ok: true,
              },
              state: 'pending',
            },
          },
        ]);
      } catch {
        setScriptHint('文件解析失败，可能已损坏');
      } finally {
        setScriptParsing(false);
      }
    },
    [],
  );

  /** 从拖拽/粘贴事件里取第一个文件（面板级通用） */
  const takeDroppedFile = useCallback(
    (e: React.DragEvent | React.ClipboardEvent) => {
      const list =
        'dataTransfer' in e ? e.dataTransfer?.files : (e as React.ClipboardEvent).clipboardData?.files;
      const f = list?.[0];
      if (f) void handleScriptFile(f);
    },
    [handleScriptFile],
  );

  const doConfirm = useCallback(
    async (msgId: string, toolCallId: string) => {
      setConfirmBusy(msgId);
      try {
        const r = (await confirmToolCall(toolCallId)) as {
          ok?: boolean;
          projectName?: string;
          projectId?: string;
          credits?: number;
          balance?: number;
          warning?: string;
          diff?: {
            changes?: Array<{ label: string; before: unknown; after: unknown }>;
            credits?: number;
          };
        };
        const changes = r.diff?.changes ?? [];
        /* [v249b] 积分类工具没有字段 diff，得从结果里读「花了多少 / 还剩多少」，
           否则界面只会显示一句「已修改」，用户看不到钱花到哪去了。 */
        const spent = typeof r.credits === 'number' ? r.credits : r.diff?.credits;
        let text: string;
        if (changes.length > 0) {
          text = changes
            .map((c) => `${c.label}：${String(c.before ?? '空')} → ${String(c.after ?? '空')}`)
            .join('；');
        } else if (typeof spent === 'number' && spent > 0) {
          text = `已执行，消耗 ${spent} 积分${
            typeof r.balance === 'number' ? `，余额 ${r.balance}` : ''
          }`;
        } else {
          text = r.ok === false ? '执行失败' : '已执行';
        }
        if (r.warning) text += `（${r.warning}）`;
        patchMsg(msgId, (m) => ({
          ...m,
          confirmState: r.ok === false ? 'error' : 'done',
          confirmText: text,
        }));
        /* 改了字段要让项目列表/详情立刻反映（否则用户以为没生效） */
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '执行失败';
        patchMsg(msgId, (m) => ({ ...m, confirmState: 'error', confirmText: msg }));
      } finally {
        setConfirmBusy(null);
      }
    },
    [patchMsg, refreshProjects],
  );

  const doReject = useCallback(
    async (msgId: string, toolCallId: string) => {
      await rejectToolCall(toolCallId);
      patchMsg(msgId, (m) => ({ ...m, confirmState: 'rejected', confirmText: '已取消，未做任何改动' }));
    },
    [patchMsg],
  );

  /**
   * [v256] 解析卡上点「创建项目」：建项目 → 导入剧本 → 跳到新项目。
   *
   * 全程**不走模型** —— 建项目 + 导入是确定性操作，参数都是用户在卡上直接给的，
   * 让模型转一道只会多一次出错机会。
   *
   * 🔴 项目建好后导入失败**绝不回滚项目**（用户看得见的实体不该凭空消失），
   * 只在卡上如实写「项目已建好，但导入失败」，让他去剧本页重导。
   */
  const createFromScript = useCallback(
    async (msgId: string, script: PendingScript, name: string, wantAssets: boolean) => {
      setScriptCreating(msgId);
      const patch = (state: 'done' | 'error', text: string) =>
        patchMsg(msgId, (m) =>
          m.scriptCard ? { ...m, scriptCard: { ...m.scriptCard, state, text } } : m,
        );
      try {
        const cr = await api.createProject(name, '短剧', script.episodes, '9:16', '720P', false);
        const pid = cr.project?.id;
        if (!pid) throw new Error('项目创建失败，没拿到项目 ID');
        try {
          /* [v275] 先走老的 /script/import（纯正则，快且确定）；
             抛错说明这份剧本不是模板格式、正则以一行都没认出集来 —— 这时才用「预览 + 确认」通道，
             让后端拿大模型理解剧本。两条路落库是同一条后端链路，区别只在「谁来解析」。
             为什么不在助手侧恒走 AI：模板剧本恒走正则 = 零 token、零延迟，助手拖一份 20 集的剧本
             不该为了让模型读一遍白等一分钟。 */
          let ir;
          try {
            ir = await api.importScript(pid, script.file, wantAssets);
          } catch (eRegex) {
            let pv;
            try {
              pv = await api.importScriptPreview(pid, script.file);
            } catch {
              /* 连大模型也认不出来 → 报原始错误（「未解析到任何分集标记…」比 AI 的兜底文案更有指引性） */
              throw eRegex;
            }
            ir = await api.importScriptCommit({
              projectId: pid,
              sourceName: script.file.name,
              engine: pv.engine,
              body: pv.body,
              autoAssets: wantAssets,
            });
          }
          const seg =
            `项目「${name}」已建好，剧本导入 ${ir.totalEpisodes} 集 / ${ir.totalScenes} 幕` +
            (wantAssets
              ? ir.autoAssetStarted
                ? '，已开始生成资产图'
                : '，资产图未启动'
              : '，未生成资产图') +
            (ir.autoAssetWarning ? `（${ir.autoAssetWarning}）` : '') +
            (ir.errors?.length ? `（${ir.errors.length} 行归入未分类）` : '');
          patch('done', seg);
          try {
            localStorage.setItem('yingju_selected_project', pid);
          } catch {
            /* 隐私模式下写不了，跳转仍生效 */
          }
          void refreshProjects();
          navigate(`/project/${pid}/script-edit`);
        } catch (e2) {
          const m2 = e2 instanceof Error ? e2.message : '未知错误';
          patch('error', `项目「${name}」已建好，但剧本导入失败：${m2}。可以去剧本页重新导入。`);
          void refreshProjects();
        }
      } catch (e) {
        patch('error', e instanceof Error ? e.message : '创建失败，请重试');
      } finally {
        setScriptCreating(null);
      }
    },
    [patchMsg, refreshProjects, navigate],
  );

  /* [v249] 新对话：**不删**旧会话（它留在历史里可翻回去），只是开一段新的。
     原来的「清空对话」语义是丢弃，改成新建后历史才有意义。 */
  const newChat = () => {
    abortRef.current?.abort();
    setMessages([]);
    setConvId(null);
    setBusy(false);
    setView('chat');
  };

  const refreshHistory = useCallback(async () => {
    setConvLoading(true);
    setConvFailed(false);
    const r = await listConversations(20);
    setConvs(r.items);
    setConvFailed(!r.ok);
    setConvLoading(false);
  }, []);

  /** 打开历史列表：切走前先停掉在跑的流，避免后台继续烧 token */
  const openHistory = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setView('history');
    void refreshHistory();
  };

  /** 切到某个历史会话：🔴 立即真的切换（先中止在跑的流，再整体替换消息） */
  const loadConv = async (id: string) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    const r = await listMessages(id);
    const restored: Msg[] = r.ok
      ? r.items.map(
          (m): Msg => ({
            id: m.id,
            role: m.role === 'user' ? 'user' : 'assistant',
            content: m.content,
            /* [v251] 工具痕迹也跟着回来：以前历史里只有对话，看不到做过什么 */
            tools: parseToolTraces(m.toolCalls),
          }),
        )
      : [];
    /* [v251] 待确认的卡片一并恢复：关面板/刷新后本来那张卡就永久丢了，只能重新问一遍。
       注意 content 留空 —— 发卡时那句「需要你确认后才会写入」已经单独存成一条消息了，
       这里再带文字会重复两遍。 */
    if (r.ok) {
      for (const c of r.pendingCards) {
        restored.push(toRestoredCardMsg(c));
      }
    }
    setMessages(restored);
    setConvId(r.ok && r.items.length > 0 ? id : null);
    setInput('');
    setView('chat');
  };

  /** 删除单条历史（不影响正在进行的对话，除非删的就是当前这条） */
  const removeConv = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await deleteConversation(id);
    setConvs((list) => list.filter((c) => c.id !== id));
    if (convId === id) {
      setMessages([]);
      setConvId(null);
    }
  };

  const goto = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  const empty = messages.length === 0;
  /* [v305] 空状态预选：有体检结果就换成这个项目的真实问题（带数量） */
  const presets = useMemo(() => presetsFromAudit(audit), [audit]);

  return (
    <>
      <div
        ref={panelRef}
        className={cn(
          'fixed bottom-6 z-30 flex w-[calc(100vw-2rem)] max-w-[400px] origin-bottom-right flex-col',
          /* [v248] 亮色白底浅描边、暗色沿用 v247 的深色；阴影亮色下要浅（否则像脏污） */
          'overflow-hidden rounded-2xl border bg-white shadow-2xl shadow-slate-900/10 dark:bg-[#0B0E14] dark:shadow-black/50',
          C.line,
          'h-[min(660px,calc(100vh-7rem))] transition-[opacity,transform] duration-200 ease-out',
          open ? 'pointer-events-auto scale-100 opacity-100' : 'pointer-events-none scale-95 opacity-0',
          taskCollapsed ? 'right-6' : 'right-6 xl:right-[19.5rem]',
          /* [v255] 拖文件进来时整块面板高亮，明确告诉用户「松手就是这里」 */
          scriptDrag && open && 'ring-2 ring-[#6366F1]/60',
        )}
        role="dialog"
        aria-label="AI 助手"
        aria-hidden={!open}
        /* [v255] 面板级拖入：拖 .docx/.md/.txt 进来 → 本地解析 → 问项目名 → 建项目 → 导入。
           只在拖的是「文件」时拦截，拖一段文字进来仍走浏览器默认行为，不影响输入框。 */
        onDragOver={(e) => {
          if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!scriptDrag) setScriptDrag(true);
        }}
        onDragLeave={(e) => {
          /* 拖过子元素也会冒泡出 dragleave —— 只有真正离开面板边界才取消高亮 */
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setScriptDrag(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setScriptDrag(false);
          takeDroppedFile(e);
        }}
      >
        {scriptDrag && open && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-[#6366F1]/[0.06]">
            <div className="rounded-xl border-2 border-dashed border-[#6366F1]/60 bg-white px-5 py-4 text-center dark:bg-[#0B0E14]">
              <FileText className="mx-auto h-6 w-6 text-[#6366F1]" />
              <p className={cn('mt-1.5 text-[12px]', C.ink2)}>松手导入剧本</p>
              <p className={cn('text-[10.5px]', C.ink4)}>.docx / .md / .txt，≤5MB</p>
            </div>
          </div>
        )}
        {/* ① 顶部栏 */}
        <div className={cn('flex shrink-0 items-center gap-2.5 border-b px-4 py-3', C.line)}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#6366F1] to-[#8B5CF6] shadow-sm shadow-[#6366F1]/30">
            <Sparkles className="h-4 w-4 text-white" />
          </div>
          <span className={cn('text-[15px] font-medium', C.ink1)}>映剧AI 助手</span>
          {/* [v248] 亮色下 #A5A8FF 在浅底上看不清 → 亮色用更深的紫 */}
          <span className="rounded bg-[#6366F1]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#5457E0] dark:bg-[#6366F1]/15 dark:text-[#A5A8FF]">
            免费
          </span>
          <div className="flex-1" />
          {/* [v249] 历史：面板内切视图，不弹窗 */}
          <button
            type="button"
            onClick={() => (view === 'history' ? setView('chat') : openHistory())}
            className={cn(
              'rounded-md p-1.5 transition-colors',
              view === 'history' ? 'bg-[#6366F1]/12 text-[#6366F1] dark:bg-[#6366F1]/20' : C.ink4,
              C.hover,
              'hover:text-[#39404F] dark:hover:text-[#C9CEDB]',
            )}
            aria-label={view === 'history' ? '返回对话' : '对话历史'}
            title={view === 'history' ? '返回对话' : '对话历史'}
          >
            <History className="h-4 w-4" />
          </button>
          {messages.length > 0 && view === 'chat' && (
            <button
              type="button"
              onClick={newChat}
              className={cn(
                'rounded-md p-1.5 transition-colors',
                C.ink4,
                C.hover,
                'hover:text-[#39404F] dark:hover:text-[#C9CEDB]',
              )}
              aria-label="新对话"
              title="新对话"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className={cn(
              'rounded-md p-1.5 transition-colors',
              C.ink4,
              C.hover,
              'hover:text-[#39404F] dark:hover:text-[#C9CEDB]',
            )}
            aria-label="关闭助手"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* ② 状态行 —— [v254] 项目名在前、页面在后：用户能一眼确认「当前在哪个项目的哪一页」 */}
        <div className={cn('flex shrink-0 items-center gap-2 border-b px-4 py-2.5', C.line)}>
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#6366F1]" />
          <span className={cn('min-w-0 truncate text-[12px]', C.ink3)}>
            你正在
            {projectName ? (
              <>
                <span className={C.ink2}>「{projectName}」</span>
                <span className="px-0.5">·</span>
              </>
            ) : null}
            <span className={C.ink2}>「{pageLabel ?? '映剧AI'}」</span>
          </span>
        </div>

        {/* ②b [v305] 体检摘要 + 行内清单。
            只在「真的有问题」时出现：没问题 / 没选项目 / 请求失败 → 整块不渲染，
            不留一行「暂无问题」占地方（用户反感多余文案）。
            不用弹窗、不用 toast，就是面板里的一行，点开就地展开。 */}
        {audit && audit.totalTasks > 0 && view === 'chat' && (
          <div className={cn('shrink-0 border-b', C.line)}>
            <button
              type="button"
              data-testid="audit-summary"
              onClick={() => setAuditOpen((v) => !v)}
              className="flex w-full items-center gap-2 px-4 py-2 text-left transition-colors hover:bg-[#F7F8FD] dark:hover:bg-[#161B26]"
            >
              <AlertTriangle
                className={cn(
                  'h-3.5 w-3.5 shrink-0',
                  audit.p0 > 0 ? 'text-[#DC2626] dark:text-[#F87171]' : 'text-[#D97706] dark:text-[#FBBF24]',
                )}
              />
              <span className={cn('min-w-0 flex-1 truncate text-[12px]', C.ink2)}>
                {/* [v306] 🔴 原先只要 p0=0 就无条件说「不影响出片」，但 S1/S2/S3 都是 P1 且**会直接做错画面**
                    （角色没资产 / 说话人不在场 / 台词一个镜头念不完）。P1 必须单独成句，不能并进「不影响出片」。
                    数字也统一用「类」：原来拿 totalTasks（类数）配 p1+p2（行数），两个口径混在一句话里。 */}
                {audit.p0 > 0 ? (
                  <>
                    <span className="text-[#DC2626] dark:text-[#F87171]">{audit.p0} 个问题</span>
                    会影响出片
                    {audit.p1 + audit.p2 > 0 && <span className={C.ink3}>，另有 {audit.p1 + audit.p2} 项待处理</span>}
                  </>
                ) : audit.p1 > 0 ? (
                  <>
                    <span className="text-[#D97706] dark:text-[#FBBF24]">{audit.p1} 个问题</span>
                    会让画面和剧本对不上
                    {audit.p2 > 0 && <span className={C.ink3}>，另有 {audit.p2} 项可以优化</span>}
                  </>
                ) : (
                  <>
                    {audit.p2} 项可以优化
                    <span className={C.ink3}>（不影响出片）</span>
                  </>
                )}
              </span>
              <span className={cn('shrink-0 text-[11px]', C.ink5)}>{auditOpen ? '收起' : '看看'}</span>
            </button>

            {auditOpen && (
              <div className="max-h-[280px] space-y-1 overflow-y-auto px-3 pb-2.5">
                {audit.tasks.map((t) => (
                  <div key={t.code} className="rounded-lg border px-2.5 py-2 border-[#E6E9F2] dark:border-[#222836]">
                    <div className="flex items-start gap-1.5">
                      <span
                        className={cn(
                          'mt-[1px] shrink-0 rounded px-1 text-[10px] font-medium',
                          t.severity === 'P0'
                            ? 'bg-[#FEE2E2] text-[#991B1B] dark:bg-[#3F1D1D] dark:text-[#FCA5A5]'
                            : t.severity === 'P1'
                              ? 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2A12] dark:text-[#FCD34D]'
                              : 'bg-[#F1EFE8] text-[#5F5E5A] dark:bg-[#222836] dark:text-[#9CA3AF]',
                        )}
                      >
                        {t.severity}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className={cn('text-[12px] leading-snug', C.ink2)}>
                          {t.count > 1 ? (
                            <>
                              <b>{t.count}</b> {t.unit} · {t.fact}
                            </>
                          ) : (
                            t.fact
                          )}
                        </div>
                        {t.samples.length > 0 && (
                          <div className={cn('mt-0.5 truncate text-[11px]', C.ink5)}>
                            {t.samples.map((s) => s.name).join('、')}
                            {t.count > t.samples.length ? ' 等' : ''}
                          </div>
                        )}
                      </div>
                    </div>
                    {/* 「怎么修」直接问模型 —— 复用现有对话链路，
                        不在前端新增一套修复交互（那会分叉出两套行为）
                        [v307] 🔴 判据是 canFixHere(t)，不是 !!t.fixWith。
                        工具按页面注入，清单却在任何页都显示：只要当前页没这个工具，
                        按钮就必然以「我做不到」收场 —— 那比不给按钮更气人。
                        所以这类改成不可点说明 + 明确去哪手动处理。 */}
                    {canFixHere(t) ? (
                      <button
                        type="button"
                        data-testid={`audit-ask-${t.code}`}
                        onClick={() =>
                          void send(
                            t.count > 1
                              ? `帮我把这 ${t.count} 个「${t.fact}」的问题处理一下`
                              : `帮我处理一下：${t.fact}`,
                          )
                        }
                        className="mt-1 text-left text-[11px] text-[#6366F1] hover:underline"
                      >
                        {t.suggest}
                      </button>
                    ) : (
                      <div
                        data-testid={`audit-manual-${t.code}`}
                        className={cn('mt-1 text-[11px] leading-snug', C.ink4)}
                      >
                        <span className="rounded bg-[#EEF1FA] px-1 py-0.5 text-[10px] text-[#5A6178] dark:bg-[#222836] dark:text-[#9CA3AF]">
                          需手动
                        </span>
                        <span className="ml-1">{t.suggest}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 对话体 */}
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {view === 'history' ? (
            /* [v249] 历史列表：在面板内切视图，不弹窗（用户明确反感弹窗） */
            <div className="flex flex-col py-1.5">
              {convLoading ? (
                <div className={cn('flex items-center justify-center gap-2 py-12 text-[12px]', C.ink3)}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  加载中
                </div>
              ) : convFailed ? (
                <div className="px-4 py-12 text-center">
                  <div className={cn('text-[12px]', C.ink3)}>历史加载失败</div>
                  <button
                    type="button"
                    onClick={() => void refreshHistory()}
                    className="mt-2 text-[12px] text-[#6366F1] hover:underline"
                  >
                    重试
                  </button>
                </div>
              ) : convs.length === 0 ? (
                <div className={cn('px-4 py-12 text-center text-[12px]', C.ink3)}>还没有历史对话</div>
              ) : (
                convs.map((c) => (
                  <div
                    key={c.id}
                    className={cn('group flex items-center gap-1 px-2', convId === c.id && 'bg-[#6366F1]/[0.06]')}
                  >
                    <button
                      type="button"
                      onClick={() => void loadConv(c.id)}
                      className={cn(
                        'min-w-0 flex-1 rounded-lg px-2 py-2 text-left transition-colors',
                        C.hover,
                      )}
                    >
                      <div
                        className={cn(
                          'truncate text-[12.5px]',
                          convId === c.id ? 'text-[#6366F1]' : C.ink2,
                        )}
                      >
                        {c.title?.trim() || '未命名对话'}
                      </div>
                      <div className={cn('mt-0.5 truncate text-[10.5px]', C.ink5)}>
                        {relTime(c.updatedAt)}
                        {c.pageContext ? ` · ${c.pageContext}` : ''}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void removeConv(c.id, e)}
                      className={cn(
                        'shrink-0 rounded p-1 opacity-0 transition-opacity group-hover:opacity-100',
                        C.ink5,
                        'hover:text-[#C4564F] dark:hover:text-[#E07A76]',
                      )}
                      aria-label="删除该会话"
                      title="删除该会话"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          ) : empty ? (
            <div className="px-5 pt-6">
              <h2 className={cn('text-[24px] font-semibold leading-[34px]', C.ink1)}>哪一步需要帮忙？</h2>
              <p className={cn('mt-2.5 text-[12.5px] leading-relaxed', C.ink3)}>
                项目进度、积分消耗、分镜参数和资产状态，
                <br />
                都可以问我。
              </p>
              <div className="mt-6 space-y-2.5 pb-2">
                {presets.map((q, i) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void send(q)}
                    className={cn(
                      'group flex h-12 w-full items-center gap-3 rounded-xl border px-3.5 text-left text-[13px] transition-colors',
                      /* [v248] 第 2 条高亮：亮色下文字要深（#DDE0E8 在白底上等于看不见） */
                      i === 1
                        ? 'border-[#6366F1]/40 bg-[#6366F1]/[0.07] text-[#39404F] hover:border-[#6366F1]/60 hover:bg-[#6366F1]/[0.12] dark:border-[#6366F1]/45 dark:bg-[#6366F1]/[0.09] dark:text-[#DDE0E8] dark:hover:border-[#6366F1]/65 dark:hover:bg-[#6366F1]/[0.14]'
                        : 'border-[#E6E9F2] bg-[#F7F8FD] text-[#39404F] hover:border-[#6366F1]/40 hover:bg-[#EEF1FA] dark:border-[#222836] dark:bg-[#12161F] dark:text-[#C9CEDB] dark:hover:border-[#6366F1]/40 dark:hover:bg-[#161B26]',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{q}</span>
                    <ArrowUpRight
                      className={cn(
                        'h-3.5 w-3.5 shrink-0 transition-colors',
                        i === 1
                          ? 'text-[#6366F1]'
                          : cn(C.ink5, 'group-hover:text-[#6366F1]'),
                      )}
                    />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 px-4 py-4">
              {messages.map((m) =>
                m.role === 'user' ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-md bg-[#6366F1] px-3 py-2 text-[12.5px] leading-relaxed text-white">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex flex-col gap-1.5">
                    {/* 工具执行轨迹 */}
                    {(m.tools ?? []).map((t, i) => (
                      <div
                        key={`${m.id}-t${i}`}
                        className="flex items-center gap-1.5 text-[11px] text-[#7A8296] dark:text-[#6B7280]"
                      >
                        {t.running ? (
                          <Loader2 className="h-3 w-3 animate-spin text-[#6366F1]" />
                        ) : (
                          /* [v248] 不用 text-success token —— 它的暗色值比 v247 的 #4E8A63 亮一截，
                             会改变暗色观感；显式双值才能守住「暗色零变化」。
                             [v251] 加「未知」档：历史会话里恢复的痕迹没有执行结果，
                             不能一律标红（看着像全失败了）。 */
                          <Wrench
                            className={cn(
                              'h-3 w-3',
                              t.ok === true && 'text-[#3F7D57] dark:text-[#4E8A63]',
                              t.ok === false && 'text-[#B33A34] dark:text-[#A8322E]',
                              t.ok === undefined && 'text-[#9AA1B2] dark:text-[#5A6175]',
                            )}
                          />
                        )}
                        <span>{TOOL_LABEL[t.name] ?? t.name}</span>
                      </div>
                    ))}

                    {m.pending && (
                      /* [v248b] 原来只有 flex：父级是 flex-col（align-items 默认 stretch），
                         气泡被拉成整条宽，圆角 2xl 在窄高下就成了「扁椭圆」。
                         w-fit + self-start 让背景严格包住三个点。 */
                      <div className={cn('flex w-fit items-center gap-1 self-start rounded-2xl rounded-bl-md px-3 py-2.5', C.bubble)}>
                        <i className="h-1 w-1 animate-bounce rounded-full bg-[#B0B6C6] [animation-delay:-0.3s] dark:bg-[#5A6175]" />
                        <i className="h-1 w-1 animate-bounce rounded-full bg-[#B0B6C6] [animation-delay:-0.15s] dark:bg-[#5A6175]" />
                        <i className="h-1 w-1 animate-bounce rounded-full bg-[#B0B6C6] dark:bg-[#5A6175]" />
                      </div>
                    )}

                    {m.content && (
                      <div className={cn('whitespace-pre-wrap text-[12.5px] leading-relaxed', C.ink2)}>
                        {m.content}
                      </div>
                    )}

                    {/* [v256] 剧本解析结果卡：拖入后先把结果摆出来，用户填名字再决定建不建 */}
                    {m.scriptCard && (
                      <ScriptParseCard
                        script={m.scriptCard.script}
                        state={m.scriptCard.state}
                        text={m.scriptCard.text}
                        busy={scriptCreating === m.id}
                        onCreate={(name, auto) => {
                          const sc = m.scriptCard?.script;
                          if (sc) void createFromScript(m.id, sc, name, auto);
                        }}
                        onDismiss={() =>
                          patchMsg(m.id, (mm) =>
                            mm.scriptCard
                              ? {
                                  ...mm,
                                  scriptCard: {
                                    ...mm.scriptCard,
                                    state: 'error',
                                    text: '已取消，没有创建任何项目',
                                  },
                                }
                              : mm,
                          )
                        }
                      />
                    )}

                    {/* 写操作确认卡（内嵌在流里，不是弹窗）
                        [v249b] 抽成 ConfirmCard，字段类与积分类共用 */}
                    {m.confirm && (
                      <ConfirmCard
                        confirm={m.confirm}
                        state={m.confirmState ?? 'pending'}
                        text={m.confirmText}
                        busy={confirmBusy === m.id}
                        onConfirm={() => {
                          const tc = m.confirm?.toolCallId;
                          if (tc) void doConfirm(m.id, tc);
                        }}
                        onReject={() => {
                          const tc = m.confirm?.toolCallId;
                          if (tc) void doReject(m.id, tc);
                        }}
                      />
                    )}
                  </div>
                ),
              )}
            </div>
          )}
        </div>

        {/* ⑤ 底部快捷入口 —— [v249] 历史视图下整块隐藏（否则会误以为能直接打字） */}
        {view === 'chat' && (
          <>
        <div className={cn('flex shrink-0 items-center justify-between gap-1 border-t px-3 py-2.5', C.line)}>
          {SHORTCUTS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => goto(s.to)}
              className={cn(
                'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 py-1 text-[10.5px] transition-colors',
                C.ink3,
                C.hover,
                'hover:text-[#39404F] dark:hover:text-[#C9CEDB]',
              )}
            >
              <s.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{s.label}</span>
            </button>
          ))}
        </div>

        {/* ⑥ 输入区 */}
        <div className="shrink-0 px-3 pb-3">
          {/* [v256] 只在「解析中 / 解析失败」时出现。解析成功后不再占输入框位置 ——
              结果和项目名输入都在对话流里的那张卡上，这里再显示一遍是重复信息。
              🔴 不用 toast —— 用户明确否决弹窗式反馈。 */}
          {(scriptParsing || scriptHint) && (
            <div
              className={cn(
                'mb-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]',
                C.field,
              )}
            >
              {scriptParsing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#6366F1]" />
                  <span className={C.ink3}>正在解析剧本…</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#C4564F] dark:text-[#E07A76]" />
                  <span className="min-w-0 flex-1 text-[#C4564F] dark:text-[#E07A76]">{scriptHint}</span>
                  <button
                    type="button"
                    onClick={() => setScriptHint('')}
                    aria-label="关闭提示"
                    className={cn('shrink-0 rounded p-0.5 transition-colors', C.ink4, 'hover:text-[#6366F1]')}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>
          )}
          {/* [v248] 聚焦光晕：亮色用更淡的紫，暗色保留原值 */}
          <div
            className={cn(
              'rounded-xl border transition-colors focus-within:border-[#6366F1]/60',
              'focus-within:shadow-[0_0_0_3px_hsl(239_84%_58%/0.10)] dark:focus-within:shadow-[0_0_0_3px_hsl(239_84%_67%/0.08)]',
              C.line2,
              C.field,
            )}
          >
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              maxLength={MAX_LEN}
              onChange={(e) => setInput(e.target.value)}
              /* [v255] 粘贴文件也能接：从资源管理器复制 .docx 再 Ctrl+V，比拖拽更顺手 */
              onPaste={(e) => {
                const files = e.clipboardData?.files;
                if (files && files.length > 0) {
                  e.preventDefault();
                  void handleScriptFile(files[0]);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              placeholder="描述你遇到的问题..."
              className={cn(
                'w-full resize-none bg-transparent px-3 pt-2.5 text-[13px] leading-relaxed outline-none',
                'placeholder:text-[#B0B6C6] dark:placeholder:text-[#4E5566]',
                C.ink1,
              )}
            />
            <div className="flex items-center justify-between px-2.5 pb-2">
              <span className={cn('text-[10.5px] tabular-nums', C.ink5)}>
                {input.length}/{MAX_LEN} · Shift+Enter 换行
              </span>
              <button
                type="button"
                onClick={() => void send(input)}
                disabled={!input.trim() || busy}
                aria-label="发送"
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-full transition-all',
                  input.trim() && !busy
                    ? 'bg-[#6366F1] text-white hover:bg-[#5457E0] active:scale-95'
                    : 'cursor-not-allowed bg-[#EDEFF6] text-[#B0B6C6] dark:bg-[#1C2230] dark:text-[#4E5566]',
                )}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
          </>
        )}
      </div>

      {/* 右下角圆形悬浮按钮：打开时淡出（面板自带关闭按钮，与参考图一致） */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="打开 AI 助手"
        className={cn(
          'fixed bottom-6 z-30 flex h-14 w-14 items-center justify-center rounded-full',
          /* [v248] 品牌渐变两套主题都保留；只把 ring 由 white/15 换成亮色下的黑/5（白底会看不见） */
          'bg-gradient-to-br from-[#6366F1] to-[#8B5CF6] text-white',
          'shadow-lg shadow-[#6366F1]/30 ring-1 ring-black/5 dark:ring-white/15',
          'transition-all duration-200 hover:scale-105 hover:shadow-xl hover:shadow-[#6366F1]/40 active:scale-95',
          open && 'pointer-events-none scale-90 opacity-0',
          taskCollapsed ? 'right-6' : 'right-6 xl:right-[19.5rem]',
        )}
      >
        <Sparkles className="h-5 w-5" />
      </button>
    </>
  );
};
