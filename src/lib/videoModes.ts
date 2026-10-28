/* [v267] 视频「生成模式 × 模型能力」判定的**唯一口径**。
 *
 * 为什么抽出来：这套判定原先只写在 `ShotMakePanel` 里（制作页用来过滤模型下拉 + 置灰模式），
 * 但跳舞复刻弹窗要在**弹窗里**直接下单生成视频，也需要「哪个模型支持视频复刻」这同一套判定。
 * 复制一份到弹窗 = 两处口径漂移（历史上 modelSupportsMode 就为这个原因被抽过一次）。
 * 所以这里做成共用模块，制作页与弹窗都从这里 import。
 *
 * 口径与后端 `ShotGenService.hasSubType` 严格一致：DB `video_sub_type` 优先（逗号分隔多选），
 * 老数据没有配置时回退 code 后缀。
 */

export type VideoGenMode =
  | 'text2video'
  | 'image2video_first'
  | 'image2video_firstlast'
  | 'reference2video'
  | 'video_replica';

export const isR2vCode = (code: string) => {
  const c = (code || '').toLowerCase();
  return c.includes('-r2v') || c.startsWith('r2v');
};
export const isI2vCode = (code: string) => {
  const c = (code || '').toLowerCase();
  return c.includes('-i2v') || c.startsWith('i2v');
};
export const isTextOnlyVideoCode = (code: string) => {
  const c = (code || '').toLowerCase();
  return c.includes('-t2v') || c.includes('video-edit');
};

/** [v151] 视频子类型（工作模式）多选解析：DB 存逗号分隔，单值老数据天然兼容 */
export const parseSubTypes = (v?: string | null): string[] =>
  (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export const hasSubType = (v: string | null | undefined, want: string): boolean =>
  parseSubTypes(v).includes(want);

/** [v151]/[v226] 某个模型是否可用于指定生成模式（DB 子类型优先，无配置则回退 code 后缀）。
 *  · `video_replica` 只在后台给该模型勾了「视频复刻」子类型时放行；
 *    无 videoSubType 的老数据不放行（复刻没有 code 后缀可依据）。 */
export const modelSupportsMode = (
  m: { code: string; videoSubType?: string | null },
  mode: VideoGenMode,
): boolean => {
  const parts = parseSubTypes(m.videoSubType);
  if (parts.length > 0) {
    switch (mode) {
      case 'text2video': return parts.includes('text2video');
      case 'image2video_first': return parts.includes('image2video');
      case 'image2video_firstlast': return parts.includes('image2video_firstlast');
      case 'reference2video': return parts.includes('reference2video');
      case 'video_replica': return parts.includes('video_replica');
    }
  }
  switch (mode) {
    case 'text2video': return isTextOnlyVideoCode(m.code);
    case 'image2video_first': return isI2vCode(m.code) && !isR2vCode(m.code);
    case 'image2video_firstlast': return false;
    case 'reference2video': return isR2vCode(m.code);
    case 'video_replica': return false;
  }
};

/**
 * [v267] 在给定模式下挑一个最合适的模型（跳舞复刻弹窗下单用）。
 * 排序意图与制作页下拉一致：**演示渠道（simulated，出占位视频）永远垫底**，
 * 其次后台标了默认（isDefault）的优先，最后按 code 字典序保持稳定。
 * 返回 `''` = 当前没有任何模型支持该模式（调用方必须据此拦住下单，别让用户点了才报错）。
 */
export const pickModelForMode = <T extends { code: string; videoSubType?: string | null; simulated?: boolean; isDefault?: boolean }>(
  models: T[],
  mode: VideoGenMode,
): string => {
  const usable = models
    .filter((m) => modelSupportsMode(m, mode))
    .sort((a, b) => (a.simulated ? 1 : 0) - (b.simulated ? 1 : 0)
      || (a.isDefault ? 0 : 1) - (b.isDefault ? 0 : 1)
      || a.code.localeCompare(b.code));
  return usable[0]?.code ?? '';
};
