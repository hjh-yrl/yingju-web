/* [v74] 顶栏全局「LLM 模型」选择器：位于用户信息胶囊左侧
   拉取 chat 模型目录（启用状态），默认选中默认模型，选择持久化到 localStorage。
   value 存 model.code；页面内「提示词提取 / 剧本生成 / 分镜扩写」等 LLM 操作可读取全局选择。 */
import React, { useEffect, useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { CatalogModel } from '@/types';

/* [v90] 顶栏全局 LLM 模型持久化 key：各页面的 LLM 对话框（分镜生成 / 镜头生成）取它做默认值 */
export const GLOBAL_CHAT_MODEL_KEY = 'yingju_global_chat_model';

/** [v90] 读取顶栏全局 LLM 模型 code（未选过返回 ''） */
export const readGlobalChatModel = (): string => {
  try { return localStorage.getItem(GLOBAL_CHAT_MODEL_KEY) ?? ''; } catch { return ''; }
};

const STORAGE_KEY = GLOBAL_CHAT_MODEL_KEY;

export const GlobalModelSelect: React.FC<{ className?: string }> = ({ className }) => {
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [value, setValue] = useState<string>('');
  const [loading, setLoading] = useState(true);

  /* 拉取启用的 chat 模型 */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await api.availableModels('chat');
        if (cancelled) return;
        const list = (r.models || []).filter((m) => m.status === 'enabled');
        setModels(list);
        /* 默认值优先级：localStorage 持久化 > 默认模型 > 第一个 */
        const saved = localStorage.getItem(STORAGE_KEY);
        const def = list.find((m) => m.isDefault)?.code;
        const first = list[0]?.code ?? '';
        setValue(saved && list.some((m) => m.code === saved) ? saved : (def || first));
      } catch {
        /* 模型拉取失败不阻塞顶栏 */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /* 选择变化持久化 */
  const onChange = (v: string) => {
    setValue(v);
    try { localStorage.setItem(STORAGE_KEY, v); } catch { /* 忽略 */ }
  };

  return (
    <div className={cn('shrink-0', className)} title="全局 LLM 模型（提示词提取 / 剧本 / 分镜扩写）">
      {/* [v74样式] 整体白色实底胶囊，内部左右两块分开：左「LLM 模型」浅灰底贴合文字（约占 1/3）/ 右「模型名」白底 */}
      <div className="flex items-center gap-1 rounded-full border border-border bg-card py-1 pl-1.5 pr-1.5">
        <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-[15px] font-semibold leading-none text-muted-foreground">LLM 模型</span>
        <Select value={value || undefined} onValueChange={onChange} disabled={models.length === 0}>
          <SelectTrigger
            className="h-7 w-auto min-w-[7.5rem] max-w-[12rem] gap-1 rounded-full border-transparent bg-transparent px-2 text-xs shadow-none hover:bg-muted/40 focus:ring-0"
            aria-label="全局 LLM 模型"
          >
            <SelectValue className="truncate text-muted-foreground" placeholder={loading ? '加载中…' : '选择模型'} />
          </SelectTrigger>
        <SelectContent align="end">
          {models.length === 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">无可用模型</div>
          ) : (
            models.map((m) => (
              <SelectItem key={m.code} value={m.code} className="text-xs">
                {m.name}
                {m.isDefault ? '（默认）' : ''}
              </SelectItem>
            ))
          )}
        </SelectContent>
        </Select>
      </div>
    </div>
  );
};
