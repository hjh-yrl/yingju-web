/* v32 新增: 剧本导入弹窗
   [v275] 改为「两段式」：选文件 → 后端识别（正则优先，正则明显认不全才用大模型理解）→ 预览 → 确认落库。
   - 为什么不再在前端本地预览：本地预览是第二套解析规则，和后端只要有一点偏差，
     用户看到的就是「预览里有 3 集、导进来只有 1 集」。识别结果现在只有**后端一份真相**。
   - 预览阶段**不写库**：识别成什么样，用户可以看清楚再决定要不要覆盖现有剧本。
   - 交互反馈一律用界面状态表达（识别中/已识别/AI 理解/警告条），不弹 toast。 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardPaste, FileText, FileUp, Loader2, Sparkles, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { CREDIT_UNIT } from '@/components/common/CostTag';
import { refreshTasksNow } from '@/hooks/useTaskCenter'; // [v162] 导入后自动生成资产要立刻出现在任务列表
import { api } from '@/services/api';
import { cn } from '@/lib/utils';
import type { Episode, ScriptPreviewResp } from '@/types';
/* [v280] 标签编辑器：识别结果里的标签可在这里增删，随 body 一起落库 */
import { ScriptTagsEditor } from '@/components/scripts/ScriptTagsEditor';

/* ---- 前端即时预览解析（与后端 scripts/import 规则保持一致） ----
   [v275] 弹窗自身已不再使用（识别统一走后端），但 AI 助手拖入剧本时要**立刻**在卡上显示
   「解析出几集」，不能等一次网络往返，所以保留并继续导出。 */
export interface PreviewLine {
  line: number;
  type: 'episode' | 'scene' | 'dialogue' | 'note' | 'unclassified';
  episodeNo: number | null;
  sceneNo: number | null;
  speaker: string;
  text: string;
}

const RE_EPISODE = /^\s*(?:第\s*(\d+)\s*集|EP\s*(\d+)|Episode\s*(\d+))\s*[：:]?\s*(.*)$/i;
const RE_SCENE = /^\s*(?:场景|Scene)\s*[：:]\s*(.+)$/i;
// [v133g] 人物 / 道具 → 幕的结构化字段（后端映射到 characters / props，不是对白，也不该算「未分类」）
const RE_CHARS = /^\s*人物\s*[：:]\s*(.+)$/;
const RE_PROPS = /^\s*道具\s*[：:]\s*(.+)$/;
const RE_DIALOGUE = /^\s*(?!场景|Scene|人物|道具|第)([^：:]{1,20})\s*[：:]\s*(.+)$/;
// [v133g] 扩旁白关键词 + 兜底匹配任意（xxx）格式（排除注/备注等元标注）
const RE_NARRATION = /^\s*[（(]\s*(?:旁白|画外音|OS|VO|系统提示音|系统提示|内心独白|独白)\s*[)）]\s*(.+)$/i;
const RE_NARRATION_FB = /^\s*[（(]\s*([^)）]+)\s*[)）]\s*(.+)$/i;
const RE_NARR_SKIP_KEY = /^(?:注|备注|说明|提示|Tips?|Note)$/i;
/** [v133g] 元标注行（以 | 开头），跳过 */
const RE_META = /^\s*\|/;

export function parseScriptText(raw: string): PreviewLine[] {
  const lines = raw.split(/\r?\n/);
  const out: PreviewLine[] = [];
  let curEp: number | null = null;
  let curScene: number | null = null;
  let sceneCounter = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;
    const n = i + 1;
    const mEp = trimmed.match(RE_EPISODE);
    if (mEp && !/场景|人物|道具/.test(trimmed)) {
      curEp = Number(mEp[1] ?? mEp[2] ?? mEp[3] ?? 0) || out.filter((x) => x.type === 'episode').length + 1;
      sceneCounter = 0;
      curScene = null;
      out.push({ line: n, type: 'episode', episodeNo: curEp, sceneNo: null, speaker: '', text: mEp[4]?.trim() || `第${curEp}集` });
      continue;
    }
    const mSc = trimmed.match(RE_SCENE);
    if (mSc) {
      sceneCounter += 1;
      curScene = sceneCounter;
      // [v133g] 场景行内可能夹带「道具：xxx」，拆出来：标题取纯净描述，道具另起一行显示
      let scTitle = mSc[1].trim();
      let inlineProps = '';
      const propIdx = scTitle.indexOf('道具：') >= 0 ? scTitle.indexOf('道具：') : scTitle.indexOf('道具:');
      if (propIdx >= 0) {
        inlineProps = scTitle.substring(propIdx).replace(/^道具[：:]\s*/, '').trim();
        scTitle = scTitle.substring(0, propIdx).trim();
      }
      out.push({ line: n, type: 'scene', episodeNo: curEp, sceneNo: curScene, speaker: '', text: scTitle });
      if (inlineProps) {
        out.push({ line: n, type: 'note', episodeNo: curEp, sceneNo: curScene, speaker: '道具', text: inlineProps });
      }
      continue;
    }
    // [v133g] 人物 / 道具 → 归入幕的字段（此前落到「未分类」，看着像没识别出来）
    const mCh = trimmed.match(RE_CHARS);
    if (mCh) {
      out.push({ line: n, type: 'note', episodeNo: curEp, sceneNo: curScene, speaker: '人物', text: mCh[1].trim() });
      continue;
    }
    const mPr = trimmed.match(RE_PROPS);
    if (mPr) {
      out.push({ line: n, type: 'note', episodeNo: curEp, sceneNo: curScene, speaker: '道具', text: mPr[1].trim() });
      continue;
    }
    // [v133g] 旁白匹配：精确关键词 → 兜底（任意括号且非元标注）
    let mNa = trimmed.match(RE_NARRATION);
    if (!mNa) {
      const mNaFb = trimmed.match(RE_NARRATION_FB);
      if (mNaFb && !RE_NARR_SKIP_KEY.test(mNaFb[1].trim())) {
        mNa = mNaFb;
      }
    }
    if (mNa) {
      const narrContent = mNa.length > 2 ? mNa[2].trim() : mNa[1].trim();
      out.push({ line: n, type: 'dialogue', episodeNo: curEp, sceneNo: curScene, speaker: '旁白', text: narrContent });
      continue;
    }
    // [v133g] 元标注行（|（注：...）等）直接跳过
    if (RE_META.test(trimmed)) continue;
    const mDl = trimmed.match(RE_DIALOGUE);
    if (mDl && curScene !== null) {
      out.push({ line: n, type: 'dialogue', episodeNo: curEp, sceneNo: curScene, speaker: mDl[1].trim(), text: mDl[2].trim() });
      continue;
    }
    out.push({ line: n, type: 'unclassified', episodeNo: curEp, sceneNo: curScene, speaker: '', text: trimmed });
  }
  return out;
}

/** 提取 .docx 纯文本（mammoth，浏览器端）
 *  [v255] 改为 export：AI 助手拖入剧本时复用同一套提取逻辑，
 *  避免两处各写一份导致「弹窗能解析、助手解析不了」的不一致。 */
export async function extractDocxText(file: File): Promise<string> {
  const mammoth = await import('mammoth/mammoth.browser');
  const buf = await file.arrayBuffer();
  const r = await (mammoth as unknown as { extractRawText: (o: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }> }).extractRawText({ arrayBuffer: buf });
  return r.value ?? '';
}

interface ScriptImportDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  onImported: (episodes: Episode[]) => void;
}

export const ScriptImportDialog: React.FC<ScriptImportDialogProps> = ({ open, onOpenChange, projectId, onImported }) => {
  const [file, setFile] = useState<File | null>(null);
  /* [v279] 两种来源：上传文档（docx/md/txt）或直接粘贴文字。
     为什么要两种：① 编剧手里常常只有一段聊天记录/Obsidian 笔记里的文字，为它专门存个文件很别扭；
     ② 反过来，Word/Markdown 剧本又只能走文件。两条路都通到同一个识别接口，结果与计费完全一致。
     （PDF 不做：用户明确要求「不用支持PDF」—— 扫描件抽不出字，能抽的另存 docx 更快。） */
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [pasteText, setPasteText] = useState('');
  /* [v275] 识别中 / 识别结果 / 落库中的三态取代了原来的本地解析预览 */
  const [recognizing, setRecognizing] = useState(false);
  const [slowHint, setSlowHint] = useState(false);
  const [preview, setPreview] = useState<ScriptPreviewResp | null>(null);
  const [errText, setErrText] = useState('');
  const [importing, setImporting] = useState(false);
  /* 导入成功但有需要用户知悉的信息（资产没启动 / 有行没归入幕）时，不关闭弹窗、不用 toast，
     就在弹窗里留一条说明 —— 顺手把 preview 清掉，避免「再点一次又导一遍」。 */
  const [doneNote, setDoneNote] = useState('');
  /* [v275c] 导入后是否顺带生成资产图。**必须显式可关、并且标价**：
     2026-10-29 实测事故 —— 预览页只写了「本次识别未消耗积分」，确认后后端按默认
     autoAssets=true 自动潜发资产，2 集 3 幕的剧本一次扣掉 1400 积分（200/张 × 7），
     用户点「确认导入」前完全不知道还要花这笔钱。
     现在默认仍勾选（保持「导入即建资产」的既有产品行为），但把单价亮出来、允许取消。 */
  const [autoAssets, setAutoAssets] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /* 慢速提示：大模型理解要 10~60 秒，超过 4 秒还没回来就说明这条剧本没走正则，
     得让用户知道不是卡死了（否则用户会以为界面挂了） */
  const slowTimer = useRef<number | null>(null);

  const clearSlowTimer = () => {
    if (slowTimer.current !== null) {
      window.clearTimeout(slowTimer.current);
      slowTimer.current = null;
    }
  };

  const reset = useCallback(() => {
    clearSlowTimer();
    setFile(null);
    setPasteText('');
    setMode('file');
    setPreview(null);
    setRecognizing(false);
    setSlowHint(false);
    setErrText('');
    setDoneNote('');
    if (inputRef.current) inputRef.current.value = '';
  }, []);

  useEffect(() => () => clearSlowTimer(), []);

  const acceptFile = useCallback(async (f: File) => {
    const name = f.name.toLowerCase();
    if (!/\.(docx|md|txt)$/.test(name)) { setErrText('仅支持 .docx / .md / .txt 格式，也可以直接粘贴剧本文字'); return; }
    if (f.size > 5 * 1024 * 1024) { setErrText('文件大小超过 5MB 限制'); return; }
    setFile(f);
    setPreview(null);
    setErrText('');
    setDoneNote('');
    setRecognizing(true);
    setSlowHint(false);
    clearSlowTimer();
    slowTimer.current = window.setTimeout(() => setSlowHint(true), 4000);
    try {
      const r = await api.importScriptPreview(projectId, f);
      setPreview(r);
    } catch (e) {
      setErrText(e instanceof Error ? e.message : '识别失败，请重试');
    } finally {
      clearSlowTimer();
      setSlowHint(false);
      setRecognizing(false);
    }
  }, [projectId]);

  /* [v279] 粘贴文字 → 识别。与文件走同一个后端链路（正则优先 / 认不全才用大模型 / 同样计费与缓存），
     所以预览页的文案、计费提示、结构预览都不用另写一套。 */
  const recognizeText = useCallback(async () => {
    const text = pasteText.trim();
    if (!text) { setErrText('请先粘贴剧本文字'); return; }
    setFile(null);
    setPreview(null);
    setErrText('');
    setDoneNote('');
    setRecognizing(true);
    setSlowHint(false);
    clearSlowTimer();
    slowTimer.current = window.setTimeout(() => setSlowHint(true), 4000);
    try {
      const r = await api.importScriptPreviewText(projectId, text);
      setPreview(r);
    } catch (e) {
      setErrText(e instanceof Error ? e.message : '识别失败，请重试');
    } finally {
      clearSlowTimer();
      setSlowHint(false);
      setRecognizing(false);
    }
  }, [pasteText, projectId]);

  const confirmImport = async () => {
    if (!preview) return;
    /* 来源名：文件用文件名；粘贴用固定名字（落库写进 scripts 快照，用户以后能看出这条剧本怎么来的） */
    const sourceName = mode === 'paste' ? '粘贴的剧本' : (file?.name ?? '剧本导入');
    setImporting(true);
    setErrText('');
    try {
      const r = await api.importScriptCommit({
        projectId,
        sourceName,
        engine: preview.engine,
        body: preview.body,
        /* [v275c] 显式传勾选值。传 undefined 会让后端走默认 true —— 用户取消了勾选却照样花钱，
           这就是 2026-10-29 那次 1400 积分误扣的同款bug，必须传确定的布尔值。 */
        autoAssets,
      });
      /* [v162] 用户优化点13：「导入剧本自动生成资产要排进去任务列表里面去，然后要立马出现」。
         后端 commit 内部会顺带启动资产生成任务，这里导入成功后**立刻**触发一次任务中心刷新，
         让该任务即刻出现在右侧列表，不必等 5s 轮询周期。 */
      if (r.autoAssetStarted) void refreshTasksNow();
      onImported(r.episodes ?? []);
      const notes = [
        r.autoAssetWarning,
        r.errors?.length ? `${r.errors.length} 行内容没能归入任何一幕，已放进「未分类」` : '',
      ].filter(Boolean);
      setPreview(null);           /* 防重复导入 */
      if (notes.length) {
        setDoneNote(notes.join('；'));
        setImporting(false);
        return;
      }
      onOpenChange(false);
      reset();
    } catch (e) {
      setErrText(e instanceof Error ? e.message : '导入失败，请重试');
    }
    setImporting(false);
  };

  const closing = () => { onOpenChange(false); reset(); };

  const scenesOf = (ep: ScriptPreviewResp['body']['episodes'][number]) => ep.scenes ?? [];

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) closing(); else onOpenChange(true); }}>
      {/* [v275b] 说明只留「格式 + 大小上限」这一句。
          用户原话：「不要删完一整段，前面那个大小提醒还是要的」——
          后半段那些「走规则识别不消耗积分 / 按 token 计费 / 确认前不改内容」属于标注，已删；
          但这句是**能不能传**的硬约束，缺了用户会拿 PDF 来试。
          注意：去掉 DialogDescription 后 Radix 会往控制台打 error，所以这里保留它、只精简内容。 */}
      <DialogContent
        /* [v279] 弹窗改成「头/脚固定、中间滚动」：加了粘贴模式后内容更高，
           原来整体 overflow-y-auto 会把「确认导入」按钮顶出可视区（900px 高的屏上会被裁掉半截）。
           🔴 DialogContent 默认是 grid，这里用 flex 覆盖；改完必须量一下 position 仍是 fixed（别掉进文档流）。 */
        className="max-w-[calc(100%-2rem)] md:max-w-4xl max-h-[90dvh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>导入剧本</DialogTitle>
          <DialogDescription>上传 .docx / .md / .txt 剧本文件（≤5MB），或直接粘贴剧本文字</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 overflow-y-auto min-h-0 pr-1 -mr-1">
          {/* [v279] 来源二选一：上传文档 / 粘贴文字。
              用 Tabs 而不是两个并排区域 —— 两者是互斥的输入方式，同时摆出来只会让用户犹豫点哪个。
              切换时清掉上一次的识别结果：否则会出现「看到的是 A 的预览、确认的是 B」的错位。 */}
          <Tabs
            value={mode}
            onValueChange={(v) => {
              const next = v === 'paste' ? 'paste' : 'file';
              if (next !== mode) {
                setMode(next);
                setPreview(null);
                setErrText('');
                setDoneNote('');
              }
            }}
            className="space-y-3"
          >
            <TabsList className="h-8">
              <TabsTrigger value="file" className="h-6 gap-1 text-xs">
                <FileUp className="h-3.5 w-3.5" />
                上传文档
              </TabsTrigger>
              <TabsTrigger value="paste" className="h-6 gap-1 text-xs">
                <ClipboardPaste className="h-3.5 w-3.5" />
                粘贴文字
              </TabsTrigger>
            </TabsList>

            <TabsContent value="file" className="mt-0 space-y-2">
              {/* [v275b] 去掉「下载模板」按钮。
                  用户原话：「现在已经能自行理解了，还需要下载模板这个按钮吗」—— 确实不需要了：
                  模板的唯一作用是把剧本写成**行首规则**能认的样子（从而走零成本识别），
                  而现在识别不准会自动上大模型，用户没必要先按模板改写一遍。
                  真要一份模板也不缺入口：剧本页的「导出 Word」导出的就是标准模板格式
                  （已验证「导出 → 原样导入」闭环），比这个按钮更贴合「拿现有剧本当模板」的用法。
                  后端 /script/template 接口保留不动（删接口属于破坏性改动，且导出/助手侧仍可能复用）。 */}
              <div className="flex flex-col md:flex-row gap-2">
                <Button type="button" variant="outline" className="gap-1.5" onClick={() => inputRef.current?.click()}>
                  <FileUp className="h-4 w-4" /> 选择文件
                </Button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".docx,.md,.txt"
                  className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void acceptFile(f); }}
                />
              </div>

              {/* 拖拽上传区 */}
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void acceptFile(f);
                }}
                className={cn(
                  'rounded-lg border-2 border-dashed p-6 text-center transition-colors cursor-pointer',
                  dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-muted/50',
                )}
                onClick={() => inputRef.current?.click()}
              >
                {recognizing ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 text-sm text-muted-foreground">
                    <div className="flex items-center gap-2">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                      {slowHint ? '大模型正在理解剧本…' : '正在识别剧本…'}
                    </div>
                    {slowHint && <p className="text-xs text-muted-foreground/80">大模型正在理解剧本，通常 10 秒左右、长剧本更久（按 token 计费，结果页会显示本次消耗）</p>}
                  </div>
                ) : file ? (
                  <div className="flex items-center justify-center gap-2 text-sm">
                    <FileText className="h-5 w-5 text-primary" />
                    <span className="font-medium truncate max-w-[240px]">{file.name}</span>
                    <Badge variant="secondary">{(file.size / 1024).toFixed(0)} KB</Badge>
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={(e) => { e.stopPropagation(); reset(); }}>重新选择</Button>
                  </div>
                ) : (
                  <div className="space-y-1.5 text-sm text-muted-foreground">
                    <UploadCloud className="h-7 w-7 mx-auto text-primary/60" />
                    <p>拖拽文件到此处，或点击选择</p>
                    <p className="text-xs">支持 .docx / .md / .txt，单文件不超过 5MB</p>
                  </div>
                )}
              </div>
            </TabsContent>

            <TabsContent value="paste" className="mt-0 space-y-2">
              <Textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'把剧本文字粘贴到这里，格式随意 ——\n按模板写的（第1集 / 场景： / 人物：）走规则识别、不花积分；\n自由格式会自动用大模型理解。'}
                className="min-h-[220px] resize-y font-mono text-xs leading-relaxed"
                disabled={recognizing || importing}
                data-testid="paste-textarea"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => void recognizeText()}
                  disabled={!pasteText.trim() || recognizing || importing}
                  data-testid="paste-recognize"
                >
                  {recognizing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {recognizing ? '识别中…' : '识别文字'}
                </Button>
                <span className="text-xs text-muted-foreground" data-testid="paste-count">
                  已粘贴 {pasteText.length} 字
                </span>
                {pasteText && !recognizing && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => { setPasteText(''); setPreview(null); setDoneNote(''); }}>
                    清空
                  </Button>
                )}
              </div>
              {recognizing && slowHint && (
                <p className="text-xs text-muted-foreground/80">
                  大模型正在理解剧本，通常 10 秒左右、长剧本更久（按 token 计费，结果页会显示本次消耗）
                </p>
              )}
            </TabsContent>
          </Tabs>

          {/* 错误：内联展示，不弹窗 */}
          {errText && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {errText}
            </div>
          )}

          {/* 导入完成但有事要说明（资产未启动 / 有内容未归入幕） */}
          {doneNote && (
            <div className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning">
              已导入，但需要你知道：{doneNote}
            </div>
          )}

          {/* 识别结果 */}
          {preview && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={cn('h-6 gap-1 text-[11px]',
                  preview.engine === 'ai' ? 'border-primary/50 text-primary' : 'border-border text-muted-foreground')}>
                  {preview.engine === 'ai' ? <><Sparkles className="h-3 w-3" /> 大模型理解</> : '规则识别'}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  共 {preview.totalLines} 行，其中 {preview.unclassified} 行未归入幕
                </span>
                {/* [v275] 智能识别要花积分：诚实标出这次到底花了多少、余额剩多少。
                    走规则识别（模板格式）恒为 0，AI 没被采用时后端已全额退回，所以直接不显示。 */}
                {preview.aiCredits > 0 ? (
                  <span className="text-xs text-warning">
                    本次智能识别消耗 {preview.aiCredits} 积分（{preview.aiTokens} tokens），余额 {preview.balance}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">本次识别未消耗积分</span>
                )}
              </div>
              {preview.aiNote && (
                <p className="text-xs text-muted-foreground leading-relaxed">{preview.aiNote}</p>
              )}
              {preview.warnings?.length > 0 && (
                <div className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning space-y-1">
                  {preview.warnings.map((w) => <p key={w}>{w}</p>)}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                {/* 左: 统计 */}
                <div className="md:col-span-2 space-y-3 rounded-lg border border-border bg-card p-3">
                  <p className="text-xs font-semibold text-muted-foreground">识别结果</p>
                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{preview.totalEpisodes}</p><p className="text-[10px] text-muted-foreground">集</p></div>
                    <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{preview.totalScenes}</p><p className="text-[10px] text-muted-foreground">幕</p></div>
                    <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{preview.totalDialogues}</p><p className="text-[10px] text-muted-foreground">对白</p></div>
                    <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{preview.totalChars}</p><p className="text-[10px] text-muted-foreground">人物</p></div>
                    <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{preview.totalProps}</p><p className="text-[10px] text-muted-foreground">道具</p></div>
                    <div className={cn('rounded-md py-1.5', preview.unclassified ? 'bg-warning/10' : 'bg-muted/40')}>
                      <p className={cn('text-base font-bold', preview.unclassified ? 'text-warning' : 'text-muted-foreground')}>{preview.unclassified}</p>
                      <p className="text-[10px] text-muted-foreground">未归入幕</p>
                    </div>
                  </div>
                  {/* [v280] 识别出的剧本标签：在这里就能改，确认后随 body 一起落库。
                      放在「覆盖说明」之前 —— 标签是结果的一部分，不是操作选项。 */}
                  <div className="space-y-1.5 pt-1 border-t border-border/60">
                    <p className="text-xs font-semibold text-muted-foreground">剧本标签</p>
                    <ScriptTagsEditor
                      value={preview.body.tags ?? []}
                      onChange={(next) =>
                        setPreview((p) => (p ? { ...p, body: { ...p.body, tags: next } } : p))
                      }
                    />
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground pt-1 border-t border-border/60">
                    确认导入会<strong className="font-medium text-foreground">按集号覆盖</strong>现有剧本。
                    导入前会自动存一版历史版本，导错了可以在剧本页「历史版本」里回滚。
                  </p>
                  {/* [v275c] 自动生成资产是一个**真正扣费**的动作（200 积分/张），
                      必须在点确认之前让用户看见并能否决 —— 这是 2026-10-29 那次 1400 积分误扣的直接教训。 */}
                  <label
                    htmlFor="import-auto-assets"
                    className="flex items-start gap-2 pt-2 border-t border-border/60 cursor-pointer select-none"
                  >
                    <Checkbox
                      id="import-auto-assets"
                      className="mt-0.5"
                      checked={autoAssets}
                      onCheckedChange={(v) => setAutoAssets(v === true)}
                    />
                    <span className="text-[11px] leading-snug text-muted-foreground">
                      同时生成资产图
                      <span className="text-foreground font-medium">（{CREDIT_UNIT.asset} 积分/张）</span>
                      <span className="block text-muted-foreground/80">按剧本里的人物 / 道具 / 场地逐张生成</span>
                    </span>
                  </label>
                </div>

                {/* 右: 结构预览（集 → 幕） */}
                <div className="md:col-span-3 rounded-lg border border-border bg-card overflow-hidden flex flex-col">
                  <p className="px-3 py-2 text-xs font-semibold text-muted-foreground border-b border-border bg-muted/30">
                    结构预览
                  </p>
                  <div className="overflow-y-auto max-h-64 min-w-0 divide-y divide-border/40">
                    {preview.body.episodes.map((ep) => (
                      <div key={`ep-${ep.episodeNo}`} className="px-3 py-2">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-semibold text-foreground">第{ep.episodeNo}集</span>
                          <span className="text-[11px] text-muted-foreground truncate">{ep.title}</span>
                          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{scenesOf(ep).length} 幕</span>
                        </div>
                        <div className="mt-1 space-y-1">
                          {scenesOf(ep).map((sc, i) => (
                            <div key={`sc-${ep.episodeNo}-${i}`} className="flex items-start gap-1.5 text-[11px]">
                              <span className="shrink-0 font-mono text-muted-foreground/70 pt-px">{i + 1}</span>
                              <span className="min-w-0 flex-1">
                                <span className="font-medium text-foreground">{sc.title || '未命名幕'}</span>
                                {sc.chars?.length > 0 && (
                                  <span className="text-muted-foreground"> · 人物 {sc.chars.join('/')}</span>
                                )}
                                <span className="text-muted-foreground/80"> · {sc.dialogues?.length ?? 0} 条对白</span>
                                <span className="block truncate text-muted-foreground/70">
                                  {(sc.content ?? '').split('\n').slice(0, 2).join(' / ').slice(0, 70)}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2 shrink-0">
          <Button variant="outline" onClick={closing} disabled={importing}>
            {doneNote ? '关闭' : '取消'}
          </Button>
          {/* [v279] 禁用条件只看「有没有识别结果」—— 粘贴模式没有 file，
              之前写成 `!file || !preview` 会让粘贴路径的确认按钮永远点不动。 */}
          <Button onClick={confirmImport} disabled={!preview || recognizing || importing}>
            {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileUp className="h-4 w-4 mr-2" />}
            确认导入{preview ? `（${preview.totalEpisodes} 集 / ${preview.totalScenes} 幕）` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
