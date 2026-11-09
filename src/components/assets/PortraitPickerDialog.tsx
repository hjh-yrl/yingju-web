/* [v292] 本地人像库选择器：从自有形象库里挑「标准人脸特写」当参考图/形象。
 *
 * 为什么单独做一个而不是复用 AssetPickerDialog：
 *   1. 人像库不属剧本资产体系（不在 assets 表，没有 project_id/role_id），
 *      AssetPickerDialog 的「我的/公共/全部 + 人物三级树」那套对它全是无效选项。
 *   2. 它的用途只有一个：给口播/数字人这类 s2v 场景挑一张**人脸特写**，
 *      所以卡片必须按 3:4 竖版展示整张脸，和资产图的方图/树形浏览诉求不同。
 *
 * 约定：
 *   · 选中的顺序 = 参考图顺序（口播的 @图片N 依赖这个下标），所以显示编号徽标。
 *   · 无 toast / 弹窗反馈：加载失败、空库都写在弹窗里。
 *   · 空库时明确告诉用户去后台导入，而不是留一个空白网格。
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ImageOff, Loader2, Search, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/services/api';
import type { PortraitItem } from '@/types';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 最多能再选几张（由调用方按剩余空位算好传进来） */
  max?: number;
  /** 已选中的图 url：打开时预置为选中态，避免同一张图重复加入 */
  selectedUrls?: string[];
  title?: string;
  /**
   * 选择结果。
   *
   * @param urls  选中的图地址（顺序 = 选择顺序，口播的 @图片N 依赖这个下标）
   * @param items 对应的形象对象。**必须一起给**：调用方要拿 item.voiceType 自动带出
   *              这个形象绑定的音色，只给 url 就什么都查不到了。
   */
  onConfirm: (urls: string[], items: PortraitItem[]) => void;
};

/** tags 是 JSON 数组字符串，解析失败就当没有标签（脏数据不该炸掉整个网格） */
const parseTags = (raw: string | null | undefined): string[] => {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
};

/** s2v 要求宽高 300~6000px；不合规的不拦，但要在卡上标出来 */
const sizeOk = (w: number | null, h: number | null) => {
  if (!w || !h) return true;
  return w >= 300 && h >= 300 && w <= 6000 && h <= 6000;
};

export function PortraitPickerDialog({
  open, onOpenChange, max = 9, selectedUrls = [], title, onConfirm,
}: Props) {
  const [items, setItems] = useState<PortraitItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [keyword, setKeyword] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const navigate = useNavigate();

  /* 每次打开都重拉：后台可能刚导入/下架了形象，缓存反而会让用户选到已下架的 */
  useEffect(() => {
    if (!open) return;
    setKeyword('');
    setErr('');
    /* 预置已选：按 url 匹配，保持调用方的顺序 */
    setPicked(selectedUrls.filter(Boolean));
    let alive = true;
    setLoading(true);
    api.listPortraits()
      .then((r) => { if (alive) setItems(r.items ?? []); })
      .catch((e) => { if (alive) setErr(e instanceof Error ? e.message : '加载人像库失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    if (!k) return items;
    return items.filter((it) =>
      (it.name || '').toLowerCase().includes(k)
      || parseTags(it.tags).some((t) => t.toLowerCase().includes(k)));
  }, [items, keyword]);

  const toggle = (it: PortraitItem) => {
    setErr('');
    setPicked((prev) => {
      if (prev.includes(it.imageUrl)) return prev.filter((u) => u !== it.imageUrl);
      if (prev.length >= max) {
        setErr(`最多只能再选 ${max} 张`);
        return prev;
      }
      return [...prev, it.imageUrl];
    });
  };

  const confirm = () => {
    /* 按 url 反查回形象对象：调用方需要 voiceType 去自动选中音色 */
    const pickedItems = picked
      .map((u) => items.find((it) => it.imageUrl === u))
      .filter((x): x is PortraitItem => !!x);
    onConfirm(picked, pickedItems);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserRound className="h-4 w-4 text-primary" />
            {title || '从人像库选择形象'}
          </DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              data-testid="portrait-picker-search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按名称或标签搜索"
              className="h-8 pl-8 text-xs"
            />
          </div>
          <span
            data-testid="portrait-picker-count"
            className="shrink-0 rounded-full border border-border/60 bg-background px-2 py-0.5 text-[11px] text-muted-foreground"
          >
            已选 {picked.length}/{max}
          </span>
        </div>

        <div className="max-h-[56vh] min-h-[180px] overflow-y-auto pr-1">
          {loading ? (
            <div className="flex h-[180px] items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载人像库…
            </div>
          ) : items.length === 0 ? (
            /* 空库不留白网格：直接告诉用户「去哪加」。
               [v300] 现在用户能自己传图了，所以这里先给「我的形象」上传入口，
               再提管理员的批量导入 —— 否则每个新用户都只能等运营喂图。 */
            <div className="flex h-[180px] flex-col items-center justify-center gap-2 text-muted-foreground">
              <ImageOff className="h-6 w-6 opacity-40" />
              <span className="text-xs">形象库还没有形象</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                data-testid="portrait-goto-upload"
                onClick={() => {
                  // 先关弹窗再跳：这个弹窗挂在项目列表页上，不关会留下一层遮罩
                  onOpenChange(false);
                  navigate('/portraits');
                }}
              >
                去上传自己的照片
              </Button>
              <span className="text-[11px]">也可以用管理员导入的公共形象</span>
            </div>
          ) : shown.length === 0 ? (
            <div className="flex h-[180px] items-center justify-center text-xs text-muted-foreground">
              没有匹配「{keyword}」的形象
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5 md:grid-cols-5">
              {shown.map((it) => {
                const idx = picked.indexOf(it.imageUrl);
                const active = idx >= 0;
                const tags = parseTags(it.tags);
                return (
                  <button
                    key={it.id}
                    type="button"
                    data-testid={`portrait-pick-${it.id}`}
                    data-active={active ? '1' : '0'}
                    onClick={() => toggle(it)}
                    title={it.name || '(未命名)'}
                    className={`group relative overflow-hidden rounded-lg border text-left transition-colors ${
                      active ? 'border-primary ring-2 ring-primary' : 'border-border hover:border-primary/60'
                    }`}
                  >
                    <div className="relative aspect-[3/4] bg-muted">
                      <img
                        src={it.imageUrl}
                        alt={it.name || '人像'}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                      {active && (
                        <span className="absolute left-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">
                          {idx + 1}
                        </span>
                      )}
                      {!sizeOk(it.width, it.height) && (
                        <span className="absolute right-1 top-1 rounded bg-amber-500/90 px-1 py-0.5 text-[10px] text-white">
                          尺寸异常
                        </span>
                      )}
                      <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[10px] leading-4 text-white">
                        {it.name || '未命名'}
                      </span>
                    </div>
                    {tags.length > 0 && (
                      <div className="flex flex-wrap gap-0.5 px-1 py-1">
                        {tags.slice(0, 2).map((t) => (
                          <span key={t} className="bg-muted text-muted-foreground rounded px-1 text-[10px]">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    {active && (
                      <Check className="absolute right-1 top-1 h-3.5 w-3.5 rounded-full bg-primary p-0.5 text-primary-foreground" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {err && (
          <p className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
            {err}
          </p>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" onClick={() => setPicked([])} disabled={picked.length === 0}>
            清空选择
          </Button>
          <Button type="button" data-testid="portrait-picker-confirm" onClick={confirm} disabled={loading}>
            确定{picked.length > 0 ? `（${picked.length}）` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
