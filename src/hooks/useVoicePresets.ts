/**
 * [v236c] 系统音色库 hook —— 资产工作台「年龄段 → 音色」弹窗的唯一数据源。
 *
 * **音色 = 名字 + 参考音频**。选中后不在这里处理，调用方走
 * `POST /assets/{id}/voice-preset` 让后端把音频写进该年龄段资产的 `voice_url`。
 *
 * 设计取舍：
 * - 拉取失败时**不报错也不清空**，返回 `[]`（音色拿不到不该阻塞资产编辑主流程）；
 * - 只在挂载时拉一次。音色库变动频率极低，不值得加轮询；
 * - 音色库为空时前端只隐藏「系统音色」这一块，用户仍可上传自己的音频。
 */
import { useEffect, useState } from 'react';

import { api } from '@/services/api';
import type { VoicePreset } from '@/types';

export function useVoicePresets() {
  const [presets, setPresets] = useState<VoicePreset[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void api.voicePresets()
      .then((r) => { if (alive) setPresets(r.items ?? []); })
      .catch(() => { if (alive) setPresets([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  return { presets, loading };
}
