/* [v300] 我的形象：用户自行上传 + 管理口播用的「脸」。

   为什么要有这一页：
     v292 的人像库只支持「粘贴火山 asset ID 导入」—— 那是给有方舟控制台的运营用的，
     普通用户连入口都找不到。形象库要真的能用，必须让用户把手里的人像照直接传上来。

   与 /admin/portrait-library 的分工：
     · 后台那个是运营视角：批量导入火山预置人像、看全库、管公共形象；
     · 这一页是用户视角：传自己的图、改名、上下架、删自己的。
     公共形象（isPublic）在这一页只能看不能改 —— 那是运营的资产。

   交互约定（用户硬性偏好）：不用 toast / 弹窗反馈，所有提示直接写在页面上。 */
import {
  CircleAlert,
  ImageOff,
  ImagePlus,
  Loader2,
  Pencil,
  Power,
  ShieldCheck,
  Shirt,
  Trash2,
  UserSquare,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { VoiceTab } from '@/components/voices/VoiceTab';
import { api } from '@/services/api';
import type { MyVoice, PortraitItem } from '@/types';

/** 上传上限与后端 MAX_UPLOAD_BYTES 一致（后端仍会再判一次，这里只是提前拦） */
const MAX_UPLOAD_MB = 10;
const ACCEPT = 'image/jpeg,image/png,image/webp';

/** 解析 tags（后端存 JSON 数组字符串） */
function parseTags(raw: string): string[] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** 尺寸是否满足 s2v 要求（宽高 300~6000px）。读不出尺寸时不误报。 */
function sizeOk(w: number | null, h: number | null): boolean {
  if (!w || !h) return true;
  return w >= 300 && h >= 300 && w <= 6000 && h <= 6000;
}

export const PortraitsPage: React.FC = () => {
  const navigate = useNavigate();
  /* [v301] 「形象 / 音色」两个 Tab：口播要的是「一张脸 + 一个声音」，摆在一起最顺手 */
  const [tab, setTab] = useState<'portrait' | 'voice'>('portrait');
  const [items, setItems] = useState<PortraitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 只看自己传的（公共形象多起来之后，自己的会被淹掉） */
  const [onlyMine, setOnlyMine] = useState(false);

  /* ===== 上传草稿区 ===== */
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [name, setName] = useState('');
  /** 合规勾选：没有这一步不允许上传（《深度合成规定》要求肖像授权可追溯） */
  const [consented, setConsented] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [justUploadedId, setJustUploadedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /* ===== 行内编辑 ===== */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  /* [v303] 形象绑定音色：只列「现在能用」的音色（启用 + ready）。
     训练中/失败的不能绑 —— 绑了选形象时也会被后端判成不可用，等于白选。 */
  const [voices, setVoices] = useState<MyVoice[]>([]);
  const [savingVoiceId, setSavingVoiceId] = useState<string | null>(null);
  const readyVoices = useMemo(
    () => voices.filter((v) => v.enabled && (!v.status || v.status === 'ready')),
    [voices],
  );

  useEffect(() => {
    api.myVoices()
      .then((r) => setVoices(r.items ?? []))
      .catch(() => setVoices([]));
  }, []);

  /* include_disabled=true 是**必须**的：否则下架之后这张脸从列表里消失，
     用户再也没有入口把它重新上架（开关只写不读的经典坑）。 */
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const r = await api.listPortraits(true);
      setItems(r.items);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* 预览图是 createObjectURL 出来的，组件卸载/换图时必须释放，否则内存泄漏 */
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const visible = useMemo(() => {
    const mine = (it: PortraitItem) => !it.isPublic;
    if (onlyMine) return items.filter(mine);
    /* 公共的下架了就不必显示 —— 用户既改不了也用不上 */
    return items.filter((it) => mine(it) || it.enabled);
  }, [items, onlyMine]);

  const stats = useMemo(
    () => ({
      mine: items.filter((it) => !it.isPublic).length,
      pub: items.filter((it) => it.isPublic).length,
      bad: items.filter((it) => !sizeOk(it.width, it.height)).length,
    }),
    [items],
  );

  const clearDraft = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl('');
    setName('');
    setConsented(false);
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const pickFile = (f: File | null | undefined) => {
    if (!f) return;
    setUploadError(null);
    if (!/\.(jpe?g|png|webp)$/i.test(f.name)) {
      setUploadError('仅支持 jpg / png / webp 格式');
      return;
    }
    if (f.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setUploadError(`图片超过 ${MAX_UPLOAD_MB}MB，请压缩后再传`);
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
    if (!name.trim()) setName(f.name.replace(/\.[^.]+$/, '').slice(0, 60));
  };

  const doUpload = async () => {
    if (!file || !consented) return;
    setUploading(true);
    setUploadError(null);
    try {
      const p = await api.uploadPortrait(file, name);
      setItems((prev) => [p, ...prev]);
      setJustUploadedId(p.id);
      clearDraft();
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const startEdit = (it: PortraitItem) => {
    setEditingId(it.id);
    setEditName(it.name);
  };

  const saveEdit = async (id: string) => {
    setSavingId(id);
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      const n = editName.trim();
      await api.updatePortrait(id, { name: n });
      setItems((prev) => prev.map((it) => (it.id === id ? { ...it, name: n } : it)));
      setEditingId(null);
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '保存失败' }));
    } finally {
      setSavingId(null);
    }
  };

  const toggleEnabled = async (it: PortraitItem) => {
    setRowError((m) => ({ ...m, [it.id]: '' }));
    try {
      await api.setPortraitEnabled(it.id, !it.enabled);
      setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, enabled: !x.enabled } : x)));
    } catch (e) {
      setRowError((m) => ({ ...m, [it.id]: e instanceof Error ? e.message : '操作失败' }));
    }
  };

  const doDelete = async (id: string) => {
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      await api.deletePortrait(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      setConfirmDeleteId(null);
      if (justUploadedId === id) setJustUploadedId(null);
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '删除失败' }));
    }
  };

  /* [v303] 绑定/解绑形象音色。所见即所得：直接把这一条替换成后端返回的最新值，
     不整表重拉（重拉会让整个网格闪一下，用户以为自己点错了） */
  const bindVoice = async (id: string, voiceType: string) => {
    setSavingVoiceId(id);
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      const p = await api.bindPortraitVoice(id, voiceType);
      setItems((prev) => prev.map((x) => (x.id === id ? { ...x, voiceType: p.voiceType } : x)));
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '绑定音色失败' }));
    } finally {
      setSavingVoiceId(null);
    }
  };

  const canUpload = !!file && consented && !uploading;

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 md:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <UserSquare className="h-5 w-5 text-primary" />
            我的形象
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            数字人口播要「一张脸 + 一个声音」，这两样都在这里管。
          </p>
        </div>
        {/* [v308] 形象换装入口：把「随便传一张照片」升级成「传照片 + 换行头」。
            放在页头而不是导航栏 —— 它是「我的形象」的一个动作，不是并列页面。 */}
        <Button
          variant="outline"
          size="sm"
          onClick={() => navigate('/portraits/dress-up')}
          data-testid="to-dress-up"
        >
          <Shirt className="mr-1.5 h-4 w-4" />
          去换装
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v === 'voice' ? 'voice' : 'portrait')} className="space-y-4">
        <TabsList>
          <TabsTrigger value="portrait" data-testid="tab-portrait" className="text-xs">
            形象
            {items.length > 0 && <span className="text-muted-foreground ml-1 text-[10px]">{items.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="voice" data-testid="tab-voice" className="text-xs">音色</TabsTrigger>
        </TabsList>

        <TabsContent value="portrait" className="space-y-4">
          {loadError && (
        <div className="border-destructive/40 bg-destructive/5 text-destructive mb-4 flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <CircleAlert className="h-4 w-4 shrink-0" />
          {loadError}
          <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => void load()}>
            重试
          </Button>
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[330px_1fr]">
        {/* ============ 上传区 ============ */}
        <Card className="lg:sticky lg:top-4">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ImagePlus className="h-4 w-4" />
              上传新形象
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* 选图区：没选时是虚线框，选了直接显示预览（并就地能删） */}
            {previewUrl ? (
              <div className="relative overflow-hidden rounded-lg border">
                <div className="bg-muted relative aspect-[3/4]">
                  <img src={previewUrl} alt="待上传预览" className="h-full w-full object-cover" />
                </div>
                <button
                  type="button"
                  data-testid="portrait-clear-draft"
                  onClick={clearDraft}
                  title="移除"
                  aria-label="移除"
                  className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white backdrop-blur-[2px] transition-colors hover:border-destructive hover:bg-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="portrait-dropzone"
                onClick={() => fileInputRef.current?.click()}
                className="hover:border-primary/60 hover:bg-primary/5 flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed transition-colors"
              >
                <ImagePlus className="text-muted-foreground h-7 w-7" />
                <span className="text-sm font-medium">选择图片</span>
                <span className="text-muted-foreground text-[11px]">jpg / png / webp，≤ {MAX_UPLOAD_MB}MB</span>
              </button>
            )}
            <input
              ref={fileInputRef}
              data-testid="portrait-file-input"
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0])}
            />

            <div className="space-y-1.5">
              <Label htmlFor="portrait-name" className="text-xs">
                名称（可选）
              </Label>
              <Input
                id="portrait-name"
                data-testid="portrait-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如「知性女主」"
                maxLength={120}
                className="h-9"
              />
            </div>

            {/* 合规勾选：不勾不给传。文字要能让人看懂自己在承诺什么，不是摆设。 */}
            <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5">
              <Checkbox
                data-testid="portrait-consent"
                checked={consented}
                onCheckedChange={(v) => setConsented(v === true)}
                className="mt-0.5 shrink-0"
              />
              <span className="text-[11px] leading-relaxed">
                我确认<b>拥有该肖像的使用权</b>（本人或已获授权），
                不用于冒充他人、不制作违法违规内容，并知悉生成的视频属于<b>AI 合成内容</b>。
              </span>
            </label>

            {uploadError && (
              <div className="text-destructive flex items-start gap-1.5 text-xs" data-testid="portrait-upload-error">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="break-all">{uploadError}</span>
              </div>
            )}

            <Button className="w-full" onClick={() => void doUpload()} disabled={!canUpload} data-testid="portrait-upload-btn">
              {uploading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-1.5 h-4 w-4" />}
              {uploading ? '上传中…' : '上传'}
            </Button>
            {file && !consented && (
              <p className="text-muted-foreground text-center text-[11px]">上传前请先勾选上方授权确认</p>
            )}
          </CardContent>
        </Card>

        {/* ============ 列表 ============ */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base">形象库</CardTitle>
              <Badge variant="secondary">我的 {stats.mine}</Badge>
              {stats.pub > 0 && <Badge variant="outline">公共 {stats.pub}</Badge>}
              {stats.bad > 0 && (
                <Badge variant="outline" className="border-amber-500/50 text-amber-600">
                  尺寸异常 {stats.bad}
                </Badge>
              )}
              <div className="ml-auto flex items-center gap-2">
                <Label htmlFor="only-mine" className="text-muted-foreground text-xs">
                  只看我上传的
                </Label>
                <Switch id="only-mine" checked={onlyMine} onCheckedChange={setOnlyMine} />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {loading && items.length === 0 ? (
              <div className="text-muted-foreground flex items-center gap-2 py-12 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : visible.length === 0 ? (
              <div className="text-muted-foreground flex flex-col items-center gap-2 py-14 text-sm">
                <ImageOff className="h-8 w-8 opacity-40" />
                {onlyMine ? '你还没有上传过形象' : '形象库还是空的'}
                <span className="text-xs">在左边传一张正脸照就能用了</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {visible.map((it) => {
                  const tags = parseTags(it.tags);
                  const editing = editingId === it.id;
                  const err = rowError[it.id];
                  const okSize = sizeOk(it.width, it.height);
                  const isNew = justUploadedId === it.id;
                  return (
                    <div
                      key={it.id}
                      data-testid={`portrait-card-${it.id}`}
                      data-public={it.isPublic ? '1' : '0'}
                      className={`group relative flex flex-col overflow-hidden rounded-lg border transition-shadow hover:shadow-sm ${
                        isNew ? 'border-primary' : ''
                      }`}
                    >
                      <div className="bg-muted relative aspect-[3/4] overflow-hidden">
                        <img
                          src={it.imageUrl}
                          alt={it.name || '形象'}
                          /* 下架只把**图**淡化，不淡化整张卡：整卡 opacity 会让「重新上架」按钮
                             跟着一起糊掉，用户看不出还能点回来（实测截图里那个按钮几乎看不见）。 */
                          className={`h-full w-full object-cover ${it.enabled ? '' : 'opacity-40'}`}
                          loading="lazy"
                        />
                        {!it.enabled && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-medium text-white">
                            已下架
                          </div>
                        )}
                        {!okSize && (
                          <div className="absolute top-1.5 left-1.5 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] text-white">
                            尺寸异常
                          </div>
                        )}
                        {it.isPublic && (
                          <div className="absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded bg-primary/85 px-1.5 py-0.5 text-[10px] text-primary-foreground">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            公共
                          </div>
                        )}
                      </div>

                      {/* flex + gap 而不是 space-y：space-y 靠 margin-top，会顶掉下方的 mt-auto */}
                      <div className="flex flex-1 flex-col gap-1.5 p-2">
                        {editing ? (
                          <div className="space-y-1.5">
                            <Input
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="形象名"
                              className="h-7 text-xs"
                              maxLength={120}
                            />
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                className="h-6 flex-1 px-1 text-xs"
                                onClick={() => void saveEdit(it.id)}
                                disabled={savingId === it.id}
                              >
                                {savingId === it.id ? <Loader2 className="h-3 w-3 animate-spin" /> : '保存'}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-1.5 text-xs"
                                onClick={() => setEditingId(null)}
                              >
                                取消
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-1">
                              <span className="truncate text-xs font-medium" title={it.name || '(未命名)'}>
                                {it.name || <span className="text-muted-foreground">未命名</span>}
                              </span>
                              {/* 公共形象不提供编辑入口：那是运营的资产，改了会影响到所有人 */}
                              {!it.isPublic && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="ml-auto h-5 w-5 shrink-0 opacity-0 group-hover:opacity-100"
                                  onClick={() => startEdit(it)}
                                  title="改名"
                                >
                                  <Pencil className="h-3 w-3" />
                                </Button>
                              )}
                            </div>

                            {tags.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {tags.slice(0, 3).map((t) => (
                                  <span key={t} className="bg-muted text-muted-foreground rounded px-1 py-0.5 text-[10px]">
                                    {t}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="text-muted-foreground text-[10px]">
                              {it.width && it.height ? `${it.width}×${it.height}` : '尺寸未知'}
                              {it.source === 'upload' && ' · 本地上传'}
                            </div>

                            {/* [v303] 给这个形象绑一个音色：以后选它做口播时自动带出，
                                不用每次都重选。公共形象也能绑 —— 绑定是「我的偏好」，
                                存在按用户分表里，不会影响别人。 */}
                            <select
                              data-testid={`portrait-voice-${it.id}`}
                              value={it.voiceType ?? ''}
                              disabled={savingVoiceId === it.id}
                              onChange={(e) => void bindVoice(it.id, e.target.value)}
                              title="这个形象默认用哪个音色"
                              className="h-6 w-full min-w-0 rounded border border-border bg-background px-1 text-[10px] text-foreground disabled:opacity-60"
                            >
                              <option value="">不绑定音色</option>
                              {readyVoices.map((v) => (
                                <option key={v.id} value={v.voiceType}>
                                  {v.name}
                                </option>
                              ))}
                            </select>
                            {it.voiceType && (
                              <div className="text-[10px] leading-3 text-muted-foreground">
                                选这个形象会自动用上面的音色
                              </div>
                            )}

                            {!it.isPublic && (
                              <>
                                <Separator className="mt-auto" />
                                <div className="flex items-center gap-0.5">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-5 w-5"
                                    onClick={() => void toggleEnabled(it)}
                                    title={it.enabled ? '下架（不再出现在口播选形象里）' : '重新上架'}
                                  >
                                    <Power
                                      /* 下架态用主色而不是灰：此时这个按钮是唯一的「回到可用」入口，
                                         灰掉等于让用户以为没救了 */
                                      className={`h-3 w-3 ${it.enabled ? 'text-emerald-600' : 'text-primary'}`}
                                    />
                                  </Button>
                                  {confirmDeleteId === it.id ? (
                                    <div className="ml-auto flex items-center gap-0.5">
                                      <Button
                                        variant="destructive"
                                        size="sm"
                                        className="h-5 px-1.5 text-[10px]"
                                        onClick={() => void doDelete(it.id)}
                                      >
                                        确认删
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-5 px-1 text-[10px]"
                                        onClick={() => setConfirmDeleteId(null)}
                                      >
                                        取消
                                      </Button>
                                    </div>
                                  ) : (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="text-muted-foreground hover:text-destructive ml-auto h-5 w-5"
                                      onClick={() => setConfirmDeleteId(it.id)}
                                      title="删除"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </Button>
                                  )}
                                </div>
                              </>
                            )}
                          </>
                        )}

                        {err && <div className="text-destructive text-[10px] break-all">{err}</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
        </div>
        </TabsContent>

        {/* [v301] 音色：口播的另一半。三条来源（系统池 / 绑定已有 ID / 上传复刻）都在这个 Tab 里 */}
        <TabsContent value="voice">
          <VoiceTab />
        </TabsContent>
      </Tabs>
    </div>
  );
};
