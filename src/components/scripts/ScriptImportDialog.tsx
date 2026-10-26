/* v32 新增: 剧本导入弹窗——下载 .docx 模板 + 拖拽/点击上传（.docx/.md/.txt ≤5MB）+ 左右即时预览（字段映射/集幕对白条目）+ 确认导入
   - .docx 前端用 mammoth 提取纯文本做即时预览（后端导入时二次解析校验）
   - 解析规则与后端一致:「第N集」「EP N」分集 /「场景：」开场景 /「人物：台词」「（旁白）」对白行；未识别行归"未分类" */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Download, FileText, FileUp, Loader2, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { refreshTasksNow } from '@/hooks/useTaskCenter'; // [v162] 导入后自动生成资产要立刻出现在任务列表
import { api } from '@/services/api';
import { cn } from '@/lib/utils';
import type { Episode } from '@/types';

/* ---- 前端即时预览解析（与后端 scripts/import 规则保持一致） ---- */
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
  const [previewText, setPreviewText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const previewLines = useMemo(() => (previewText ? parseScriptText(previewText) : []), [previewText]);
  const epCount = previewLines.filter((l) => l.type === 'episode').length;
  const sceneCount = previewLines.filter((l) => l.type === 'scene').length;
  const dialogueCount = previewLines.filter((l) => l.type === 'dialogue').length;
  const unclassified = previewLines.filter((l) => l.type === 'unclassified');

  const reset = useCallback(() => {
    setFile(null);
    setPreviewText('');
    setParsing(false);
    if (inputRef.current) inputRef.current.value = '';
  }, []);

  const acceptFile = useCallback(async (f: File) => {
    const name = f.name.toLowerCase();
    if (!/\.(docx|md|txt)$/.test(name)) { toast.error('仅支持 .docx / .md / .txt 格式'); return; }
    if (f.size > 5 * 1024 * 1024) { toast.error('文件大小超过 5MB 限制'); return; }
    setFile(f);
    setParsing(true);
    try {
      const text = name.endsWith('.docx') ? await extractDocxText(f) : await f.text();
      setPreviewText(text);
      if (!text.trim()) toast.error('未能从文件中解析出文本内容');
    } catch {
      toast.error('文件解析失败，请检查文件是否损坏');
      setPreviewText('');
    }
    setParsing(false);
  }, []);

  const confirmImport = async () => {
    if (!file) return;
    setImporting(true);
    try {
      const r = await api.importScript(projectId, file);
      toast.success(`剧本导入成功：${r.totalEpisodes} 集 / ${r.totalScenes} 幕${r.autoAssetStarted ? '，已开始自动生成资产' : ''}`);
      if (r.autoAssetWarning) toast.warning(r.autoAssetWarning);
      if (r.errors?.length) toast.warning(`${r.errors.length} 行未识别内容已归入未分类`);
      /* [v162] 用户优化点13：「导入剧本自动生成资产要排进去任务列表里面去，然后要立马出现」。
         后端 importScript 内部会顺带启动资产生成任务（autoAssetStarted），
         这里导入成功后**立刻**触发一次任务中心刷新，让该任务即刻出现在右侧列表，
         不必等 5s 轮询周期（用户对「点了没反应」零容忍）。 */
      if (r.autoAssetStarted) void refreshTasksNow();
      onImported(r.episodes ?? []);
      onOpenChange(false);
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '导入失败，请重试');
    }
    setImporting(false);
  };

  const typeBadge: Record<PreviewLine['type'], { label: string; cls: string }> = {
    episode: { label: '集', cls: 'border-primary/40 text-primary' },
    scene: { label: '场景', cls: 'border-primary/30 text-primary/90' },
    dialogue: { label: '对白', cls: 'border-border text-foreground' },
    note: { label: '字段', cls: 'border-primary/30 text-primary/90' },
    unclassified: { label: '未分类', cls: 'border-warning/50 text-warning' },
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) reset(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-4xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>导入剧本</DialogTitle>
          <DialogDescription>下载模板按结构填写后上传，或直接上传 .docx / .md / .txt 剧本文件（≤5MB）</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 顶部操作: 下载模板 + 文件选择 */}
          <div className="flex flex-col md:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              className="gap-1.5"
              onClick={() => { api.downloadScriptTemplate().catch((e) => toast.error(e instanceof Error ? e.message : '模板下载失败')); }}
            >
              <Download className="h-4 w-4" /> 下载模板
            </Button>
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
            {parsing ? (
              <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin text-primary" /> 正在解析文件…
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

          {/* 解析预览: 左字段映射 / 右条目 */}
          {previewLines.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {/* 左: 字段映射与统计 */}
              <div className="md:col-span-2 space-y-3 rounded-lg border border-border bg-card p-3">
                <p className="text-xs font-semibold text-muted-foreground">字段映射规则</p>
                <ul className="space-y-1.5 text-xs text-muted-foreground">
                  <li><span className="text-primary font-medium">「第N集」/「EP N」</span> 行首 → 分集标记</li>
                  <li><span className="text-primary font-medium">「场景：」</span> 行首 → 新幕（幕标题取描述首个分句）</li>
                  <li><span className="text-primary font-medium">「人物：」/「道具：」</span> → 幕的「角色 / 道具」字段（可同行、可在场景前）</li>
                  <li><span className="text-primary font-medium">「（旁白）」</span> 及任意 <span className="font-medium">（标注）</span> → 旁白</li>
                  <li><span className="text-primary font-medium">「角色：台词」</span> → 对白</li>
                  <li>场景描述 / 旁白 / 对白 <span className="font-medium">按原行序拼进幕「内容」</span>（【场景】/ 对白 / 【旁白】）</li>
                  <li>以 <span className="font-medium">|</span> 开头的元标注行 → 跳过</li>
                  <li className="text-warning">其余未识别行 → 归入"未分类"显示</li>
                </ul>
                <div className="pt-2 border-t border-border/60 grid grid-cols-2 gap-2 text-center">
                  <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{epCount}</p><p className="text-[10px] text-muted-foreground">集</p></div>
                  <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{sceneCount}</p><p className="text-[10px] text-muted-foreground">场景</p></div>
                  <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{dialogueCount}</p><p className="text-[10px] text-muted-foreground">对白</p></div>
                  <div className="rounded-md bg-warning/10 py-1.5"><p className="text-base font-bold text-warning">{unclassified.length}</p><p className="text-[10px] text-muted-foreground">未分类</p></div>
                </div>
              </div>
              {/* 右: 解析条目 */}
              <div className="md:col-span-3 rounded-lg border border-border bg-card overflow-hidden flex flex-col">
                <p className="px-3 py-2 text-xs font-semibold text-muted-foreground border-b border-border bg-muted/30">解析条目预览（前 200 条）</p>
                <div className="overflow-y-auto max-h-64 min-w-0">
                  {previewLines.slice(0, 200).map((l) => (
                    <div key={l.line} className="flex items-start gap-2 px-3 py-1.5 border-b border-border/40 last:border-0 text-xs">
                      <span className="text-[10px] text-muted-foreground font-mono shrink-0 w-8 text-right pt-0.5">{l.line}</span>
                      <Badge variant="outline" className={cn('shrink-0 h-5 text-[10px]', typeBadge[l.type].cls)}>{typeBadge[l.type].label}</Badge>
                      <span className="min-w-0 flex-1 break-words">
                        {l.speaker && <span className="font-medium text-foreground">{l.speaker}：</span>}
                        <span className="text-muted-foreground">{l.text.slice(0, 80)}{l.text.length > 80 ? '…' : ''}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={importing}>取消</Button>
          <Button onClick={confirmImport} disabled={!file || parsing || importing || !previewText.trim()}>
            {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileUp className="h-4 w-4 mr-2" />}
            确认导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
