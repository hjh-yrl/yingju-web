/* [v301] 我的音色：口播的「声音」那一半（形象页的另一半在 PortraitsPage 里）。

   三条来源，分别对应用户三种真实处境：
     ① 从系统音色添加 —— 手里没有任何东西，只想在官方音色里挑几个常用的、改个顺手的名字；
     ② 绑定已有音色 ID —— 已经在火山控制台复刻好了，手里有 S_xxx，粘进来就能用（零成本）；
     ③ 上传录音复刻 —— 想在这里直接做一个（**要买火山的「声音复刻」额度，按音色计费**，异步训练）。

   🔴 复刻是花钱动作：不勾「我知道会计费」不给提交，且这句确认必须写在按钮边上，
      不能藏在说明文字里（用户点完才被告知要钱，是最容易翻脸的一种体验）。

   交互约定：不用 toast / 弹窗反馈，加载失败、训练状态、试听都直接写在行内。 */
import {
  CircleAlert,
  Link2,
  ListPlus,
  Loader2,
  Mic,
  Pencil,
  Play,
  Power,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/services/api';
import { REC_MAX_SEC, REC_MIN_SEC, type RecorderHandle, type RecordedAudio, startRecording } from '@/lib/recorder';
import type { MyVoice } from '@/types';

const ACCEPT = '.wav,.mp3,.m4a,.ogg,.aac,.pcm';
const MAX_SAMPLE_MB = 10;
/** 火山控制台里看已复刻音色的位置（给「绑定」这条路径一个明确的去处） */
const VOICE_CONSOLE_URL = 'https://console.volcengine.com/speech/new/voices?projectName=default';
const SERVICE_URL = 'https://console.volcengine.com/speech/service';

/** 秒数 → m:ss（录音计时用，60 秒以内也保持一致的两段式，避免数字跳动） */
function formatSec(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export const VoiceTab: React.FC = () => {
  const [items, setItems] = useState<MyVoice[]>([]);
  const [pool, setPool] = useState<MyVoice[]>([]);
  const [cloneReady, setCloneReady] = useState(false);
  const [cloneNotReady, setCloneNotReady] = useState<string | null>(null);
  const [ttsNotReady, setTtsNotReady] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  /* 行内状态 */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<Record<string, string>>({});
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  /* 绑定表 */
  const [bindName, setBindName] = useState('');
  const [bindVoiceType, setBindVoiceType] = useState('');
  const [binding, setBinding] = useState(false);
  const [bindError, setBindError] = useState<string | null>(null);

  /* 复刻表 */
  const [sampleFile, setSampleFile] = useState<File | null>(null);
  const [sampleText, setSampleText] = useState('');
  /* [v301] 槽位由系统自动分配，前端不再需要「填 ID / 检查 ID」那一套
     [v302] 也不再关心「还剩几个」：满了后端会自动回收，不构成阻塞 */
  const [cloneName, setCloneName] = useState('');
  const [clonePaidOk, setClonePaidOk] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [cloneDone, setCloneDone] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /* [v304] 直接录音：省掉「先录到手机/录音笔 → 再传上来」这一步。
     用户原话就是「这样就不用上传音色了」—— 传文件对多数人是真门槛。 */
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recLevel, setRecLevel] = useState(0);
  const [recError, setRecError] = useState<string | null>(null);
  /** 录完待确认的原始音频（webm，仅本机试听用） */
  const [recPreview, setRecPreview] = useState<{ url: string; file: File; seconds: number } | null>(null);
  const recHandleRef = useRef<RecorderHandle | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const recMaxTimerRef = useRef<number | null>(null);

  const clearRecTimers = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recMaxTimerRef.current !== null) {
      window.clearTimeout(recMaxTimerRef.current);
      recMaxTimerRef.current = null;
    }
  };

  /* 组件卸载时把麦克风放开：不放手会一直亮着系统的录音指示灯，
     用户会以为在偷录 */
  useEffect(
    () => () => {
      clearRecTimers();
      recHandleRef.current?.cancel();
      recHandleRef.current = null;
    },
    [],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const r = await api.myVoices(true);
      setItems(r.items);
      setPool(r.pool);
      setCloneReady(r.cloneReady);
      setCloneNotReady(r.cloneNotReady);
      setTtsNotReady(r.ttsNotReady);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载音色失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* ---------------- 添加：系统池 ---------------- */
  const addFromPool = async (v: MyVoice) => {
    setBusyId(v.id);
    setRowError((m) => ({ ...m, [v.id]: '' }));
    try {
      const added = await api.addVoiceFromPool(v.id);
      setItems((prev) => [...prev, added]);
      setPool((prev) => prev.filter((p) => p.id !== v.id));
    } catch (e) {
      setRowError((m) => ({ ...m, [v.id]: e instanceof Error ? e.message : '添加失败' }));
    } finally {
      setBusyId(null);
    }
  };

  /* ---------------- 添加：绑定已有 ID ---------------- */
  const doBind = async () => {
    const vt = bindVoiceType.trim();
    if (!vt) {
      setBindError('请填音色 ID');
      return;
    }
    setBinding(true);
    setBindError(null);
    try {
      const v = await api.bindVoice({ name: bindName.trim() || undefined, voiceType: vt });
      setItems((prev) => [...prev, v]);
      setBindName('');
      setBindVoiceType('');
    } catch (e) {
      setBindError(e instanceof Error ? e.message : '绑定失败');
    } finally {
      setBinding(false);
    }
  };

  /* ---------------- 添加：上传复刻 ---------------- */
  const pickSample = (f: File | null | undefined) => {
    if (!f) return;
    setCloneError(null);
    setCloneDone(null);
    const ok = /\.(wav|mp3|m4a|ogg|aac|pcm)$/i.test(f.name);
    if (!ok) {
      setCloneError('仅支持 wav / mp3 / m4a / ogg / aac / pcm 格式');
      return;
    }
    if (f.size > MAX_SAMPLE_MB * 1024 * 1024) {
      setCloneError(`录音超过 ${MAX_SAMPLE_MB}MB，请截短到 10~30 秒`);
      return;
    }
    /* [v304] 选了文件就把录音区清掉：两个来源同时挂着，
         用户会搞不清最终提交的是哪一段（按钮明明只能提交一个） */
    if (recPreview) {
      URL.revokeObjectURL(recPreview.url);
      setRecPreview(null);
    }
    setRecSeconds(0);
    setRecError(null);
    setSampleFile(f);
  };

  /* [v304] 麦克风录音 → 试听 → 采用（或重录）。
     🔴 录出来的 wav 交给 sampleFile，走的还是原来那条 cloneVoice 链路，
        后端零改动：录音只是「换个方式拿到文件」，不是新接口。 */
  const doRecord = async () => {
    setRecError(null);
    setCloneError(null);
    setCloneDone(null);
    setSampleFile(null);
    if (recPreview) {
      URL.revokeObjectURL(recPreview.url);
      setRecPreview(null);
    }
    setRecSeconds(0);
    try {
      const handle = await startRecording(setRecLevel);
      recHandleRef.current = handle;
      setRecording(true);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
      /* 到上限自动停：让它一直录下去只会得到一个 10MB 超限的文件，
         用户白说一遍。停在这里，人还在状态里，马上就能重来。 */
      recMaxTimerRef.current = window.setTimeout(() => void stopRecord(), REC_MAX_SEC * 1000);
    } catch (e) {
      setRecError(e instanceof Error ? e.message : '录音启动失败');
    }
  };

  const stopRecord = async () => {
    const handle = recHandleRef.current;
    if (!handle) return;
    recHandleRef.current = null;
    clearRecTimers();
    setRecording(false);
    setRecLevel(0);
    try {
      const rec: RecordedAudio = await handle.stop();
      if (rec.seconds < 1) {
        URL.revokeObjectURL(rec.previewUrl);
        setRecError('录音太短了，请完整念完一段（10~30 秒）');
        return;
      }
      setRecPreview({ url: rec.previewUrl, file: rec.file, seconds: rec.seconds });
      setSampleFile(rec.file);
    } catch (e) {
      setRecError(e instanceof Error ? e.message : '录音处理失败');
    }
  };

  const discardRecord = () => {
    if (recPreview) URL.revokeObjectURL(recPreview.url);
    setRecPreview(null);
    setSampleFile(null);
    setRecSeconds(0);
  };

  const doClone = async () => {
    if (!sampleFile || !clonePaidOk) return;
    setCloning(true);
    setCloneError(null);
    setCloneDone(null);
    try {
      /* 不传槽位：后端自己从池子里分配一个空闲音色位 */
      const v = await api.cloneVoice(sampleFile, sampleText, cloneName);
      setItems((prev) => [...prev, v]);
      setSampleFile(null);
      if (recPreview) URL.revokeObjectURL(recPreview.url);
      setRecPreview(null);
      setRecSeconds(0);
      setSampleText('');
      setCloneName('');
      setClonePaidOk(false);
      if (fileRef.current) fileRef.current.value = '';
      setCloneDone(`「${v.name}」已提交训练，通常 1~5 分钟。训练完成后在这里点「刷新状态」即可用。`);
    } catch (e) {
      setCloneError(e instanceof Error ? e.message : '提交复刻失败');
      void load(); // 名额可能刚被占完/释放，重新拉一次真实数量
    } finally {
      setCloning(false);
    }
  };

  /* ---------------- 行内操作 ---------------- */
  const refreshStatus = async (v: MyVoice) => {
    setBusyId(v.id);
    setRowError((m) => ({ ...m, [v.id]: '' }));
    try {
      const next = await api.refreshVoiceStatus(v.id);
      setItems((prev) => prev.map((x) => (x.id === next.id ? next : x)));
    } catch (e) {
      setRowError((m) => ({ ...m, [v.id]: e instanceof Error ? e.message : '刷新失败' }));
    } finally {
      setBusyId(null);
    }
  };

  const doPreview = async (v: MyVoice) => {
    setPreviewingId(v.id);
    setRowError((m) => ({ ...m, [v.id]: '' }));
    try {
      const r = await api.previewVoice(v.id);
      if (!r.ok || !r.audioUrl) {
        setRowError((m) => ({ ...m, [v.id]: r.reason || '试听失败' }));
        return;
      }
      setPreviewUrl((m) => ({ ...m, [v.id]: r.audioUrl as string }));
    } catch (e) {
      setRowError((m) => ({ ...m, [v.id]: e instanceof Error ? e.message : '试听失败' }));
    } finally {
      setPreviewingId(null);
    }
  };

  const saveName = async (id: string) => {
    setBusyId(id);
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      const next = await api.renameVoice(id, editName.trim());
      setItems((prev) => prev.map((x) => (x.id === id ? next : x)));
      setEditingId(null);
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '改名失败' }));
    } finally {
      setBusyId(null);
    }
  };

  const toggleEnabled = async (v: MyVoice) => {
    setBusyId(v.id);
    setRowError((m) => ({ ...m, [v.id]: '' }));
    try {
      await api.setVoiceEnabled(v.id, !v.enabled);
      setItems((prev) => prev.map((x) => (x.id === v.id ? { ...x, enabled: !x.enabled } : x)));
    } catch (e) {
      setRowError((m) => ({ ...m, [v.id]: e instanceof Error ? e.message : '操作失败' }));
    } finally {
      setBusyId(null);
    }
  };

  const doDelete = async (id: string) => {
    setBusyId(id);
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      await api.deleteVoice(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      setConfirmDeleteId(null);
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '删除失败' }));
    } finally {
      setBusyId(null);
    }
  };

  /* [v302] 不再按「剩余音色位」禁用提交：满了后端会自动回收最久未用的那个，
     先在这里拦一道反而会把能成功的操作挡掉。
     [v304] 录音中不许提交：这时候 sampleFile 还是空的，点了也是白点。 */
  const canClone = !!sampleFile && sampleText.trim().length >= 5
    && clonePaidOk && !cloning && cloneReady && !recording;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[330px_1fr]">
      {/* ============ 左：添加音色（三条来源） ============ */}
      {/* [v301] min-w-0 不能省：grid 子项默认 min-width:auto，告警文案里的长 URL
          撑不住 330px 时会直接溢出压到右栏「我的音色」列表上（实测截图可见）。 */}
      <Card className="min-w-0 lg:sticky lg:top-4">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Mic className="h-4 w-4" />
            添加音色
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="pool">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="pool" className="text-xs">系统音色</TabsTrigger>
              <TabsTrigger value="bind" className="text-xs">绑定 ID</TabsTrigger>
              <TabsTrigger value="clone" className="text-xs">上传复刻</TabsTrigger>
            </TabsList>

            {/* ① 系统音色池 */}
            <TabsContent value="pool" className="mt-3 space-y-2">
              {pool.length === 0 ? (
                <p className="text-muted-foreground py-4 text-center text-xs">
                  系统音色都已经在你的列表里了
                </p>
              ) : (
                pool.map((p) => (
                  <div key={p.id} className="flex items-center gap-2 rounded-md border px-2 py-1.5">
                    <span className="min-w-0 flex-1 truncate text-xs" title={p.voiceType}>
                      {p.name}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-2 text-xs"
                      disabled={busyId === p.id}
                      onClick={() => void addFromPool(p)}
                    >
                      {busyId === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <ListPlus className="mr-1 h-3 w-3" />}
                      添加
                    </Button>
                    {rowError[p.id] && (
                      <span className="text-destructive text-[10px]">{rowError[p.id]}</span>
                    )}
                  </div>
                ))
              )}
            </TabsContent>

            {/* ② 绑定已有音色 ID */}
            <TabsContent value="bind" className="mt-3 space-y-2">
              <div className="bg-muted/50 text-muted-foreground rounded-md p-2 text-[11px] leading-relaxed">
                已经在{' '}
                <a className="text-primary underline underline-offset-2" href={VOICE_CONSOLE_URL} target="_blank" rel="noreferrer">
                  火山音色库
                </a>{' '}
                复刻好、手里有 <code className="bg-background rounded px-1">S_</code> 开头的音色 ID？
                粘进来就能用，不产生训练费用。
              </div>
              <div className="space-y-1">
                <Label htmlFor="bind-name" className="text-xs">名称（可选）</Label>
                <Input id="bind-name" value={bindName} onChange={(e) => setBindName(e.target.value)}
                       placeholder="如「我的声音」" className="h-8 text-xs" maxLength={64} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bind-vt" className="text-xs">音色 ID</Label>
                <Input id="bind-vt" data-testid="voice-bind-voicetype" value={bindVoiceType}
                       onChange={(e) => setBindVoiceType(e.target.value)}
                       placeholder="S_xxxx 或 zh_female_vv_uranus_bigtts" className="h-8 font-mono text-xs" />
                <p className="text-muted-foreground text-[10px]">
                  S_ / ICL_ 开头的按「复刻音色」处理（资源版本 seed-icl-2.0），其余按系统音色处理。
                </p>
              </div>
              {bindError && (
                <div className="text-destructive flex items-start gap-1 text-[11px]">
                  <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  <span className="break-all">{bindError}</span>
                </div>
              )}
              <Button className="w-full" size="sm" disabled={binding || !bindVoiceType.trim()}
                      data-testid="voice-bind-btn" onClick={() => void doBind()}>
                {binding ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Link2 className="mr-1.5 h-3.5 w-3.5" />}
                绑定到我的音色
              </Button>
            </TabsContent>

            {/* ③ 上传录音复刻 */}
            <TabsContent value="clone" className="mt-3 space-y-2">
              {!cloneReady && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
                  <div className="flex items-start gap-1">
                    <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                    {/* [v301] break-all 必须加：这段文案里带控制台长 URL，
                        不强制断行就会把左栏撑宽、压到右栏列表上 */}
                    <span className="min-w-0 break-all">{cloneNotReady}</span>
                  </div>
                  <a className="mt-1 inline-block break-all underline underline-offset-2" href={SERVICE_URL} target="_blank" rel="noreferrer">
                    去开通「声音复刻 2.0」
                  </a>
                </div>
              )}

              {/* [v301] 槽位由系统自动分配 —— 用户不该看到「音色槽位 ID」这种内部字段。
                  [v302] 也**不再提示「音色位用完了」**：满了会自动回收最久未用的那个，
                  复刻不会因此失败，留着这个告警只会误报（而且它数的是「同时能存在几个
                  复刻音色」，不是「几个用户」，摆出来容易被读成人头配额）。 */}

              <input
                ref={fileRef}
                data-testid="voice-sample-input"
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => pickSample(e.target.files?.[0])}
              />

              {/* [v304] 录音优先排在前面：多数人手里没有现成音频文件，只有一张嘴 */}
              {recording ? (
                <div className="border-primary/50 bg-primary/5 rounded-md border-2 p-3">
                  <div className="flex items-center gap-2">
                    <span className="bg-destructive h-2 w-2 shrink-0 animate-pulse rounded-full" />
                    <span className="text-xs font-medium tabular-nums" data-testid="voice-rec-timer">
                      {formatSec(recSeconds)} / {REC_MAX_SEC}s
                    </span>
                    <span className="text-muted-foreground ml-auto text-[10px]">
                      {recSeconds < REC_MIN_SEC ? `再念 ${REC_MIN_SEC - recSeconds}s 效果更稳` : '够了，可以停'}
                    </span>
                  </div>
                  {/* 实时音量条：不说话时不动，用户立刻知道麦没开/没声 */}
                  <div className="mt-2 flex h-6 items-center gap-[2px]" data-testid="voice-rec-level">
                    {Array.from({ length: 28 }).map((_, i) => (
                      <span
                        key={i}
                        className={`flex-1 rounded-sm transition-all duration-75 ${
                          recLevel * 28 > i ? 'bg-primary' : 'bg-muted'
                        }`}
                        style={{ height: `${Math.max(12, Math.min(100, (recLevel * 28 - i) * 30 + 12))}%` }}
                      />
                    ))}
                  </div>
                  <Button className="mt-2 w-full" size="sm" variant="destructive"
                          data-testid="voice-rec-stop" onClick={() => void stopRecord()}>
                    <Square className="mr-1.5 h-3 w-3" />
                    停止并试听
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="voice-rec-start"
                  disabled={!cloneReady}
                  onClick={() => void doRecord()}
                  className="hover:border-primary/60 hover:bg-primary/5 flex w-full items-center gap-2 rounded-md border-2 border-dashed px-3 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Mic className="text-primary h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-xs">
                    {/* [v304] 录完之后这个按钮的语义是「覆盖重录」，
                        文案跟着变，否则用户会以为点了能「追加」一段 */}
                    {recPreview
                      ? '重新录音（会覆盖上面这段）'
                      : `直接录音（${REC_MIN_SEC}~${REC_MAX_SEC} 秒）`}
                  </span>
                </button>
              )}

              {/* 录完先让人听一遍再用：听不出问题就提交，等于白花一次复刻额度 */}
              {recPreview && !recording && (
                <div className="rounded-md border p-2" data-testid="voice-rec-preview">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium">录好了 · {recPreview.seconds.toFixed(1)}s</span>
                    <span className="text-muted-foreground text-[10px]">wav 24k 单声道</span>
                    <Button variant="ghost" size="icon" className="text-muted-foreground ml-auto h-5 w-5"
                            title="删掉重录" data-testid="voice-rec-discard" onClick={discardRecord}>
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                  {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                  <audio className="mt-1 h-8 w-full" src={recPreview.url} controls />
                  {recPreview.seconds < REC_MIN_SEC && (
                    <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                      只有 {recPreview.seconds.toFixed(0)} 秒，偏短 —— 能提交，但音色容易不像。
                      建议重录到 {REC_MIN_SEC} 秒以上。
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2">
                <div className="bg-border h-px flex-1" />
                <span className="text-muted-foreground text-[10px]">或从电脑里选已有的音频</span>
                <div className="bg-border h-px flex-1" />
              </div>

              <button
                type="button"
                data-testid="voice-sample-pick"
                disabled={!cloneReady}
                onClick={() => fileRef.current?.click()}
                className="hover:border-primary/60 hover:bg-primary/5 flex w-full items-center gap-2 rounded-md border-2 border-dashed px-3 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Upload className="text-muted-foreground h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-xs">
                  {sampleFile && !recPreview ? sampleFile.name : '选择录音文件（10~30 秒最稳）'}
                </span>
              </button>

              {recError && (
                <div className="text-destructive flex items-start gap-1 text-[11px]" data-testid="voice-rec-error">
                  <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  <span className="break-all">{recError}</span>
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="sample-text" className="text-xs">
                  录音里念的原文 <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="sample-text"
                  data-testid="voice-sample-text"
                  value={sampleText}
                  onChange={(e) => setSampleText(e.target.value)}
                  placeholder="逐字照抄录音里说的话。火山会比对音频与文字，不一致会直接拒绝训练。"
                  rows={3}
                  className="text-xs"
                  maxLength={1000}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="clone-name" className="text-xs">名称（可选）</Label>
                <Input id="clone-name" value={cloneName} onChange={(e) => setCloneName(e.target.value)}
                       placeholder="如「我的声音」" className="h-8 text-xs" maxLength={64} />
              </div>

              <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2">
                <Checkbox
                  data-testid="voice-clone-paid"
                  checked={clonePaidOk}
                  onCheckedChange={(v) => setClonePaidOk(v === true)}
                  className="mt-0.5 shrink-0"
                />
                <span className="text-[11px] leading-relaxed">
                  我知道本次复刻会消耗火山「声音复刻」额度（<b>按音色计费</b>），
                  且该音色仅可使用我的声音或已获授权的声音。
                </span>
              </label>

              {cloneError && (
                <div className="text-destructive flex items-start gap-1 text-[11px]" data-testid="voice-clone-error">
                  <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  <span className="break-all">{cloneError}</span>
                </div>
              )}
              {cloneDone && (
                <div className="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-2 text-[11px] text-emerald-700 dark:text-emerald-400">
                  {cloneDone}
                </div>
              )}

              <Button className="w-full" size="sm" disabled={!canClone}
                      data-testid="voice-clone-btn" onClick={() => void doClone()}>
                {cloning ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Mic className="mr-1.5 h-3.5 w-3.5" />}
                {cloning ? '提交中…' : '开始复刻'}
              </Button>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {/* ============ 右：我的音色列表 ============ */}
      <Card className="min-w-0">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">我的音色</CardTitle>
            <Badge variant="secondary">共 {items.length}</Badge>
            {items.some((v) => v.status === 'training') && (
              <Badge variant="outline" className="border-amber-500/50 text-amber-600">
                训练中 {items.filter((v) => v.status === 'training').length}
              </Badge>
            )}
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span className="ml-1 text-xs">刷新</span>
              </Button>
            </div>
          </div>
          {ttsNotReady && (
            <div className="text-destructive mt-2 flex items-start gap-1 text-[11px]">
              <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{ttsNotReady}</span>
            </div>
          )}
          {loadError && (
            <div className="text-destructive mt-2 flex items-center gap-2 text-xs">
              <CircleAlert className="h-3.5 w-3.5 shrink-0" />
              {loadError}
            </div>
          )}
        </CardHeader>
        <CardContent>
          {loading && items.length === 0 ? (
            <div className="text-muted-foreground flex items-center gap-2 py-12 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : items.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-1.5 py-14 text-sm">
              <Mic className="h-8 w-8 opacity-40" />
              还没有音色
              <span className="text-xs">从左边挑一个系统音色，或传一段录音做自己的</span>
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((v) => {
                const editing = editingId === v.id;
                const err = rowError[v.id];
                const training = v.status === 'training';
                const failed = v.status === 'failed';
                /* [v302] 音色位被回收：这个音色在上游已经被别人的声音覆盖了，
                   再让它可点就是「用自己的名字、发出别人的声音」 */
                const recycled = v.status === 'recycled';
                return (
                  <div
                    key={v.id}
                    data-testid={`voice-row-${v.id}`}
                    data-status={v.status}
                    className={`rounded-lg border px-3 py-2 ${v.enabled ? '' : 'bg-muted/40'}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {editing ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1">
                          <Input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="h-7 min-w-0 flex-1 text-xs"
                            maxLength={64}
                            autoFocus
                          />
                          <Button size="sm" className="h-7 px-2 text-xs"
                                  disabled={busyId === v.id} onClick={() => void saveName(v.id)}>
                            {busyId === v.id ? <Loader2 className="h-3 w-3 animate-spin" /> : '保存'}
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs"
                                  onClick={() => setEditingId(null)}>取消</Button>
                        </div>
                      ) : (
                        <>
                          <span className="min-w-0 max-w-[36%] truncate text-sm font-medium" title={v.name}>
                            {v.name}
                          </span>
                          <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]">
                            {v.sourceLabel}
                          </Badge>
                          {training && (
                            <Badge className="shrink-0 bg-amber-500/15 px-1.5 py-0 text-[10px] text-amber-700 dark:text-amber-400">
                              训练中
                            </Badge>
                          )}
                          {failed && (
                            <Badge variant="destructive" className="shrink-0 px-1.5 py-0 text-[10px]">训练失败</Badge>
                          )}
                          {recycled && (
                            <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]"
                                   data-testid="voice-badge-recycled">
                              位置已回收
                            </Badge>
                          )}
                          {!v.enabled && (
                            <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">已下架</Badge>
                          )}
                          <code className="text-muted-foreground hidden truncate font-mono text-[10px] sm:inline max-w-[22%]">
                            {v.voiceType}
                          </code>

                          <div className="ml-auto flex shrink-0 items-center gap-0.5">
                            {training && (
                              <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]"
                                      disabled={busyId === v.id} onClick={() => void refreshStatus(v)}>
                                {busyId === v.id
                                  ? <Loader2 className="h-3 w-3 animate-spin" />
                                  : <><RefreshCw className="mr-1 h-3 w-3" />刷新状态</>}
                              </Button>
                            )}
                            <Button
                              variant="ghost" size="icon" className="h-6 w-6" title="试听"
                              data-testid={`voice-preview-${v.id}`}
                              disabled={training || recycled || previewingId === v.id || !v.enabled}
                              onClick={() => void doPreview(v)}
                            >
                              {previewingId === v.id
                                ? <Loader2 className="h-3 w-3 animate-spin" />
                                : <Play className="h-3 w-3" />}
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" title="改名"
                                    onClick={() => { setEditingId(v.id); setEditName(v.name); }}>
                              <Pencil className="h-3 w-3" />
                            </Button>
                            {/* 已回收的没得上下架：声音已经不在这个位置上了，重上架也发不出声 */}
                            {!recycled && (
                              <Button variant="ghost" size="icon" className="h-6 w-6"
                                      title={v.enabled ? '下架（不删，保留已生成的作品）' : '重新上架'}
                                      onClick={() => void toggleEnabled(v)}>
                                <Power className={`h-3 w-3 ${v.enabled ? 'text-emerald-600' : 'text-primary'}`} />
                              </Button>
                            )}
                            {confirmDeleteId === v.id ? (
                              <div className="flex items-center gap-0.5">
                                <Button variant="destructive" size="sm" className="h-6 px-1.5 text-[10px]"
                                        onClick={() => void doDelete(v.id)}>确认删</Button>
                                <Button variant="ghost" size="sm" className="h-6 px-1 text-[10px]"
                                        onClick={() => setConfirmDeleteId(null)}>取消</Button>
                              </div>
                            ) : (
                              <Button variant="ghost" size="icon"
                                      className="text-muted-foreground hover:text-destructive h-6 w-6"
                                      title="删除" onClick={() => setConfirmDeleteId(v.id)}>
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {(failed || recycled) && v.failReason && (
                      <p className={`mt-1 text-[11px] break-all ${failed ? 'text-destructive' : 'text-muted-foreground'}`}>
                        {v.failReason}
                      </p>
                    )}
                    {err && <p className="text-destructive mt-1 text-[11px] break-all">{err}</p>}
                    {previewUrl[v.id] && (
                      /* 试听用原生播放器：不引入额外的音频状态机，点一下就播 */
                      <audio
                        className="mt-1.5 h-8 w-full"
                        src={previewUrl[v.id]}
                        controls
                        autoPlay
                        onError={() => setRowError((m) => ({ ...m, [v.id]: '试听音频加载失败，请重试' }))}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
