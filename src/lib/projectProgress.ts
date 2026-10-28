/* [v260] 项目阶段（步骤条 / 卡片进度）的唯一判据来源
   ------------------------------------------------------------------
   为什么单独抽出来：这套「哪一步完成了」的判据原本写死在 DashboardPage.deriveProgress 里，
   现在顶部步骤条（UserLayout）、项目总览（StudioPage）、项目卡片（DashboardPage）三处都要用。
   三处各写一份 = 迟早漂移（用户已经踩过「卡片显示剧本 1/8、点进去完全是另一回事」的坑）。
   → 判据只在这里定义一次，谁要显示进度都调它。 */

import type { Project } from '@/types';

export interface ProjectStage {
  /** 对应 STEPS 的 key，needScript=false 时 script 会被过滤掉 */
  key: 'script' | 'assets' | 'storyboard' | 'export';
  /** 阶段名：用动词式短词（剧本确认/资产生成/分镜制作/合成导出），比「XX管理」更像进度 */
  label: string;
  /** 路由匹配片段（用于判断"当前在第几步"以及点击跳转） */
  match: string;
  /** 跳转地址（资产库需要带 projectId 查询参数，不是路径段） */
  to: (projectId: string) => string;
  /** 该阶段在干什么（一句话，用于步骤条 tooltip 与总览卡） */
  desc: string;
}

export const PROJECT_STAGES: ProjectStage[] = [
  {
    key: 'script',
    label: '剧本确认',
    match: 'script-edit',
    to: (id) => `/project/${id}/script-edit`,
    desc: '生成或导入剧本，按集-幕维护正文与角色设定',
  },
  {
    key: 'assets',
    label: '资产生成',
    match: '/assets',
    to: (id) => `/assets?projectId=${id}`,
    desc: '角色 / 场地 / 道具的参考图与提示词，出图后自动供分镜引用',
  },
  {
    key: 'storyboard',
    label: '分镜制作',
    match: 'storyboard-management',
    to: (id) => `/project/${id}/storyboard-management`,
    desc: '拆分镜与镜头、生成视频，可一键跑完整链路',
  },
  {
    key: 'export',
    label: '合成导出',
    match: 'render-studio',
    to: (id) => `/project/${id}/render-studio`,
    desc: '拼接镜头、烧录字幕、导出成片',
  },
];

export interface StageState extends ProjectStage {
  done: boolean;
}

/**
 * 每个阶段是否完成。判据与后端 listProjects 提供的统计字段一一对应：
 *   script      → 已生成幕（sceneCount>0）
 *   assets      → 至少一个资产出图完成（assets.status==='done'）
 *   storyboard  → 已拆出分镜（shotCount>0）
 *   export      → 已导出完成（exportProgress>=100）
 * 🔴 needScript=false 的项目没有剧本环节 → 直接不出现在列表里（分母随之变化）。
 */
export function deriveStages(p: Project): StageState[] {
  const assets = Array.isArray(p.assets) ? p.assets : [];
  const doneMap: Record<ProjectStage['key'], boolean> = {
    script: (p.sceneCount ?? 0) > 0,
    assets: assets.some((a) => a.status === 'done'),
    storyboard: (p.shotCount ?? 0) > 0,
    export: (p.exportProgress ?? 0) >= 100,
  };
  return PROJECT_STAGES
    .filter((s) => !(s.key === 'script' && p.needScript === false))
    .map((s) => ({ ...s, done: doneMap[s.key] }));
}

/** 第一个未完成的阶段 = 「下一步」；全部完成时返回 null */
export function nextStage(p: Project): StageState | null {
  return deriveStages(p).find((s) => !s.done) ?? null;
}

/** 卡片/总览用的进度摘要：{ 当前阶段名, 已完成数, 总数 } */
export function progressSummary(p: Project): { label: string; done: number; total: number } {
  const stages = deriveStages(p);
  const done = stages.filter((s) => s.done).length;
  const firstUndone = stages.find((s) => !s.done);
  return { label: firstUndone?.label ?? '全部完成', done, total: stages.length };
}

/** 当前 URL 命中哪个阶段（用于步骤条高亮）。asset 页靠 ?projectId= 区分 */
export function activeStageKey(pathname: string, search: string): ProjectStage['key'] | null {
  const hit = PROJECT_STAGES.find((s) =>
    s.key === 'assets' ? pathname.includes('/assets') && new URLSearchParams(search).has('projectId') : pathname.includes(s.match),
  );
  return hit?.key ?? null;
}
