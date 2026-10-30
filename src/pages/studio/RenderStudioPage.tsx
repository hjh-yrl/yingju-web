/* v59 成片剪辑工作台（升级原 v53 成片工作台，布局对齐用户提供的剪辑台参考图）：
   ┌ 顶部：返回分镜 / 剧集切换 / 混入配音 / 保存时间线 / 组装成片
   ├ 左栏：剧集列表（配音进度）
   ├ 素材栏：本集分镜素材（搜索/缩略图/时长/配音状态，点击加入时间线）
   ├ 中间：预览播放器（拖动播放头预览画面，或点击左侧分镜 / 右侧成片视频）
   ├ 右栏：成片列表（每次组装一条记录：播放/下载/删除，合成中显示进度）
   └ 底部：时间线（工具条：播放/时间码/拆分/左侧移除/右侧移除/删除/缩放/自动吸附/组装成片）
           + 视频轨道（分镜片段）+ 配音轨道（每镜配音块，可静音）
   后端：GET|PUT /projects/{id}/timeline、POST /projects/{id}/render（按时间线裁剪渲染）、
         GET|DELETE /projects/{id}/render-outputs（成片记录）
   说明：拖动播放头/点击素材后，<video> 的 src 变化后统一通过 seekRequest 精确定位（in + offset），
        避免「React 控 src + 命令式赋 src」互相打架导致播放被重置。 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowLeftFromLine, ArrowRightFromLine, AudioLines, CheckCircle2, Download, Film,
  Layers, Loader2, Magnet, Maximize2, Pause, Play, RefreshCw, Save, Scissors, Search,
  Share2, SkipBack, SkipForward, Sparkles, Square, Trash2, Volume2, VolumeX, Wand2, XCircle, ZoomIn,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ShareDialog } from '@/components/studio/ShareDialog';   /* [v274] 成片分享 */
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { api } from '@/services/api';
import { useApp } from '@/contexts/AppContext';
import { cn } from '@/lib/utils';
import { ASPECT_CLASS } from '@/services/constants';
import type { Episode, RenderOutputItem, Shot, TimelineClip } from '@/types';

/** 时间线内部片段（带本地 id 便于选中/删除，提交后端时剥离） */
interface ClipItem extends TimelineClip {
  id: string;
}

const MIN_CLIP_SEC = 0.5;

/* [v284] 合成中轮询档位：进度在走 → 2s；连续无变化 → 5s → 10s 封顶（详见轮询 useEffect 注释） */
const POLL_STEPS = [2000, 5000, 10000];
/* [v59b] 配音参数（与工作流「配音」节点一致：中文音色由后端映射 MiniMax voice_id）
   [v236c] 恢复本地常量：系统音色库已改为「名字 + 参考音频」，服务的是「角色声音」那条链，
   不再持有 TTS voice_id，因此**不能**再拿它当配音音色下拉的数据源。
   这 8 项与后端 VoiceService.VOICE_MAP 一一对应（不一致的名字会被原样透传 → 上游报错/回落默认）。 */
const TTS_VOICES = ['清亮女声', '温柔女声', '御姐音', '磁性男声', '沉稳男声', '青年男声', '少年音', '童声'];
const EMOTIONS = ['平静', '深情', '激动', '悲伤', '喜悦', '严肃'];
const VOICE_PARAM_KEY = 'yingju:voice-params';

const loadVoiceParams = (): { voice: string; emotion: string; speed: number; model: string } => {
  try {
    const raw = localStorage.getItem(VOICE_PARAM_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { voice?: string; emotion?: string; speed?: number; model?: string };
      return {
        voice: p.voice || '磁性男声', emotion: p.emotion || '深情',
        speed: typeof p.speed === 'number' ? p.speed : 1, model: p.model || '',
      };
    }
  } catch { /* ignore */ }
  return { voice: '磁性男声', emotion: '深情', speed: 1, model: '' };
};

const fmtClock = (sec: number): string => {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${p(h)}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
};
const fmtMs = (ms?: number | null): string => {
  if (!ms || ms <= 0) return '—';
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}分${Math.round(s % 60)}秒`;
};

export const RenderStudioPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { projects } = useApp();
  const project = projects.find((p) => p.id === id) ?? null;

  /* ---------- 基础数据 ---------- */
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [loading, setLoading] = useState(true);
  const [episodeNo, setEpisodeNo] = useState<number | null>(
    searchParams.get('ep') ? Number(searchParams.get('ep')) : null);
  const [keyword, setKeyword] = useState('');

  /* ---------- 时间线 ---------- */
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [withVoice, setWithVoice] = useState(true);
  /* [v59i] 合成时是否烧录对白字幕（随时间线一起保存） */
  const [burnSubtitle, setBurnSubtitle] = useState(true);
  const [saved, setSaved] = useState(true);
  const [zoom, setZoom] = useState(28);
  const [autoSnap, setAutoSnap] = useState(true);
  const [playhead, setPlayhead] = useState(0);

  /* ---------- 预览 / 播放 ---------- */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  /** [v59-BugFix] 播放态镜像：一次性 seek 的异步回调需读到"当前"播放态，不能用闭包里的旧值 */
  const playingRef = useRef(false);
  useEffect(() => { playingRef.current = playing; }, [playing]);

  /* [v59j] 可拖拽尺寸：预览框高度 + 时间线高度（持久化，下次进入沿用） */
  const [previewH, setPreviewH] = useState(() => {
    const v = Number(localStorage.getItem('yingju:rs:previewH'));
    return v >= 140 && v <= 620 ? v : 240;
  });
  const [timelineH, setTimelineH] = useState(() => {
    const v = Number(localStorage.getItem('yingju:rs:timelineH'));
    return v >= 110 && v <= 420 ? v : 150;
  });
  /** 通用拖拽：按下记录起点，移动时按方向换算新尺寸并持久化 */
  const startResize = (e: React.MouseEvent, kind: 'preview' | 'timeline') => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startPrev = previewH;
    const startTl = timelineH;
    const onMove = (ev: MouseEvent) => {
      if (kind === 'preview') {
        const next = Math.max(140, Math.min(620, startPrev + (ev.clientY - startY)));
        setPreviewH(next);
        localStorage.setItem('yingju:rs:previewH', String(next));
      } else {
        /* [v59l] 拖动条已挪到轨道下方 → 向下拖 = 变高 */
        const next = Math.max(110, Math.min(420, startTl + (ev.clientY - startY)));
        setTimelineH(next);
        localStorage.setItem('yingju:rs:timelineH', String(next));
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  /* [v59b] 配音参数与忙碌态（工作台内直接给镜头配音，不必跳回工作流「配音」节点） */
  const [voiceParams, setVoiceParams] = useState(loadVoiceParams);
  const [voicing, setVoicing] = useState(false);
  /* [v59p] 可选配音模型（tts），simulated=true 表示该渠道没配 Key（输出静音占位） */
  const [ttsModels, setTtsModels] = useState<{ code: string; name: string; simulated?: boolean }[]>([]);
  const [playIdx, setPlayIdx] = useState(-1);
  const [previewOut, setPreviewOut] = useState<RenderOutputItem | null>(null);
  const [previewShotId, setPreviewShotId] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  /** src 切换完成后的一次性定位请求（精确 seek + 可选自动播放） */
  const [seekRequest, setSeekRequest] = useState<{ src: string; t: number; play: boolean } | null>(null);

  /* ---------- 成片记录 ---------- */
  const [outputs, setOutputs] = useState<RenderOutputItem[]>([]);
  /* [v274] 分享弹窗（项目级：分享后可看全部成片） */
  const [shareOpen, setShareOpen] = useState(false);
  const [assembling, setAssembling] = useState(false);
  const pollRef = useRef<number | null>(null);
  /* [v284] 合成中轮询的自适应档位（见下方 useEffect 注释） */
  const pollStepRef = useRef(0);
  const pollPeriodRef = useRef(0);
  const pollSigRef = useRef('');

  const shotById = useCallback((sid?: string | null) => shots.find((s) => s.id === sid) ?? null, [shots]);

  const epShots = useMemo(() => {
    const ep = episodes.find((e) => e.episodeNo === episodeNo);
    if (!ep) return [] as Shot[];
    const sceneIds = new Set((ep.scenes ?? []).map((sc) => sc.id));
    return shots
      .filter((s) => sceneIds.has(s.sceneId ?? ''))
      .sort((a, b) => (a.sceneNo ?? '').localeCompare(b.sceneNo ?? '') || a.shotNo - b.shotNo);
  }, [episodes, shots, episodeNo]);

  const dialogueCount = useMemo(() => epShots.filter((s) => (s.dialogue ?? '').trim()).length, [epShots]);
  const voicedCount = useMemo(() => epShots.filter((s) => s.voiceUrl).length, [epShots]);

  const filteredShots = useMemo(() => {
    const kw = keyword.trim();
    if (!kw) return epShots;
    return epShots.filter((s) =>
      `SH${s.shotNo} ${s.title ?? ''} ${s.dialogue ?? ''} ${s.visualDescription ?? ''}`.includes(kw));
  }, [epShots, keyword]);

  const clipDur = useCallback((c: ClipItem) => Math.max(MIN_CLIP_SEC, (c.out ?? 0) - (c.in ?? 0)), []);
  const totalDur = useMemo(() => clips.reduce((a, c) => a + clipDur(c), 0), [clips, clipDur]);
  const startOfClip = useCallback((idx: number) => {
    let acc = 0;
    for (let i = 0; i < idx && i < clips.length; i += 1) acc += clipDur(clips[i]);
    return acc;
  }, [clips, clipDur]);
  const locate = useCallback((t: number) => {
    let acc = 0;
    for (let i = 0; i < clips.length; i += 1) {
      const d = clipDur(clips[i]);
      if (t < acc + d || i === clips.length - 1) {
        return { idx: i, offset: Math.max(0, Math.min(d, t - acc)) };
      }
      acc += d;
    }
    return null;
  }, [clips, clipDur]);

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const currentIdx = locate(playhead)?.idx ?? -1;
  const currentClip = currentIdx >= 0 ? clips[currentIdx] : null;
  const currentShot = shotById(currentClip?.shotId);

  /* 播放中 src 跟播放片段走（不跟播放头，避免每帧换源）；暂停时跟预览选中项 */
  const playingShotId = playing && playIdx >= 0 ? clips[playIdx]?.shotId ?? null : null;
  const activeShotId = previewOut ? null : (playingShotId ?? previewShotId ?? currentShot?.id ?? null);
  const activeShot = shotById(activeShotId);
  const previewSrc = previewOut?.url ?? activeShot?.videoUrl ?? '';

  /* ---------- 加载 ---------- */
  const loadBase = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [ep, sh] = await Promise.all([api.projectEpisodes(id), api.projectShots(id)]);
      setEpisodes(ep.episodes ?? []);
      setShots(sh.shots ?? []);
      setEpisodeNo((prev) => prev ?? ep.episodes?.[0]?.episodeNo ?? 0);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载项目数据失败');
    } finally {
      setLoading(false);
    }
    /* [v59p] 配音模型列表（管理员下发的 tts 模型） */
    api.availableModels('tts')
      .then((r) => setTtsModels((r.models ?? []).map((m) => ({
        code: m.code, name: m.name || m.code, simulated: m.simulated,
      }))))
      .catch(() => undefined);
  }, [id]);

  useEffect(() => { void loadBase(); }, [loadBase]);

  const loadOutputs = useCallback(async () => {
    if (!id) return;
    try {
      /* [v59r] 拉全项目的成片记录（含其它集），每张卡带 EP 徽章：支持「全部集数」批量组装后统一查看 */
      const r = await api.renderOutputs(id);
      setOutputs(r.outputs ?? []);
    } catch { /* 静默：轮询失败不打扰 */ }
  }, [id]);

  useEffect(() => { void loadOutputs(); }, [loadOutputs]);

  /* 切换集：重置播放并加载该集时间线 */
  useEffect(() => {
    if (!id || episodeNo == null) return;
    setPlaying(false);
    setPlayIdx(-1);
    setPreviewOut(null);
    setPlayhead(0);
    setSelectedClipId(null);
    let cancelled = false;
    void (async () => {
      try {
        const r = await api.projectTimeline(id, episodeNo);
        if (cancelled) return;
        setClips((r.clips ?? []).map((c, i) => ({
          shotId: c.shotId, in: c.in ?? 0, out: c.out ?? 0, muted: !!c.muted, id: `c${i}-${c.shotId.slice(0, 6)}`,
        })));
        setWithVoice(r.withVoice !== false);
        setBurnSubtitle(r.burnSubtitle !== false);
        setSaved(r.saved);
      } catch (e) {
        if (!cancelled) toast.error(e instanceof Error ? e.message : '读取时间线失败');
      }
    })();
    return () => { cancelled = true; };
  }, [id, episodeNo]);

  /* 合成中轮询成片记录
   * [v284] 由「固定 1500ms 硬轮询」改为自适应退避：
   *   ① 原实现一次合成（本地实测 9~15s）就要打 6~10 次 /render-outputs，长片能打上百次，
   *      而且标签页切到后台仍在打 —— 这部分请求对用户完全不可见，纯浪费；
   *   ② 但直接改成固定 10s 也不对：一次合成总共才 9~15s，固定 10s 会让进度条 0% 直接跳到 100%，
   *      用户看到的是「点了没反应 → 突然完成」，反而像坏了。
   *   所以按「有没有进展」分档：进度在走 → 2s（保住手感）；连续无变化 → 5s → 10s 封顶（省请求）。
   *   10s 是稳态上限而非固定值；任何一次 progress 变化都会立刻回到 2s。 */
  useEffect(() => {
    const stopPoll = () => {
      if (pollRef.current) { window.clearInterval(pollRef.current); pollRef.current = null; }
    };
    const running = outputs.some((o) => o.status === 'rendering');
    if (!running) {
      stopPoll();
      pollStepRef.current = 0;
      pollPeriodRef.current = 0;
      pollSigRef.current = '';
      return;
    }

    /* 进度指纹：只要 id/状态/进度任一变化就算「有进展」→ 档位重置回最快 */
    const sig = outputs.map((o) => `${o.id}:${o.status}:${o.progress ?? -1}`).join('|');
    if (!pollSigRef.current) pollStepRef.current = 0;                      /* 首次进入，从最快档起 */
    else if (pollSigRef.current !== sig) pollStepRef.current = 0;          /* 有进展 */
    else pollStepRef.current = Math.min(pollStepRef.current + 1, POLL_STEPS.length - 1); /* 无进展 → 降档 */
    pollSigRef.current = sig;

    const period = POLL_STEPS[pollStepRef.current];
    /* 档位没变就沿用现有定时器：否则每次 outputs 变化都会重建 interval，轮询节奏会被打乱 */
    if (pollPeriodRef.current === period && pollRef.current) return;
    stopPoll();
    pollPeriodRef.current = period;
    pollRef.current = window.setInterval(() => {
      /* 页面不可见时定时器照跳但不发请求；visibilitychange 回调里会补一次 */
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadOutputs();
    }, period);
    return stopPoll;
  }, [outputs, loadOutputs]);

  /* [v284] 标签页切回前台且仍有合成中任务时，立即补一次（否则最坏要等 10s 才看到变化） */
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden) return;
      if (outputs.some((o) => o.status === 'rendering')) void loadOutputs();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [outputs, loadOutputs]);

  /* src 切换完成后执行一次性 seek（+ 可选播放） */
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !seekRequest) return;
    if (!previewSrc || !previewSrc.endsWith(seekRequest.src)) return;
    const run = () => {
      try { v.currentTime = seekRequest.t; } catch { /* ignore */ }
      /* [v59-BugFix] 只有仍处于播放态才续播（防止晚到的请求把已暂停的视频重新拉起） */
      if (seekRequest.play && playingRef.current) void v.play().catch(() => undefined);
      setSeekRequest(null);
    };
    if (v.readyState >= 1) run();
    else v.addEventListener('loadedmetadata', run, { once: true });
    return () => v.removeEventListener('loadedmetadata', run);
  }, [seekRequest, previewSrc]);

  /* 播放推进到下一段时，请求新源定位并续播 */
  useEffect(() => {
    if (!playing || playIdx < 0) return;
    const clip = clips[playIdx];
    const shot = shotById(clip?.shotId);
    if (!clip || !shot?.videoUrl) return;
    setSeekRequest({ src: shot.videoUrl, t: clip.in ?? 0, play: true });
    setPreviewShotId(null);
    setPreviewOut(null);
  }, [playIdx, playing, clips, shotById]);

  /* ---------- 时间线编辑 ---------- */
  const markDirty = () => setSaved(false);
  const addClip = (shot: Shot) => {
    const dur = Math.max(MIN_CLIP_SEC, shot.durationSec || 5);
    setClips((prev) => [...prev, { id: `c${Date.now()}-${shot.id.slice(0, 6)}`, shotId: shot.id, in: 0, out: dur, muted: false }]);
    markDirty();
    toast.success(`已加入时间线：SH${String(shot.shotNo).padStart(2, '0')}`);
  };
  const fillAll = () => {
    setClips(epShots.map((s, i) => ({
      id: `c${i}-${s.id.slice(0, 6)}`, shotId: s.id, in: 0, out: Math.max(MIN_CLIP_SEC, s.durationSec || 5), muted: false,
    })));
    setSelectedClipId(null);
    setPlayhead(0);
    markDirty();
    toast.success(`已按分镜顺序铺满时间线（${epShots.length} 段）`);
  };
  const removeClip = (clipId: string) => {
    setClips((prev) => prev.filter((c) => c.id !== clipId));
    setSelectedClipId((prev) => (prev === clipId ? null : prev));
    markDirty();
  };
  const moveClip = (clipId: string, dir: -1 | 1) => {
    setClips((prev) => {
      const i = prev.findIndex((c) => c.id === clipId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    markDirty();
  };
  const splitAtPlayhead = () => {
    const clip = selectedClip ?? currentClip;
    if (!clip) { toast.error('请先选中一个片段'); return; }
    const idx = clips.findIndex((c) => c.id === clip.id);
    const local = playhead - startOfClip(idx);
    const d = clipDur(clip);
    if (local < MIN_CLIP_SEC || d - local < MIN_CLIP_SEC) { toast.error(`拆分点需距片段两端至少 ${MIN_CLIP_SEC}s`); return; }
    const cut = (clip.in ?? 0) + local;
    setClips((prev) => {
      const next = [...prev];
      next.splice(idx, 1, { ...clip, out: cut }, { ...clip, id: `c${Date.now()}-b`, in: cut });
      return next;
    });
    markDirty();
    toast.success('已在播放头处拆分');
  };
  const trimLeft = () => {
    const clip = selectedClip ?? currentClip;
    if (!clip) { toast.error('请先选中一个片段'); return; }
    const idx = clips.findIndex((c) => c.id === clip.id);
    const local = playhead - startOfClip(idx);
    const d = clipDur(clip);
    if (local < MIN_CLIP_SEC || d - local < MIN_CLIP_SEC) { toast.error('播放头位置无法左侧移除'); return; }
    const nIn = (clip.in ?? 0) + local;
    setClips((prev) => prev.map((c) => (c.id === clip.id ? { ...c, in: nIn } : c)));
    setPlayhead(startOfClip(idx));
    markDirty();
    toast.success('已移除片段左侧部分');
  };
  const trimRight = () => {
    const clip = selectedClip ?? currentClip;
    if (!clip) { toast.error('请先选中一个片段'); return; }
    const idx = clips.findIndex((c) => c.id === clip.id);
    const local = playhead - startOfClip(idx);
    if (local < MIN_CLIP_SEC || clipDur(clip) - local < MIN_CLIP_SEC) { toast.error('播放头位置无法右侧移除'); return; }
    const nOut = (clip.in ?? 0) + local;
    setClips((prev) => prev.map((c) => (c.id === clip.id ? { ...c, out: nOut } : c)));
    markDirty();
    toast.success('已移除片段右侧部分');
  };
  const toggleMute = (clipId: string) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, muted: !c.muted } : c)));
    markDirty();
  };
  const clearVoice = async (shotId: string) => {
    try {
      const r = await api.updateShot(shotId, { voiceUrl: '', voiceStatus: 'pending' });
      if (r.shot) setShots((prev) => prev.map((s) => (s.id === shotId ? r.shot : s)));
      toast.success('已清除该镜配音（合成时该段无配音）');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '清除配音失败');
    }
  };

  /* ---------------- [v59b] 工作台内配音（单镜 / 补齐本集） ---------------- */

  const reloadShots = async () => {
    if (!id) return;
    try {
      const r = await api.projectShots(id);
      setShots(r.shots ?? []);
    } catch { /* 静默：配音成功后刷新失败不影响主流程 */ }
  };

  /** 配音前先扣积分（node=voice，与工作流「配音」节点一致，1.8x 倍率） */
  const consumeVoice = async (): Promise<boolean> => {
    if (!id) return false;
    try {
      const res = await api.consume({
        nodeId: 'voice', nodeName: '配音生成', providerName: 'MiniMax TTS',
        modelName: 'tts-voice', projectId: id,
      });
      if (!res.success) { toast.error(res.error ?? '积分不足或扣费失败，无法生成配音'); return false; }
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '扣费失败');
      return false;
    }
  };

  /** 更新并持久化配音参数（音色 / 情感 / 语速），下次进入工作台沿用 */
  const patchVoiceParams = (patch: Partial<{ voice: string; emotion: string; speed: number; model: string }>) => {
    setVoiceParams((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(VOICE_PARAM_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  /** 给指定镜头生成配音（shotIds 省略=本集所有「有对白但还没配音」的分镜） */
  const generateVoice = async (shotIds?: string[]) => {
    if (!id) return;
    const targets = shotIds ?? epShots.filter((s) => (s.dialogue ?? '').trim() && !s.voiceUrl).map((s) => s.id);
    if (!targets.length) { toast.info('没有需要配音的镜头（该集有对白的分镜都已配音）'); return; }
    setVoicing(true);
    try {
      if (!(await consumeVoice())) return;
      const res = await api.voiceGenerate(id, targets,
        voiceParams.model || undefined, voiceParams.voice, voiceParams.speed, voiceParams.emotion);
      await reloadShots();
      if (res.success > 0) {
        toast.success(`配音完成：成功 ${res.success} / 失败 ${res.failed}`
          + `（${voiceParams.voice} · ${voiceParams.emotion} · ${voiceParams.speed.toFixed(1)}x）`
          + (res.simulated ? ' · 演示渠道' : ''));
      } else {
        toast.error(res.items.find((i) => i.error)?.error ?? '配音生成失败');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '配音生成失败');
    } finally {
      setVoicing(false);
    }
  };

  const saveTimeline = async (silent = false) => {
    if (!id || episodeNo == null) return false;
    try {
      await api.saveProjectTimeline(id, {
        episodeNo,
        clips: clips.map((c) => ({
          shotId: c.shotId, in: Number((c.in ?? 0).toFixed(3)), out: Number((c.out ?? 0).toFixed(3)), muted: !!c.muted,
        })),
        withVoice,
        burnSubtitle,
      });
      setSaved(true);
      if (!silent) toast.success('时间线已保存');
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存时间线失败');
      return false;
    }
  };

  /* [v59r] 全部集数一键组装：按各集分别提交合成（每集独立成片），用于替代逐集点击 */
  const episodesWithShots = useMemo(() => episodes.filter((ep) => {
    const sids = new Set((ep.scenes ?? []).map((sc) => sc.id));
    return shots.some((sh) => sids.has(sh.sceneId ?? '') && !!sh.videoUrl);
  }), [episodes, shots]);

  const handleAssembleAll = async () => {
    if (!id) return;
    if (!episodesWithShots.length) { toast.error('没有可合成的集（各集都还没有已出片的镜头）'); return; }
    /* 当前集若有未保存的时间线改动，先落库（其它集用各自已保存的时间线，无则按已出片镜头顺序合成） */
    if (!(await saveTimeline(true))) return;
    setAssembling(true);
    let submitted = 0;
    try {
      for (const ep of episodesWithShots) {
        try {
          await api.renderSubmit(id, ep.episodeNo, withVoice, burnSubtitle);
          submitted += 1;
        } catch (e) {
          toast.error(`EP${String(ep.episodeNo).padStart(2, '0')} 提交失败：${e instanceof Error ? e.message : '未知错误'}`);
        }
      }
      if (submitted) toast.info(`已提交 ${submitted} 集合成任务，进度见右侧「成片」列表`);
      void loadOutputs();
    } finally {
      setAssembling(false);
    }
  };

  /* ---------- 组装成片 ---------- */
  const handleAssemble = async () => {
    if (!id || episodeNo == null) return;
    if (!clips.length) { toast.error('时间线为空，请先加入分镜'); return; }
    setAssembling(true);
    try {
      if (!(await saveTimeline(true))) return;
      const r = await api.renderSubmit(id, episodeNo, withVoice, burnSubtitle);
      toast.info(r.message || '已开始组装成片');
      void loadOutputs();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '组装失败');
    } finally {
      setAssembling(false);
    }
  };

  /** [v59i] 按当前时间线导出 SRT 字幕（时间轴 = 片段起点累加，文本取分镜字幕/对白） */
  const exportSrt = () => {
    if (!clips.length) { toast.error('时间线为空，先加入分镜'); return; }
    const ts = (sec: number) => {
      const ms = Math.max(0, Math.round(sec * 1000));
      const p2 = (n: number) => String(n).padStart(2, '0');
      return `${p2(Math.floor(ms / 3600000))}:${p2(Math.floor((ms % 3600000) / 60000))}:`
        + `${p2(Math.floor((ms % 60000) / 1000))},${String(ms % 1000).padStart(3, '0')}`;
    };
    const blocks: string[] = [];
    let acc = 0;
    let no = 1;
    for (const c of clips) {
      const shot = shotById(c.shotId);
      const text = ((shot?.subtitleText || shot?.dialogue || '') as string).trim();
      const dur = clipDur(c);
      if (text) {
        blocks.push(String(no++), `${ts(acc)} --> ${ts(acc + dur)}`, text, '');
      }
      acc += dur;
    }
    if (!blocks.length) { toast.info('时间线上没有可导出的字幕（分镜均无对白）'); return; }
    const blob = new Blob([blocks.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project?.name ?? 'yingju'}_EP${episodeNo ?? ''}_字幕.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`已导出 ${no - 1} 条字幕（SRT）`);
  };

  const deleteOutput = async (outputId: string) => {
    if (!id) return;
    try {
      await api.deleteRenderOutput(id, outputId);
      setOutputs((prev) => prev.filter((o) => o.id !== outputId));
      if (previewOut?.id === outputId) setPreviewOut(null);
      toast.success('已删除成片记录');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    }
  };

  /* ---------- 播放 / 定位 ---------- */
  const stopPlay = () => {
    playingRef.current = false;
    setPlaying(false);
    /* [v59-BugFix] 必须清掉在途的一次性定位请求：片段切换时排队的 seekRequest{play:true}
       可能在用户点击暂停之后才被应用，导致「暂停后又自己播起来」 */
    setSeekRequest(null);
    videoRef.current?.pause();
    /* [v59t] 预览播放时配音是同步播的，暂停要一起停 */
    audioRef.current?.pause();
  };

  const startPlay = () => {
    if (!clips.length) { toast.error('时间线为空，先加入分镜'); return; }
    const loc = locate(playhead);
    let idx = loc?.idx ?? 0;
    /* 跳到下一个有视频的片段 */
    while (idx < clips.length && !shotById(clips[idx].shotId)?.videoUrl) idx += 1;
    if (idx >= clips.length) { toast.error('时间线中没有可播放的视频片段'); return; }
    const start = startOfClip(idx);
    if (idx !== (loc?.idx ?? -1)) setPlayhead(start);
    setPreviewOut(null);
    setPreviewShotId(null);
    setPlayIdx(idx);
    playingRef.current = true;
    setPlaying(true);
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || playIdx < 0) return;
    const clip = clips[playIdx];
    if (!clip) return;
    setPlayhead(Math.max(0, startOfClip(playIdx) + (v.currentTime - (clip.in ?? 0))));
    if (v.currentTime >= (clip.out ?? 0) - 0.05) {
      if (playIdx + 1 < clips.length) setPlayIdx(playIdx + 1);
      else stopPlay();
    }
  };

  /** [v59-BugFix] 某段自然播完：还有下一段就续播，最后一段才停。
      （原实现直接 stopPlay，导致"播完第一段就断"，需要再点一次播放；out 被裁剪的段由 onTimeUpdate 兜底） */
  const onClipEnded = () => {
    if (playIdx >= 0 && playIdx + 1 < clips.length) {
      setPlayIdx(playIdx + 1);
    } else {
      stopPlay();
    }
  };

  const jumpClip = (dir: -1 | 1) => {
    if (!clips.length) return;
    const idx = Math.max(0, Math.min(clips.length - 1, (currentIdx < 0 ? 0 : currentIdx) + dir));
    stopPlay();
    setPreviewOut(null);
    setPlayhead(startOfClip(idx));
    setPreviewShotId(clips[idx].shotId);
    const shot = shotById(clips[idx].shotId);
    if (shot?.videoUrl) setSeekRequest({ src: shot.videoUrl, t: clips[idx].in ?? 0, play: false });
  };

  /** 吸附到片段边界（仅在"松手/单击"时用，拖动过程不吸附，避免播放头乱跳） */
  const snapTime = useCallback((t: number) => {
    const snapSec = 6 / zoom;
    let best = t;
    let bestDist = snapSec;
    let acc = 0;
    for (const c of clips) {
      for (const edge of [acc, acc + clipDur(c)]) {
        const dist = Math.abs(edge - t);
        if (dist <= bestDist) { bestDist = dist; best = edge; }
      }
      acc += clipDur(c);
    }
    return best;
  }, [clips, clipDur, zoom]);

  /**
   * 移动播放头。
   * - 拖动过程中：只更新播放头（rAF 节流、不吸附、不换源），保证手感稳定
   * - 松手/单击：吸附到片段边界，并把预览定位到该帧（一次性 seek）
   */
  const applyPlayhead = (clientX: number, rect: DOMRect, opts: { snap: boolean; seek: boolean }) => {
    const raw = (clientX - rect.left) / zoom;
    const target = opts.snap ? snapTime(Math.max(0, Math.min(totalDur, raw))) : Math.max(0, Math.min(totalDur, raw));
    setPlayhead(target);
    const loc = locate(target);
    if (!loc) return;
    const clip = clips[loc.idx];
    if (!clip) return;
    setPreviewShotId(clip.shotId);
    if (opts.seek) {
      const shot = shotById(clip.shotId);
      if (shot?.videoUrl) setSeekRequest({ src: shot.videoUrl, t: (clip.in ?? 0) + loc.offset, play: false });
    }
  };

  const lastXRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const onTrackDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    draggingRef.current = true;
    lastXRef.current = e.clientX;
    stopPlay();
    setPreviewOut(null);
    applyPlayhead(e.clientX, rect, { snap: false, seek: false });
  };
  const onTrackMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    lastXRef.current = e.clientX;
    if (rafRef.current != null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const rect = trackRef.current?.getBoundingClientRect();
      if (rect) applyPlayhead(lastXRef.current, rect, { snap: false, seek: false });
    });
  };
  useEffect(() => {
    const up = () => {
      if (rafRef.current != null) { window.cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const rect = trackRef.current?.getBoundingClientRect();
      if (rect) applyPlayhead(lastXRef.current, rect, { snap: autoSnap, seek: true });
    };
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  });

  /* 配音试听 */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [voicePlaying, setVoicePlaying] = useState(false);
  const audioSrc = activeShot?.voiceUrl ?? '';
  useEffect(() => { setVoicePlaying(false); }, [audioSrc]);

  /**
   * [v59t] 预览播放时**同步播放配音**：正在播的片段若有配音（且未被静音、且顶部「混入配音」开着），
   * 与画面一起出声；片段切换即重头播放；暂停/停止一起停（试听按钮不受影响）。
   */
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const clip = playIdx >= 0 ? clips[playIdx] : null;
    const shot = clip ? shotById(clip.shotId) : null;
    const canPlay = playing && withVoice && !!clip && !clip.muted && !!shot?.voiceUrl;
    if (canPlay) {
      try { a.currentTime = 0; } catch { /* ignore */ }
      void a.play().catch(() => undefined);
    } else {
      a.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playIdx, playing, withVoice, clips]);

  if (!project) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">正在加载项目…</p>
      </div>
    );
  }

  const curEp = episodes.find((e) => e.episodeNo === episodeNo);
  const selShot = shotById(selectedClip?.shotId);

  return (
    /* [V14b] 高度锁死到视口（顶栏 4rem，与右侧「任务列表」卡同口径：它也是 h-[calc(100vh-var(--app-header-h,4rem))]）
       → 页面级不再出现滚动条；滚动只发生在左侧分镜块、中间大块、成片块内部。
       口径对齐「分镜管理」页的 lg:h-[calc(100vh-var(--app-header-h,4rem))] + lg:overflow-hidden */
    <div className="flex h-full min-h-0 flex-col bg-background lg:h-[calc(100vh-var(--app-header-h,4rem))] lg:overflow-hidden">
      {/* ===== 顶部条 ===== */}
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button asChild variant="outline" size="sm" className="h-8">
          <Link to={`/project/${project.id}/storyboard-management`}>
            <ArrowLeft className="mr-1 h-3.5 w-3.5" />返回分镜
          </Link>
        </Button>
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <Film className="h-4 w-4 text-primary" />成片剪辑工作台
        </span>
        {/* [v59k] 剧集改下拉切换（不再单独占一列） */}
        <Select value={episodeNo == null ? '' : String(episodeNo)}
          onValueChange={(v) => setEpisodeNo(Number(v))}>
          <SelectTrigger className="h-8 w-[260px] text-xs" data-testid="episode-select">
            <SelectValue placeholder="选择剧集" />
          </SelectTrigger>
          <SelectContent>
            {episodes.map((ep) => {
              const sids = new Set((ep.scenes ?? []).map((sc) => sc.id));
              const list = shots.filter((sh) => sids.has(sh.sceneId ?? ''));
              const voiced = list.filter((sh) => sh.voiceUrl).length;
              const withDialogue = list.filter((sh) => (sh.dialogue ?? '').trim()).length;
              return (
                <SelectItem key={ep.id} value={String(ep.episodeNo)}>
                  {`EP${String(ep.episodeNo).padStart(2, '0')} ${ep.title || '未命名'} · ${list.length} 镜 · 配音 ${voiced}/${withDialogue}`}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        <Badge variant="outline" className="text-[11px]">{clips.length} 段 · {fmtClock(totalDur)}</Badge>
        <Badge variant="outline" className="text-[11px]">配音 {voicedCount}/{dialogueCount}</Badge>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="合成时混入配音音轨；预览播放时也同步播放配音">
            <Switch checked={withVoice} onCheckedChange={(v) => { setWithVoice(v); markDirty(); }} />
            混入配音
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Switch checked={burnSubtitle} onCheckedChange={(v) => { setBurnSubtitle(v); markDirty(); }} />
            烧录字幕
          </label>
          <Button variant="outline" size="sm" className="h-8" disabled={saved || !clips.length} onClick={() => void saveTimeline()}>
            <Save className="mr-1 h-3.5 w-3.5" />{saved ? '已保存' : '保存时间线'}
          </Button>
          <Button variant="outline" size="sm" className="h-8" disabled={assembling} onClick={() => void handleAssembleAll()}
            title="按各集分别合成（每集独立成片），当前集使用本页时间线">
            <Layers className="mr-1 h-3.5 w-3.5" />全部集数
            {episodesWithShots.length ? `（${episodesWithShots.length}）` : ''}
          </Button>
          <Button size="sm" className="h-8" disabled={assembling || !clips.length} onClick={() => void handleAssemble()}>
            {assembling ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}
            组装成片
          </Button>
        </div>
      </header>

      {/* [V14] 左中右三大块：左=分镜列表圆角块、中=预览/成片/时间线圆角块、右=全局任务列表（在 UserLayout 内，未改动）。
          外层加内边距与块间距，取消原来的通栏 border-r/border-l，风格对齐「分镜管理」页卡片布局
          [V14b] xl 下内边距收成 p-3，与右侧「任务列表」卡（TaskCenterSidebar 自带 p-3）口径一致
          → 左/中/右三块顶边(76)与底边(788)完全齐平 */}
      <div className="flex min-h-0 flex-1 gap-4 overflow-hidden p-4 xl:p-3">
        {/* ===== 左块：素材栏 · 分镜（圆角卡片，对齐分镜管理左导航块）===== */}
        <section className="flex h-full min-h-0 w-56 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card">
          {/* [V14] 块头对齐「分镜管理」左导航块头：图标 + 标题 + 数字徽标 */}
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
            <Layers className="h-4 w-4 shrink-0 text-primary" />
            <span className="text-sm font-semibold">分镜素材</span>
            <Badge variant="secondary" className="ml-auto h-5 shrink-0 px-1.5 text-xs">{filteredShots.length}</Badge>
            <Button variant="ghost" size="sm" className="h-6 shrink-0 px-1.5 text-[10px]" onClick={fillAll} title="按分镜顺序铺满时间线">
              <Wand2 className="mr-1 h-3 w-3" />一键铺满
            </Button>
          </div>
          <div className="relative border-b border-border p-1.5">
            <Search className="absolute left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
            <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索分镜 / 对白" className="h-7 pl-7 text-xs" />
          </div>
          <div data-testid="shot-list" className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-1.5">
            {loading ? (
              <p className="py-6 text-center text-[11px] text-muted-foreground">加载中…</p>
            ) : !filteredShots.length ? (
              <p className="py-6 text-center text-[11px] text-muted-foreground">该集暂无分镜</p>
            ) : filteredShots.map((s) => {
              const inTimeline = clips.some((c) => c.shotId === s.id);
              const hasVideo = !!s.videoUrl;
              return (
                <div key={s.id} role="button" tabIndex={0}
                  onClick={() => { stopPlay(); setPreviewOut(null); setPreviewShotId(s.id); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stopPlay(); setPreviewOut(null); setPreviewShotId(s.id); } }}
                  data-testid={`shot-card-${s.id}`}
                  title="点击卡片切换预览"
                  className={cn('cursor-pointer rounded border p-1.5 transition-colors',
                    activeShotId === s.id ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-primary/50')}>
                  <div className="flex gap-1.5">
                    <div className={cn('w-14 shrink-0 overflow-hidden rounded bg-muted', ASPECT_CLASS[project.aspectRatio ?? '9:16'] ?? 'aspect-[9/16]')}>
                      {hasVideo ? (
                        <video src={s.videoUrl} preload="metadata" muted className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted-foreground"><Film className="h-3.5 w-3.5" /></div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-[11px] font-bold">SH{String(s.shotNo).padStart(2, '0')}</span>
                        <span className="text-[10px] text-muted-foreground">{s.durationSec ?? 5}s</span>
                        {s.voiceUrl
                          ? <Volume2 className="h-3 w-3 text-success" />
                          : (s.dialogue ? <AudioLines className="h-3 w-3 text-muted-foreground" /> : null)}
                      </div>
                      <p className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                        {s.dialogue || s.title || s.visualDescription || '—'}
                      </p>
                      <div className="mt-1 flex items-center">
                        <button type="button" disabled={!hasVideo}
                          onClick={(e) => { e.stopPropagation(); addClip(s); }}
                          title={inTimeline ? '再加一段到时间线' : '加入时间线'}
                          className={cn('whitespace-nowrap rounded px-1.5 py-0.5 text-[10px]',
                            hasVideo ? 'text-primary hover:bg-primary/10' : 'cursor-not-allowed text-muted-foreground/50')}>
                          {inTimeline ? '+ 再加一段' : '+ 加入时间线'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ===== 中块：预览 + 成片 + 时间线（圆角卡片，对齐分镜视频制作面板）
             [V14b] overflow-y-auto：窗口不够高时**在中块内部出滚动条**（不再把「镜头详情」压成一条缝，
             也不会把滚动条甩到页面最右侧），页面级始终无滚动条 ===== */}
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain rounded-xl border border-border bg-card shadow-card">
          <div className="flex min-h-0 shrink-0 items-start">
        <main className="flex min-w-0 flex-1 flex-col">
          {/* [V14] 块头尽量与左侧「分镜素材」块头等高（py-2.5），三块头顶边视觉齐平 */}
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
            <span className="text-sm font-semibold">预览</span>
            <span data-testid="preview-label" className="truncate text-[11px] text-muted-foreground">
              {previewOut ? `成片 · ${previewOut.createdAt ?? ''}`
                : activeShot ? `SH${String(activeShot.shotNo).padStart(2, '0')} · ${activeShot.title || activeShot.shotSize || ''}`
                  : '拖动播放头预览画面，或点击左侧分镜 / 右侧成片视频'}
            </span>
            <button type="button" className="ml-auto rounded p-1 hover:bg-muted" title="全屏预览" onClick={() => setFullscreen(true)}>
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex shrink-0 justify-center bg-muted/20 px-4 pb-2 pt-3">
            <div style={{ height: previewH }}
              className={cn('group relative overflow-hidden rounded-xl border border-border bg-black shadow-sm',
                ASPECT_CLASS[project.aspectRatio ?? '9:16'] ?? 'aspect-[9/16]')}>
              {/* 右下角：拖动改变预览大小 */}
              <span role="presentation" title="拖动调整预览大小"
                onMouseDown={(e) => startResize(e, 'preview')}
                data-testid="preview-resize"
                className="absolute bottom-0 right-0 z-10 h-4 w-4 cursor-nwse-resize rounded-tl bg-primary/70 opacity-0 transition-opacity group-hover:opacity-100" />
              {previewSrc ? (
                <video ref={videoRef} src={previewSrc} playsInline data-testid="timeline-preview"
                  onTimeUpdate={onTimeUpdate} onEnded={onClipEnded} className="h-full w-full object-contain" />
              ) : (
                <div className="flex h-full min-h-48 w-full flex-col items-center justify-center gap-2 text-muted-foreground">
                  <Film className="h-8 w-8" />
                  <p className="text-xs">暂无预览内容</p>
                </div>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-y border-border px-3 py-1.5">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => jumpClip(-1)} title="上一段">
              <SkipBack className="h-3.5 w-3.5" />
            </Button>
            <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => (playing ? stopPlay() : startPlay())}
              title="播放/暂停" aria-pressed={playing} data-testid="play-toggle">
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => jumpClip(1)} title="下一段">
              <SkipForward className="h-3.5 w-3.5" />
            </Button>
            <span data-testid="timeline-clock" className="font-mono text-[11px] text-muted-foreground">{fmtClock(playhead)} / {fmtClock(totalDur)}</span>
            {audioSrc ? (
              <>
                <audio ref={audioRef} src={audioSrc} onPlay={() => setVoicePlaying(true)}
                  onPause={() => setVoicePlaying(false)} onEnded={() => setVoicePlaying(false)} className="hidden" />
                <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => {
                  const a = audioRef.current;
                  if (!a) return;
                  if (voicePlaying) a.pause(); else void a.play().catch(() => undefined);
                }}>
                  <Volume2 className="mr-1 h-3.5 w-3.5" />{voicePlaying ? '配音播放中' : '试听该镜配音'}
                </Button>
              </>
            ) : null}

            {/* [v59k] 配音按钮：就在「试听该镜配音」旁边，点开选音色/情感/语速并生成 */}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 text-[11px]" data-testid="voice-panel-trigger">
                  <AudioLines className="mr-1 h-3.5 w-3.5" />配音
                  <span className="ml-1 text-muted-foreground">{voiceParams.voice}·{voiceParams.speed.toFixed(1)}x</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72 space-y-3 p-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold">配音参数</p>
                  <p className="text-[10px] text-muted-foreground">中文音色名由后端映射 MiniMax voice_id；参数自动记忆</p>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">配音模型</p>
                  <Select value={voiceParams.model || '__default__'}
                    onValueChange={(v) => patchVoiceParams({ model: v === '__default__' ? '' : v })}>
                    <SelectTrigger className="h-8 text-xs" data-testid="voice-model"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__default__">系统默认（第一个可用 TTS）</SelectItem>
                      {ttsModels.map((m) => (
                        <SelectItem key={m.code} value={m.code}>
                          {m.name}{m.simulated ? '（演示·无 Key）' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {ttsModels.length === 0 ? (
                    <p className="text-[10px] text-amber-600 dark:text-amber-400">
                      暂无可用 TTS 模型：请在「模型配置」里新增 tts 模型并给语音供应商配置 API Key
                    </p>
                  ) : ttsModels.every((m) => m.simulated) ? (
                    <p className="text-[10px] text-amber-600 dark:text-amber-400">
                      当前 TTS 模型均为演示渠道（未配置 Key），生成的是静音占位音频；
                      请到 <Link to="/models" className="underline">模型配置</Link> 为语音供应商填 Key，或新增 OpenAI 兼容 / MiniMax 语音通道
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">音色</p>
                  <Select value={voiceParams.voice} onValueChange={(v) => patchVoiceParams({ voice: v })}>
                    <SelectTrigger className="h-8 text-xs" data-testid="voice-select"><SelectValue /></SelectTrigger>
                    <SelectContent>{TTS_VOICES.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">情感</p>
                  <Select value={voiceParams.emotion} onValueChange={(v) => patchVoiceParams({ emotion: v })}>
                    <SelectTrigger className="h-8 text-xs" data-testid="emotion-select"><SelectValue /></SelectTrigger>
                    <SelectContent>{EMOTIONS.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">语速（{voiceParams.speed.toFixed(1)}x）</p>
                  <span data-testid="voice-speed" className="inline-flex w-full">
                    <Slider value={[voiceParams.speed]} min={0.5} max={2} step={0.1}
                      onValueChange={([v]) => patchVoiceParams({ speed: v })} className="w-full" />
                  </span>
                </div>
                {activeShot ? (
                  <p className="rounded bg-muted/50 px-2 py-1 text-[10px] text-muted-foreground">
                    当前镜头 SH{String(activeShot.shotNo).padStart(2, '0')}：
                    {activeShot.voiceUrl
                      ? `已有配音（${activeShot.ttsVoice || '—'}${activeShot.voiceEmotion ? ' · ' + activeShot.voiceEmotion : ''}）`
                      : '暂无配音'}
                  </p>
                ) : null}
                <div className="flex flex-col gap-1.5">
                  <Button size="sm" className="h-8 text-xs" data-testid="voice-one" disabled={voicing || !activeShot}
                    onClick={() => activeShot && void generateVoice([activeShot.id])}>
                    {voicing ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <AudioLines className="mr-1 h-3.5 w-3.5" />}
                    {activeShot?.voiceUrl ? '重配该镜配音' : '为该镜配音'}
                  </Button>
                  <Button variant="outline" size="sm" className="h-8 text-xs" data-testid="voice-batch"
                    disabled={voicing} onClick={() => void generateVoice()}>
                    补齐本集未配音镜头
                  </Button>
                  <p className="text-[10px] text-muted-foreground">计费按配音节点（1.8x），生成后自动刷新音轨</p>
                </div>
              </PopoverContent>
            </Popover>
          </div>

        </main>

        {/* ===== 右区：成片（中块内，圆角内嵌）===== */}
        <aside className="hidden h-[42vh] w-64 shrink-0 flex-col border-l border-border xl:flex">
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
            <span className="text-sm font-semibold">成片</span>
            <Badge variant="secondary" className="ml-auto h-5 shrink-0 px-1.5 text-xs">{outputs.length}</Badge>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              data-testid="share-open"
              onClick={() => setShareOpen(true)}
              title="分享成片（生成公开链接，对方免登录可播放/下载）"
            >
              <Share2 className="h-3 w-3" />
            </Button>
            <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => void loadOutputs()} title="刷新成片列表">
              <RefreshCw className="h-3 w-3" />
            </Button>
          </div>
          {/* 本集概览 + 快捷动作（填充右栏，避免大片空白） */}
          <div className="space-y-1.5 border-b border-border p-2">
            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
              <span>片段 {clips.length} 段</span>
              <span>总时长 {fmtClock(totalDur)}</span>
              <span>配音 {voicedCount}/{dialogueCount}</span>
              <span>{burnSubtitle ? '烧录字幕' : '不烧字幕'}</span>
              <span>{withVoice ? '含配音音轨' : '无配音音轨'}</span>
              <span>{saved ? '时间线已存' : '有未保存改动'}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button size="sm" className="h-7 flex-1 text-[11px]" disabled={assembling || !clips.length}
                onClick={() => void handleAssemble()}>
                {assembling ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
                组装成片
              </Button>
              <Button variant="outline" size="sm" className="h-7 text-[11px]" disabled={!clips.length}
                onClick={exportSrt} data-testid="export-srt">
                <Download className="mr-1 h-3 w-3" />SRT
              </Button>
            </div>
          </div>
          <div data-testid="output-list" className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-1.5">
            {!outputs.length ? (
              <p className="py-6 text-center text-[11px] text-muted-foreground">暂无成片，点右上「组装成片」</p>
            ) : outputs.map((o) => (
              <div key={o.id} className="rounded border border-border p-2">
                <div className="flex items-center gap-1">
                  <Badge variant="outline" className="text-[10px]">EP{String(o.episodeNo).padStart(2, '0')}</Badge>
                  <Badge variant={o.status === 'done' ? 'secondary' : o.status === 'failed' ? 'destructive' : 'outline'} className="text-[10px]">
                    {o.status === 'done' ? '已完成' : o.status === 'failed' ? '失败' : '合成中'}
                  </Badge>
                  <span className="ml-auto text-[10px] text-muted-foreground">{o.createdAt ?? ''}</span>
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {o.clipCount ?? 0} 段 · {fmtMs(o.durationMs)} · {o.withVoice ? '含配音' : '无配音'}
                </p>
                {o.status === 'rendering' ? (
                  <div className="mt-1.5 space-y-1">
                    <Progress value={o.progress ?? 0} className="h-1" />
                    <p className="text-[10px] text-muted-foreground">{o.progress ?? 0}%</p>
                  </div>
                ) : null}
                {o.status === 'failed' && o.error ? <p className="mt-1 break-all text-[10px] text-destructive">{o.error}</p> : null}
                <div className="mt-1.5 flex items-center gap-1">
                  <button type="button" disabled={o.status !== 'done' || !o.url}
                    onClick={() => { stopPlay(); setPreviewShotId(null); setPreviewOut(o); }}
                    className={cn('rounded px-1.5 py-0.5 text-[10px]',
                      o.status === 'done' && o.url ? 'text-primary hover:bg-primary/10' : 'cursor-not-allowed text-muted-foreground/50')}>
                    播放
                  </button>
                  {o.url ? (
                    <a href={o.url} download className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground">
                      <Download className="mr-0.5 inline h-3 w-3" />下载
                    </a>
                  ) : null}
                  <button type="button" disabled={o.status === 'rendering'} onClick={() => void deleteOutput(o.id)}
                    className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-destructive hover:bg-destructive/10 disabled:cursor-not-allowed disabled:text-muted-foreground/50">
                    <Trash2 className="mr-0.5 inline h-3 w-3" />删除
                  </button>
                </div>
              </div>
            ))}
          </div>
          </aside>
          </div>

          {/* [v59m] 时间线：工具栏在视频轨道上方；轨道横跨到最右（延伸到成片区） */}
          <div className="flex shrink-0 flex-col border-t border-border bg-card/40">
          {/* [v59k] 时间线工具条：从页面最底部移入「中栏 + 右栏」下方的合并区；
              去掉与上方播放控制条重复的播放/时间码，整体居中、更紧凑 */}
          <div className="flex flex-wrap items-center justify-center gap-1 border-b border-border px-2 py-[3px]">
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={splitAtPlayhead} title="在播放头处拆分选中片段">
              <Scissors className="mr-1 h-3 w-3" />拆分
            </Button>
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={trimLeft} title="移除播放头之前的部分（改片段入点）">
              <ArrowLeftFromLine className="mr-1 h-3 w-3" />左侧移除
            </Button>
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={trimRight} title="移除播放头之后的部分（改片段出点）">
              <ArrowRightFromLine className="mr-1 h-3 w-3" />右侧移除
            </Button>
            <Button variant="ghost" size="sm" className="h-6 text-[11px] text-destructive hover:text-destructive"
              disabled={!selectedClip} onClick={() => selectedClip && removeClip(selectedClip.id)}>
              <Trash2 className="mr-1 h-3 w-3" />删除
            </Button>
            <span className="mx-1 h-4 w-px bg-border" />
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" disabled={!selectedClip}
              onClick={() => selectedClip && moveClip(selectedClip.id, -1)}>← 左移</Button>
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" disabled={!selectedClip}
              onClick={() => selectedClip && moveClip(selectedClip.id, 1)}>右移 →</Button>
            <span className="mx-1 h-4 w-px bg-border" />
            <span data-testid="zoom-slider" className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <ZoomIn className="h-3 w-3" />
              <Slider value={[zoom]} min={10} max={140} step={2} onValueChange={([v]) => setZoom(v)} className="w-20" />
            </span>
            <Button variant={autoSnap ? 'secondary' : 'ghost'} size="sm" className="h-6 text-[11px]" onClick={() => setAutoSnap((v) => !v)}
              title="拖动播放头时吸附到片段边界">
              <Magnet className="mr-1 h-3 w-3" />自动吸附{autoSnap ? '开' : '关'}
            </Button>
            <span className="mx-1 h-4 w-px bg-border" />
            <Button size="sm" className="h-6 text-[11px]" disabled={assembling || !clips.length} onClick={() => void handleAssemble()}>
              {assembling ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}组装成片
            </Button>
          </div>
        <div data-testid="timeline-tracks" className="flex" style={{ height: timelineH }}>
          <div className="w-48 shrink-0 border-r border-border bg-card/60 text-[10px] text-muted-foreground">
            <div className="flex h-6 items-center px-3 font-semibold">视频轨道</div>
            <div className="flex-1 border-t border-border/60 px-3 pt-1" style={{ height: Math.max(40, timelineH - 78) }}>
              <p className="truncate">
                {currentClip && currentShot
                  ? `SH${String(currentShot.shotNo).padStart(2, '0')} · ${clipDur(currentClip).toFixed(1)}s`
                  : '—'}
              </p>
              {selectedClip ? <p className="truncate text-primary">已选第 {clips.findIndex((c) => c.id === selectedClip.id) + 1} 段</p> : null}
            </div>
            <div className="flex h-6 items-center px-3 font-semibold">配音轨道</div>
            <div className="h-7 border-t border-border/60 px-3 pt-1">
              <p className="truncate">配音 {voicedCount} 段</p>
            </div>
          </div>

          <div className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
            <div ref={trackRef} className="relative h-full cursor-crosshair select-none"
              style={{ width: Math.max(totalDur * zoom + 40, 200) }}
              onMouseDown={onTrackDown} onMouseMove={onTrackMove}>
              <div className="relative border-b border-border/60" style={{ height: Math.max(40, timelineH - 78) }}>
                {clips.map((c, i) => {
                  const s = shotById(c.shotId);
                  const left = startOfClip(i) * zoom;
                  const w = Math.max(18, clipDur(c) * zoom - 1);
                  const active = c.id === selectedClipId;
                  return (
                    <button key={c.id} type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedClipId(c.id);
                        stopPlay();
                        setPreviewOut(null);
                        setPreviewShotId(c.shotId);
                        setPlayhead(startOfClip(i));
                        if (s?.videoUrl) setSeekRequest({ src: s.videoUrl, t: c.in ?? 0, play: false });
                      }}
                      title={`SH${String(s?.shotNo ?? 0).padStart(2, '0')} · ${clipDur(c).toFixed(1)}s${c.muted ? ' · 配音静音' : ''}`}
                      className={cn('absolute top-1 overflow-hidden rounded border text-left transition-colors',
                        active ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-primary/60',
                        'bg-gradient-to-b from-primary/25 to-primary/5')}
                      style={{ left, width: w, height: Math.max(38, timelineH - 78 - 8) }}>
                      <span className="block truncate px-1 pt-0.5 font-mono text-[10px] font-bold text-foreground">
                        SH{String(s?.shotNo ?? 0).padStart(2, '0')}
                      </span>
                      <span className="block truncate px-1 text-[9px] text-muted-foreground">{clipDur(c).toFixed(1)}s</span>
                      {s?.voiceUrl && !c.muted ? <Volume2 className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 text-success" /> : null}
                    </button>
                  );
                })}
                {!clips.length ? (
                  <p className="flex h-full items-center justify-center text-[11px] text-muted-foreground">
                    时间线为空：点左侧分镜「加入时间线」，或用「一键铺满」
                  </p>
                ) : null}
              </div>
              <div className="relative h-7">
                {clips.map((c, i) => {
                  const s = shotById(c.shotId);
                  if (!s?.voiceUrl) return null;
                  const left = startOfClip(i) * zoom;
                  const w = Math.max(18, clipDur(c) * zoom - 1);
                  return (
                    <button key={`v-${c.id}`} type="button"
                      onClick={(e) => { e.stopPropagation(); toggleMute(c.id); }}
                      title={c.muted ? '点击恢复该段配音' : '点击静音该段配音（合成时不含此段配音）'}
                      className={cn('absolute top-1 flex h-5 items-center gap-1 overflow-hidden rounded px-1 text-[9px]',
                        c.muted ? 'border border-dashed border-border bg-muted text-muted-foreground' : 'border border-success/40 bg-success/15 text-success')}
                      style={{ left, width: w }}>
                      {c.muted ? <VolumeX className="h-2.5 w-2.5 shrink-0" /> : <AudioLines className="h-2.5 w-2.5 shrink-0" />}
                      <span className="truncate">{c.muted ? '静音' : '配音'}</span>
                    </button>
                  );
                })}
              </div>
              <div className="pointer-events-none absolute top-0 h-full w-px bg-primary" style={{ left: playhead * zoom }}>
                <span className="absolute -left-[7px] top-0 h-2.5 w-3.5 rounded-sm bg-primary" />
              </div>
            </div>
          </div>
        </div>
        {/* 拖动这条横条调整时间线高度（在轨道下方，向下拖变高） */}
        <div role="presentation" title="拖动调整时间线高度" data-testid="timeline-resize"
          onMouseDown={(e) => startResize(e, 'timeline')}
          className="flex h-2 cursor-row-resize items-center justify-center bg-border/60 hover:bg-primary/40">
          <span className="h-0.5 w-10 rounded-full bg-muted-foreground/60" />
        </div>
          </div>

          {/* 中栏下方：当前镜头/配音操作
              [V14b] 原 min-h-0 + flex-1 在窗口不够高时会被压成一条缝（实测只剩 58px），
              改为 min-h-[180px] + flex-1：空间富余时填满，空间不足时撑出中块的滚动条 */}
          <div className="min-h-[180px] flex-1 space-y-2 overflow-y-auto p-3">
            <div className="rounded-lg border border-border bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="text-[10px]">
                  {activeShot ? `SH${String(activeShot.shotNo).padStart(2, '0')}` : '未选中镜头'}
                </Badge>
                <span className="truncate text-xs font-medium">{activeShot?.title || activeShot?.visualDescription || '—'}</span>
                {activeShot ? (
                  <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                    {activeShot.durationSec ?? 5}s · {activeShot.shotSize || '—'} · {activeShot.cameraMovement || '—'}
                  </span>
                ) : null}
              </div>
              {activeShot ? (
                <>
                  <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                    {activeShot.visualDescription || '暂无画面描述'}
                  </p>
                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed">
                    <span className="text-muted-foreground">对白：</span>
                    {activeShot.dialogue || '（无对白）'}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  点击左侧分镜卡片或拖动播放头，切换到该镜头
                </p>
              )}
            </div>

          </div>

        </div>
      </div>



      {/* 选中片段操作条 */}
      {selectedClip ? (
        <div className="pointer-events-none fixed bottom-2 left-1/2 z-30 -translate-x-1/2">
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 shadow-lg">
            <span className="text-[11px] text-muted-foreground">
              选中：SH{String(selShot?.shotNo ?? 0).padStart(2, '0')} · {clipDur(selectedClip).toFixed(1)}s
            </span>
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => toggleMute(selectedClip.id)}>
              {selectedClip.muted ? <Volume2 className="mr-1 h-3 w-3" /> : <VolumeX className="mr-1 h-3 w-3" />}
              {selectedClip.muted ? '恢复配音' : '静音配音'}
            </Button>
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" disabled={voicing}
              onClick={() => void generateVoice([selectedClip.shotId])}>
              {voicing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <AudioLines className="mr-1 h-3 w-3" />}
              {selShot?.voiceUrl ? '重配配音' : '为该镜配音'}
            </Button>
            {selShot?.voiceUrl ? (
              <Button variant="ghost" size="sm" className="h-6 text-[11px] text-destructive hover:text-destructive"
                onClick={() => void clearVoice(selectedClip.shotId)}>
                <XCircle className="mr-1 h-3 w-3" />清除该镜配音
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => setSelectedClipId(null)}>取消选中</Button>
          </div>
        </div>
      ) : null}

      {/* 全屏预览 */}
      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent className="max-w-[calc(100%-2rem)] p-3 md:max-w-4xl">
          <DialogHeader className="pb-2">
            <DialogTitle className="text-base">成片预览 · {curEp ? `剧集${curEp.episodeNo}` : ''}</DialogTitle>
          </DialogHeader>
          <div className="overflow-hidden rounded-lg bg-black">
            {previewSrc ? (
              <video src={previewSrc} controls autoPlay className="max-h-[70vh] w-full object-contain" />
            ) : (
              <p className="py-16 text-center text-sm text-muted-foreground">暂无预览内容</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* [v274] 分享成片：生成公开链接（对方免登录可播放/下载） */}
      {project && (
        <ShareDialog open={shareOpen} onOpenChange={setShareOpen} projectId={project.id} />
      )}
    </div>
  );
};
