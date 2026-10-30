/* [v274] 成片分享页（公开，无需登录）
 *
 * 设计取舍：
 * - 独立于 UserLayout：分享给的是「没账号的人」，页面不能出现侧边栏/任务中心，也不能触发任何需登录的请求。
 * - 一屏一个播放器：多条成片用集号切换，点哪集播哪集，且**切换时立刻停在上一条的对位**——
 *   不能出现「选了第 2 集还在放第 1 集」的声音（本项目对切换类交互的硬要求）。
 * - 下载走后端代理：MinIO 直链跨域，`<a download>` 会被浏览器当导航打开而不是存盘。
 */
import { Download, Film, Loader2, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '@/services/api';
import type { SharedPage } from '@/types';

function fmtDuration(ms: number) {
  if (!ms || ms <= 0) return '';
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function SharePage() {
  const { code } = useParams<{ code: string }>();
  const [data, setData] = useState<SharedPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [activeIdx, setActiveIdx] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const load = useCallback(async (c: string) => {
    setLoading(true);
    try {
      const r = await api.sharedPage(c);
      setData(r);
      setError('');
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : '链接打不开');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (code) void load(code);
  }, [code, load]);

  /* 切换集数：先暂停并回到开头，再换源 —— 否则上一集的声音会继续放（实测过的老问题） */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = 0;
  }, [activeIdx]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-background text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> 正在打开成片
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-6 text-center">
        <Film className="h-8 w-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">这个链接打不开了</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {error || '链接可能已关闭或已过期'}。请联系分享给你的人重新获取。
        </p>
      </div>
    );
  }

  const cur = data.outputs[activeIdx] ?? data.outputs[0];

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-5xl px-4 py-6 md:py-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold" title={data.title}>{data.title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.projectName}
              {data.ownerName ? ` · 分享者 ${data.ownerName}` : ''}
              {data.expiresAt ? ` · 有效期至 ${data.expiresAt}` : ''}
            </p>
          </div>
          {cur && (
            <a
              href={cur.downloadUrl}
              data-testid="share-download"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted"
            >
              <Download className="h-4 w-4" /> 下载第 {cur.episodeNo} 集
            </a>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-border bg-black">
          {cur ? (
            <video
              ref={videoRef}
              key={cur.id}
              data-testid="share-video"
              src={cur.url}
              controls
              playsInline
              preload="metadata"
              className="aspect-video w-full bg-black"
            />
          ) : (
            <div className="flex aspect-video items-center justify-center text-sm text-muted-foreground">暂无成片</div>
          )}
        </div>

        {/* 多集：横向切换。只有一集时不显示这一排，避免多余 UI */}
        {data.outputs.length > 1 && (
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {data.outputs.map((o, i) => (
              <button
                key={o.id}
                type="button"
                data-testid="share-episode"
                onClick={() => setActiveIdx(i)}
                className={`flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm ${
                  i === activeIdx ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'
                }`}
              >
                <Play className="h-3 w-3" /> 第 {o.episodeNo} 集
                {fmtDuration(o.durationMs) && (
                  <span className="text-[11px] text-muted-foreground">{fmtDuration(o.durationMs)}</span>
                )}
              </button>
            ))}
          </div>
        )}

        <p className="mt-6 text-center text-[11px] text-muted-foreground">
          由 映剧AI 生成 · 分享于 {data.createdAt}
        </p>
      </div>
    </div>
  );
}
