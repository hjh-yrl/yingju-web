/* [v222] 参考视频工作台：全屏打开 · 左侧选片 · 右侧时间轴拖拽裁剪 · 保存片段
   设计约定（沿用项目口径）：
   · 无 toast —— 加载/裁剪失败一律内联文案，用户明确否决弹窗式反馈
   · 切换视频立即 pause 并把播放头归零，不能继续播旧内容
   · 选区硬约束 2~15s（Seedance 2.0 参考视频单段限制），越界直接内联提示并禁用保存 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pause, Play, Scissors, X } from 'lucide-react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';

export type WorkbenchVideo = {
  url: string;
  cover?: string;
  /** 左侧列表显示名，例：SB01 月夜倚剑捧壶 */
  label: string;
  sec?: number;
};

type Props = {
  open: boolean;
  onClose: () => void;
  /** [v237] 改为可选：口播视频生成在项目创建之前就要裁剪源视频，此时还没有 projectId */
  projectId?: string;
  videos: WorkbenchVideo[];
  /** 打开时默认选中的视频（一般是当前已加的第一段参考视频） */
  initialUrl?: string;
  /** 保存/使用整段后回传（url + 时长），父组件负责加入参考视频列表 */
  onPick: (url: string, sec?: number) => void;
  /* ---- [v237] 以下均为可选：不传 = 完全保持 v222 参考视频工作台的行为 ---- */
  /** 顶栏标题（默认「获取参考视频」） */
  title?: string;
  /** 左侧列表小标题（默认「本项目已生成视频」） */
  listLabel?: string;
  /** 选区时长上下限（默认 2~15s，即 Seedance 参考视频单段限制）。
      口播源视频裁剪按「分段档位」传 1~15 / 1~30，避免 30 秒档被 15s 上限挡住 */
  minSec?: number;
  maxSec?: number;
  /** 时间轴接口覆盖（默认 api.videoTimeline(projectId, …)）；口播传 api.narrationTimeline */
  timeline?: (url: string, count: number) => Promise<{ duration: number; count: number; spriteUrl: string }>;
  /** 裁剪接口覆盖（默认 api.videoTrim(projectId, …)）；口播传 api.narrationTrim */
  trim?: (url: string, start: number, end: number) => Promise<{ url: string; duration: number }>;
};

const DEFAULT_MIN_SEC = 2;
const DEFAULT_MAX_SEC = 15;
/** 时间轴条高度（px，与 track 的 h-14 一致）+ 单格上限：格数按「轴宽 / 等比格宽」算，避免横竖屏拉伸 */
const TRACK_H = 56;
const SPRITE_MAX_COUNT = 32;

const fmt = (t: number) => {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${String(m).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`;
};

export function VideoTrimWorkbench({
  open,
  onClose,
  projectId,
  videos,
  initialUrl,
  onPick,
  title = '获取参考视频',
  listLabel = '本项目已生成视频',
  minSec: minSecProp,
  maxSec: maxSecProp,
  timeline,
  trim,
}: Props) {
  /* 上下限各取一次快照：拖拽回调里频繁读，props 变化重算会让夹紧逻辑抖动 */
  const MIN_SEC = minSecProp ?? DEFAULT_MIN_SEC;
  const MAX_SEC = maxSecProp ?? DEFAULT_MAX_SEC;
  /* 有自定义时间轴接口时不再要求 projectId（口播链路就是这条） */
  const canTimeline = !!timeline || !!projectId;
  const [currentUrl, setCurrentUrl] = useState('');
  const [duration, setDuration] = useState(0);
  /** 视频宽高比（w/h）：决定时间轴格数，0 = 元数据还没到 */
  const [aspect, setAspect] = useState(0);
  const [spriteUrl, setSpriteUrl] = useState('');
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [curTime, setCurTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<'start' | 'end' | null>(null);
  /* 选区用 ref 镜像：pointermove 里连续 setState 拿不到最新值，跨手柄夹紧会跳 */
  const rangeRef = useRef({ start: 0, end: 0 });
  rangeRef.current = { start, end };

  /* 接口覆盖走 ref：effect / 回调里读最新值，但不参与依赖数组（否则父组件每次渲染都会重拉时间轴） */
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const trimRef = useRef(trim);
  trimRef.current = trim;

  /* 打开时确定默认选中：initialUrl → 列表首个 */
  useEffect(() => {
    if (!open) return;
    const pick = initialUrl && videos.some((v) => v.url === initialUrl) ? initialUrl : videos[0]?.url ?? '';
    setCurrentUrl((prev) => (prev && videos.some((v) => v.url === prev) ? prev : pick));
    setErr('');
  }, [open, initialUrl, videos]);

  /* 切换视频：立即停播 + 归零（分成独立 effect：下面加载时间轴时不能再重置，
     否则 video 元数据到达导致的 aspect 变化会把用户刚拖好的选区打回去） */
  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.currentTime = 0;
    }
    setPlaying(false);
    setCurTime(0);
    setStart(0);
    setEnd(0);
    setDuration(0);
    setSpriteUrl('');
    setAspect(0);
    setErr('');
  }, [open, currentUrl]);

  /* 元数据迟迟不来（坏链等）→ 3s 后用 16:9 兜底发起请求，避免时间轴一直空白且无提示 */
  useEffect(() => {
    if (!open || !currentUrl || aspect) return;
    const t = window.setTimeout(() => setAspect((a) => a || 16 / 9), 3000);
    return () => window.clearTimeout(t);
  }, [open, currentUrl, aspect]);

  /* 拉时间轴：等 video 元数据拿到宽高比后再请求，格数才能按「轴宽 / 等比格宽」算（避免拉伸变形） */
  useEffect(() => {
    if (!open || !currentUrl || !canTimeline || !aspect) return;
    const trackW = trackRef.current?.clientWidth || 900;
    const count = Math.max(8, Math.min(SPRITE_MAX_COUNT, Math.round(trackW / (TRACK_H * aspect))));
    let alive = true;
    setLoading(true);
    const fn = timelineRef.current ?? ((u: string, c: number) => api.videoTimeline(projectId ?? '', u, c));
    fn(currentUrl, count)
      .then((r) => {
        if (!alive) return;
        const d = Number(r.duration) || 0;
        setDuration(d);
        setSpriteUrl(r.spriteUrl || '');
        /* 默认取前 15s（参考视频上限），不足 15s 取整段 */
        setStart(0);
        setEnd(Math.min(d, MAX_SEC));
      })
      .catch((e: unknown) => {
        if (!alive) return;
        /* 时间轴失败不阻断整段使用：用浏览器元数据兜底时长，轴条退化为纯色 */
        const fallback = videoRef.current?.duration;
        if (fallback && Number.isFinite(fallback) && fallback > 0) {
          setDuration(fallback);
          setEnd(Math.min(fallback, MAX_SEC));
        }
        setErr(e instanceof Error ? e.message : '时间轴加载失败');
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, currentUrl, canTimeline, projectId, aspect]);

  const rangeSec = useMemo(() => Math.max(0, end - start), [start, end]);
  const rangeValid = duration > 0 && rangeSec >= MIN_SEC - 0.05 && rangeSec <= MAX_SEC + 0.05;

  const pctOf = useCallback((t: number) => {
    if (duration <= 0) return 0;
    return Math.min(100, Math.max(0, (t / duration) * 100));
  }, [duration]);

  /* 播放到选区终点 → 暂停并回到起点（用户口径：切段后立即停在新内容开头） */
  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurTime(v.currentTime);
    if (!dragRef.current && playing && rangeValid && v.currentTime >= end) {
      v.pause();
      v.currentTime = start;
      setCurTime(start);
      setPlaying(false);
    }
  };

  const seekTo = (t: number) => {
    const v = videoRef.current;
    const clamped = Math.min(Math.max(0, t), duration || 0);
    if (v) v.currentTime = clamped;
    setCurTime(clamped);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || duration <= 0) return;
    if (v.paused) {
      /* 播放头在选区外（尾部）时，从选区起点开始播 */
      if (v.currentTime < start || v.currentTime >= end) seekTo(start);
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  /* 拖动：手柄上限 2s 夹紧；窗口外不越界 */
  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const handle = (e.target as HTMLElement).closest('[data-handle]')?.getAttribute('data-handle');
    if (handle === 'start' || handle === 'end') {
      dragRef.current = handle;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }
    /* 点空白轴 → 播放头跳转 */
    const r = trackRef.current?.getBoundingClientRect();
    if (!r) return;
    seekTo(((e.clientX - r.left) / r.width) * duration);
  };

  const onTrackMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || duration <= 0) return;
    const r = trackRef.current?.getBoundingClientRect();
    if (!r) return;
    const t = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * duration;
    const cur = rangeRef.current;
    if (dragRef.current === 'start') {
      setStart(Math.min(Math.max(0, t), cur.end - MIN_SEC));
    } else {
      setEnd(Math.max(Math.min(duration, t), cur.start + MIN_SEC));
    }
  };

  const onTrackUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    /* 松手后把播放头对到选区起点，方便立刻预览这一段 */
    seekTo(rangeRef.current.start);
  };

  const doTrim = async () => {
    if (!rangeValid || saving) return;
    setSaving(true);
    setErr('');
    try {
      const fn = trimRef.current ?? ((u: string, s: number, e: number) => api.videoTrim(projectId ?? '', u, s, e));
      const r = await fn(currentUrl, start, end);
      onPick(r.url, r.duration);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '裁剪失败');
    } finally {
      setSaving(false);
    }
  };

  const useWhole = () => {
    if (duration <= 0) return;
    onPick(currentUrl, duration);
    onClose();
  };

  const cur = videos.find((v) => v.url === currentUrl);
  const tooLong = rangeSec > MAX_SEC + 0.05;
  const tooShort = rangeSec < MIN_SEC - 0.05;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        /* [v231] hideClose：本弹窗是全屏 p-0，顶栏里已经自带一个 X（trim-close）。
           不关掉内置的右上角关闭按钮，两个 X 会叠在同一个位置（用户报障）。 */
        hideClose
        className={cn(
          'left-0 top-0 w-screen h-[100dvh] max-w-none max-h-[100dvh] translate-x-0 translate-y-0',
          'rounded-none border-0 p-0 gap-0 flex flex-col overflow-hidden',
        )}
      >
        {/* 顶栏 */}
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
          <Scissors className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium">{title}</span>
          {cur && <span className="truncate text-xs text-muted-foreground">{cur.label}</span>}
          <button
            type="button"
            data-testid="trim-close"
            onClick={onClose}
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* 左侧：可选视频 */}
          <aside data-testid="trim-video-list" className="flex w-48 shrink-0 flex-col border-r border-border">
            <p className="px-3 py-2 text-[11px] text-muted-foreground">{listLabel}</p>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
              {videos.map((v) => {
                const active = v.url === currentUrl;
                return (
                  <button
                    key={v.url}
                    type="button"
                    data-testid={`trim-video-item-${v.label.slice(0, 4)}`}
                    onClick={() => setCurrentUrl(v.url)}
                    className={cn(
                      'block w-full overflow-hidden rounded-lg border-2 text-left transition-colors',
                      active ? 'border-primary' : 'border-transparent hover:border-border',
                    )}
                  >
                    <div className="aspect-video w-full bg-black/40">
                      {v.cover ? (
                        <img src={v.cover} alt={v.label} className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        <video src={v.url} preload="metadata" muted className="h-full w-full object-cover" />
                      )}
                    </div>
                    <span className={cn('block truncate px-1.5 py-1 text-[10px]', active ? 'text-foreground' : 'text-muted-foreground')}>
                      {v.label}
                    </span>
                  </button>
                );
              })}
              {!videos.length && (
                <p className="px-2 py-6 text-center text-[11px] text-muted-foreground">还没有已生成的视频</p>
              )}
            </div>
          </aside>

          {/* 右侧：播放器 + 时间轴 */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 items-center justify-center bg-black/85 p-3">
              {currentUrl ? (
                <video
                  ref={videoRef}
                  data-testid="trim-player"
                  src={currentUrl}
                  className="max-h-full max-w-full"
                  onTimeUpdate={onTimeUpdate}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    const d = el.duration;
                    if (!duration && Number.isFinite(d) && d > 0) {
                      setDuration(d);
                      setEnd(Math.min(d, MAX_SEC));
                    }
                    /* 记录宽高比 → 触发时间轴按等比格宽请求 */
                    if (el.videoWidth > 0 && el.videoHeight > 0) setAspect(el.videoWidth / el.videoHeight);
                  }}
                  onEnded={() => setPlaying(false)}
                  onClick={togglePlay}
                  playsInline
                />
              ) : (
                <p className="text-xs text-muted-foreground">请选择左侧视频</p>
              )}
            </div>

            {/* 播放控制 */}
            <div className="flex h-10 shrink-0 items-center gap-3 border-t border-border px-3">
              <button
                type="button"
                data-testid="trim-play"
                onClick={togglePlay}
                disabled={duration <= 0}
                className="flex h-7 w-7 items-center justify-center rounded-md text-foreground hover:bg-accent disabled:opacity-40"
                aria-label={playing ? '暂停' : '播放'}
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
              <span data-testid="trim-time" className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {fmt(curTime)} / {fmt(duration)}
              </span>
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <span className="ml-auto font-mono text-[11px] tabular-nums">
                选区 {fmt(start)} – {fmt(end)} · {rangeSec.toFixed(1)}s
              </span>
            </div>

            {/* 时间轴：雪碧图 + 选区遮罩 + 双色手柄 + 播放头 */}
            <div className="shrink-0 border-t border-border px-3 pb-3 pt-2">
              <div className="mb-1 flex items-center gap-2">
                <span className="truncate text-[11px] text-muted-foreground">视频轨 · {cur?.label ?? ''}</span>
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {tooLong ? `选区超过 ${MAX_SEC}s，请缩短` : tooShort ? `选区不足 ${MIN_SEC}s` : `最多 ${MAX_SEC}s`}
                </span>
              </div>
              <div
                ref={trackRef}
                data-testid="trim-track"
                onPointerDown={onTrackDown}
                onPointerMove={onTrackMove}
                onPointerUp={onTrackUp}
                onPointerCancel={onTrackUp}
                className="relative h-14 w-full touch-none select-none overflow-hidden rounded-md bg-secondary"
              >
                {spriteUrl && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ backgroundImage: `url(${spriteUrl})`, backgroundSize: '100% 100%' }}
                  />
                )}
                {/* 选区外遮罩 */}
                <div className="pointer-events-none absolute inset-y-0 left-0 bg-black/65" style={{ width: `${pctOf(start)}%` }} />
                <div className="pointer-events-none absolute inset-y-0 right-0 bg-black/65" style={{ width: `${100 - pctOf(end)}%` }} />
                {/* 选区框 */}
                <div
                  className="pointer-events-none absolute inset-y-0 border-y-2 border-primary"
                  style={{ left: `${pctOf(start)}%`, width: `${Math.max(0, pctOf(end) - pctOf(start))}%` }}
                />
                {/* 手柄贴在**轨道内侧**：起点手柄在其右侧、终点手柄在其左侧。
                    若按 `left: pct% - 4px` 居中，pct=100% 时手柄有一半溢出轨道、被 overflow-hidden 裁掉，
                    鼠标就再也按不到它（用户拖到最右后无法往回拖）——v222 边界探针实测踩到。 */}
                {/* 起点手柄（绿） */}
                <div
                  data-handle="start"
                  data-testid="trim-handle-start"
                  className="absolute inset-y-0 z-10 w-2 cursor-ew-resize bg-emerald-500"
                  style={{ left: `${pctOf(start)}%` }}
                >
                  {/* 三角必须**向下**画（border-b）：向上会被 track 的 overflow-hidden 裁没 */}
                  <span className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 border-x-[5px] border-b-[7px] border-x-transparent border-b-emerald-300" />
                </div>
                {/* 终点手柄（红） */}
                <div
                  data-handle="end"
                  data-testid="trim-handle-end"
                  className="absolute inset-y-0 z-10 w-2 cursor-ew-resize bg-red-500"
                  style={{ right: `${100 - pctOf(end)}%` }}
                >
                  <span className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 border-x-[5px] border-b-[7px] border-x-transparent border-b-red-300" />
                </div>
                {/* 播放头 */}
                <div className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-white/90" style={{ left: `${pctOf(curTime)}%` }} />
              </div>

              <div className="mt-2 flex items-center gap-2">
                {err && <span data-testid="trim-error" className="mr-auto truncate text-[11px] text-destructive">{err}</span>}
                {!err && <span className="mr-auto" />}
                <button
                  type="button"
                  data-testid="trim-use-whole"
                  onClick={useWhole}
                  disabled={duration <= 0 || saving}
                  className="rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent disabled:opacity-40"
                >
                  使用整段
                </button>
                <button
                  type="button"
                  data-testid="trim-save"
                  onClick={() => void doTrim()}
                  disabled={!rangeValid || saving || loading}
                  className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:brightness-110 disabled:opacity-40"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
                  保存片段{rangeSec > 0 ? `（${rangeSec.toFixed(1)}s）` : ''}
                </button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
