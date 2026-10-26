/**
 * [v236c] 后台 · 系统音色库
 *
 * **一个音色 = 一个名字 + 一段参考音频。** 这是本页唯一的字段语义。
 *
 * 消费端唯一：用户端「资产管理 → 角色 → 年龄段 → 音色」弹窗里的「系统音色」列表。
 * 用户选中后，后台把这里维护的音频写进该年龄段资产的 `assets.voice_url`，
 * 最终作为 Seedance `reference_audio` 交给上游（只给音色/声线，不给台词）。
 *
 * ⚠️ 这里**没有 voice_id / 性别 / 年龄段 / 描述**：那些是 v236b 的错误设计
 * （把音色库当成了 TTS 配音的 voice_id 表）。配音那条链（`shots.tts_voice` → MiniMax）
 * 与「给角色配声线」是两套完全不同的东西，后者要的是音频文件本身。
 *
 * 交互口径遵循本项目约定：**不弹 toast**，操作结果直接反映在列表上，
 * 失败用列表上方的红字条说明（与资产工作台的行内错误一致）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Pencil, Play, Plus, Square, Trash2, Upload } from 'lucide-react';

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/services/api';
import type { VoicePreset, VoicePresetSaveBody } from '@/types';

type Form = { name: string; audioUrl: string; description: string; sortNo: string; status: string };

const EMPTY_FORM: Form = { name: '', audioUrl: '', description: '', sortNo: '0', status: 'enabled' };

const toForm = (v: VoicePreset): Form => ({
  name: v.name ?? '',
  audioUrl: v.audioUrl ?? '',
  description: v.description ?? '',
  sortNo: String(v.sortNo ?? 0),
  status: v.status ?? 'enabled',
});

const toBody = (f: Form): VoicePresetSaveBody => ({
  name: f.name.trim(),
  audioUrl: f.audioUrl.trim(),
  description: f.description.trim(),
  sortNo: Number(f.sortNo) || 0,
  status: f.status === 'disabled' ? 'disabled' : 'enabled',
});

export function VoiceLibraryPage() {
  const [items, setItems] = useState<VoicePreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<VoicePreset | null>(null);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [uploading, setUploading] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<VoicePreset | null>(null);

  /* 试听：同一时刻只播一条，再点同一条即停 */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.adminListVoicePresets();
      setItems(r.items ?? []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /* 卸载时停掉试听，避免离开页面还在响 */
  useEffect(() => () => { audioRef.current?.pause(); }, []);

  const openCreate = () => {
    setEditing(null);
    /* 新音色的排序默认接在最后一个后面（列表已按 sortNo 升序） */
    const last = items.length ? items[items.length - 1] : undefined;
    setForm({ ...EMPTY_FORM, sortNo: String((last?.sortNo ?? 0) + 10) });
    setFormError('');
    setDialogOpen(true);
  };

  const openEdit = (v: VoicePreset) => {
    setEditing(v);
    setForm(toForm(v));
    setFormError('');
    setDialogOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim()) { setFormError('请填写音色名'); return; }
    if (!form.audioUrl.trim()) { setFormError('请先上传这个音色的音频'); return; }
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        await api.adminUpdateVoicePreset(editing.id, toBody(form));
      } else {
        await api.adminCreateVoicePreset(toBody(form));
      }
      setDialogOpen(false);
      /* 保存后直接重拉：列表里立刻能看到新值/新顺序，不靠提示条告知成功 */
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (v: VoicePreset) => {
    const next = v.status === 'disabled' ? 'enabled' : 'disabled';
    /* 乐观更新：开关立刻翻，失败再翻回来 */
    setItems((prev) => prev.map((x) => (x.id === v.id ? { ...x, status: next } : x)));
    try {
      await api.adminUpdateVoicePreset(v.id, { ...toBody(toForm(v)), status: next });
    } catch (e) {
      setItems((prev) => prev.map((x) => (x.id === v.id ? { ...x, status: v.status } : x)));
      setError(e instanceof Error ? e.message : '状态切换失败');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.adminDeleteVoicePreset(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      setDeleteTarget(null);
      setError(e instanceof Error ? e.message : '删除失败');
    }
  };

  const play = (url: string, id: string) => {
    if (!url) return;
    if (playingId === id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const a = new Audio(url);
    audioRef.current = a;
    a.onended = () => setPlayingId(null);
    a.onerror = () => { setPlayingId(null); setError('试听失败：音频无法播放，请检查链接'); };
    setPlayingId(id);
    void a.play().catch(() => { setPlayingId(null); setError('试听失败：浏览器拦截或音频不可用'); });
  };

  const uploadAudio = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    setFormError('');
    try {
      const r = await api.adminUploadAudio(f);
      setForm((prev) => ({ ...prev, audioUrl: r.url }));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '音频上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Mic className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-bold">系统音色库</h2>
        </div>
        <p className="text-sm text-muted-foreground hidden md:block">
          资产管理里「年龄段 → 音色」的可选音色，用户在系统音色和自己上传的音色之间挑
        </p>
        <div className="ml-auto">
          <Button onClick={openCreate} data-testid="voice-add">
            <Plus className="h-4 w-4 mr-1" /> 新增音色
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> 加载中…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed p-16 text-center text-muted-foreground">
          暂无音色，点击右上角「新增音色」上传几段音频
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">排序</TableHead>
                  <TableHead className="w-48">音色名</TableHead>
                  <TableHead>音色描述</TableHead>
                  <TableHead className="w-20">试听</TableHead>
                  <TableHead className="w-20">启用</TableHead>
                  <TableHead className="w-32 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((v) => (
                  <TableRow key={v.id} data-testid={`voice-row-${v.id}`}>
                    <TableCell className="text-muted-foreground">{v.sortNo ?? 0}</TableCell>
                    <TableCell className="font-semibold">
                      <span className={v.status === 'disabled' ? 'text-muted-foreground line-through' : ''}>
                        {v.name}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground" data-testid={`voice-desc-${v.id}`}>
                      {v.description || '—'}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="sm" variant="ghost" className="h-7 px-2"
                        title="试听"
                        disabled={!v.audioUrl}
                        onClick={() => play(v.audioUrl, v.id)}
                        data-testid={`voice-play-${v.id}`}
                      >
                        {playingId === v.id ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={v.status !== 'disabled'}
                        onCheckedChange={() => void toggleStatus(v)}
                        data-testid={`voice-toggle-${v.id}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" className="h-7 px-2"
                          onClick={() => openEdit(v)} data-testid={`voice-edit-${v.id}`}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="sm" variant="outline"
                          className="h-7 px-2 text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(v)} data-testid={`voice-del-${v.id}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* ===== 新增 / 编辑 ===== */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑音色' : '新增音色'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>音色名</Label>
              <Input
                value={form.name}
                placeholder="如：温柔女声"
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                data-testid="voice-form-name"
              />
              <p className="text-[10px] text-muted-foreground">用户端「系统音色」列表里显示的名字</p>
            </div>

            <div className="space-y-1.5">
              <Label>音色音频</Label>
              <div className="flex items-center gap-2">
                <Input
                  value={form.audioUrl}
                  placeholder="上传后自动填入，也可直接粘 URL"
                  className="text-xs"
                  onChange={(e) => setForm({ ...form, audioUrl: e.target.value })}
                  data-testid="voice-form-audio"
                />
                <Button
                  type="button" variant="outline" size="sm" className="shrink-0"
                  disabled={uploading}
                  onClick={() => audioInputRef.current?.click()}
                >
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                </Button>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept=".mp3,.wav,.m4a,.aac,.ogg"
                  className="hidden"
                  data-testid="voice-form-audio-file"
                  onChange={(e) => {
                    void uploadAudio(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                {form.audioUrl && (
                  <Button
                    type="button" variant="outline" size="sm" className="shrink-0"
                    onClick={() => play(form.audioUrl, '__form__')}
                  >
                    {playingId === '__form__'
                      ? <Square className="h-3.5 w-3.5" />
                      : <Play className="h-3.5 w-3.5" />}
                  </Button>
                )}
              </div>
              <p className="text-[10px] text-muted-foreground">
                mp3 / wav / m4a / aac / ogg，≤20MB；至少 2 秒，超过 5 秒只保留前 5 秒
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>音色描述</Label>
              <Input
                value={form.description}
                placeholder="如：低厚温润、带细碎颗粒感的中年男声（可留空）"
                maxLength={255}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                data-testid="voice-form-desc"
              />
              <p className="text-[10px] text-muted-foreground">
                给选音色的人看的一句话；只在后台列表和资产「选择系统音色」弹窗里展示，不写进提示词
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>排序</Label>
              <Input
                value={form.sortNo}
                inputMode="numeric"
                onChange={(e) => setForm({ ...form, sortNo: e.target.value.replace(/[^\d]/g, '') })}
              />
              <p className="text-[10px] text-muted-foreground">小的排在前面</p>
            </div>

            {formError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
            <Button onClick={() => void submit()} disabled={saving} data-testid="voice-form-save">
              {saving && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除音色「{deleteTarget?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后用户端不再可选。已经选过这个音色的角色年龄段不受影响（它们各自持有音频地址）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()}>删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
