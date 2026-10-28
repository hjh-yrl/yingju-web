/* [v258] 积分消耗估算 —— 全系统唯一口径
   ------------------------------------------------------------------
   🔴 数字全部来自 points_transactions 真实流水（2026-10-27 现查），不是拍脑袋：
      · 视频生成（doubao-seedance-2-0-mini，占绝大多数）：480P = 180、720P = 300
        → 180/300 = 0.6，与 billing_configs.resolution_multipliers {480P:0.6, 720P:1.0} 完全吻合
      · 资产生成：828 笔**全是 200**（固定价，不随比例/分辨率变）
      · 配音生成 61 笔全是 2、角色描述 137 笔全是 2（固定价）
      · 剧本 avg 19（min 0 / max 96）、分镜脚本 avg 25.5（min 2 / max 82）、
        剧本（五阶段）avg 234 —— **按 token 实扣，随篇幅浮动** → 只能给「约」

   🔴 口径约定（写按钮里必须遵守，否则就是在骗用户）：
      ① 固定价 → 直接写数字（200 / 2 / 180 / 300）
      ② 变价   → 数字前必须带「约」
      ③ 标价只贴在**真正扣费的那个动作**上。
         「去生成剧本」「进入资产库」这类**导航按钮不标价** —— 点进去不扣钱，
         标了会让用户以为进页面就花钱。

   🔴 改价必须同步这里：后台调 billing_configs 的倍率或换模型后，下面常量会失真。
      失真时的正确做法是重跑那条 SQL 重新取数，不是随手改个大数字。 */

/** 固定单价（实测固定，可直接显示） */
export const CREDIT_UNIT = {
  /** 资产生成：200 积分 / 张 */
  asset: 200,
  /** 视频生成 480P：180 积分 / 条 */
  video480: 180,
  /** 视频生成 720P：300 积分 / 条 */
  video720: 300,
  /** 配音生成：2 积分 / 条 */
  voice: 2,
  /** 单个角色描述生成：2 积分 / 个 */
  characterDesc: 2,
} as const;

/** 浮动单价（按 token 实扣，只能给「约」） */
export const CREDIT_APPROX = {
  /** 剧本：约 19 积分 / 集 */
  scriptPerEpisode: 19,
  /** 剧本五阶段全流程：约 234 */
  scriptWorkflow: 234,
  /** 分镜脚本：约 26 积分 / 集 */
  storyboardPerEpisode: 26,
  /** 提示词扩写：约 2 */
  promptExpand: 2,
} as const;

/** 视频单价：按项目分辨率取（480P 省 40%） */
export function videoUnit(resolution?: string | null): number {
  return resolution === '480P' ? CREDIT_UNIT.video480 : CREDIT_UNIT.video720;
}

interface CostTagProps {
  /** 积分数量 */
  credits: number;
  /** true = 浮动价，显示「约」；false = 固定价，直接显示数字 */
  approx?: boolean;
  /** 单位后缀，用于「按集/按张/按条」计价的按钮（如 /集、/张、/条） */
  suffix?: string;
  /** 覆盖默认 tooltip，用于需要解释「这只是单价、总价还看数量」的按钮 */
  hint?: string;
  className?: string;
}

/**
 * 按钮内的积分小标签。
 * 🔴 颜色一律 currentColor + 低透明度：这样放在 primary / outline / ghost 任何
 * variant 的按钮里都不会花，不用为每种按钮各写一套色值。
 */
export const CostTag = ({ credits, approx = false, suffix = '', hint, className }: CostTagProps) => (
  <span
    title={hint ?? `${approx ? '约' : ''}消耗 ${credits} 积分${suffix}`}
    className={['ml-1.5 shrink-0 rounded-full border border-current/30 px-1.5 py-[1px] font-mono text-[10px] leading-none opacity-80', className]
      .filter(Boolean)
      .join(' ')}
  >
    {approx ? '约' : ''}
    {credits}
    {suffix}
  </span>
);
