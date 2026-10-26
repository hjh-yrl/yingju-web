/* [v184] 后台「剧本生成流程」页：《爆款短剧 AI 编剧五阶段工作流》的可配置化落地。
 *
 * 形态：一页清单，从上到下依次执行 —— 不做画布（用户明确要求「不需要画布那些」）。
 * 每步能做四件事：开关 / 改步骤名 / 改执行顺序 / 指定该步模型。
 * 点「提示词」跳到任务提示词管理页并带 node 过滤（**引用而非内联**，
 * 避免同一份提示词存两处以后对不上）。
 *
 * ⚠️ 能力边界（页面上也写出来，免得用户以为配不出来是 bug）：
 *   每步「吃上游什么产物、产出写哪张表」由后端 stageCode 决定，后台改不了，也不支持新增阶段。 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Pencil, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { useNavigate } from 'react-router-dom';
import { PROMPT_NODE_OPTIONS, type CatalogModel, type WorkflowStage } from '@/types';

/** 阶段编码 → 产物落点说明（来源 = 后端 ScriptGenOrchestrator 的分派逻辑，非推测） */
const STAGE_OUTPUT: Record<string, string> = {
  brainstorm: '产物 → 项目「一句话概括」+「背景」（选定走向 / 主题内核 / 主角欲望与恐惧）',
  outline: '产物 → 剧本快照 scripts.content.outline（整段文本）',
  beat_sheet: '产物 → 每集「核心冲突」「剧集定位（情绪走势）」「一句话简介（悬念钩子）」',
  draft: '产物 → 每集各幕的正文（scenes.content）',
  polish: '产物 → 精修正文 + 分场摘要 / 场末状态 / 拍摄提示 / 对白整理四个空列',
  /* [v185] 第 6 步「角色描绘」：与逐集生成并行执行 */
  cast_profile: '产物 → 剧本角色信息（角色名 → 外形/气质描述 + 男主角/女主角标签），资产生图直接当提示词用',
};

export default function ScriptWorkflowPage() {
  const [stages, setStages] = useState<WorkflowStage[]>([]);
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<WorkflowStage | null>(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, m] = await Promise.all([
        api.adminListWorkflowStages(),
        // 只取 chat 模型：五阶段全是文本生成，挂个图像模型必然失败
        api.availableModels('chat').catch(() => ({ models: [] as CatalogModel[] })),
      ]);
      setStages([...r.stages].sort((a, b) => a.sortNo - b.sortNo));
      setModels(m.models ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载剧本生成流程失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const enabledCount = useMemo(() => stages.filter((s) => s.enabled === 1).length, [stages]);

  const patch = useCallback(
    async (s: WorkflowStage, body: Parameters<typeof api.adminUpdateWorkflowStage>[1]) => {
      setBusyId(s.id);
      try {
        const r = await api.adminUpdateWorkflowStage(s.id, body);
        setStages((prev) => prev.map((x) => (x.id === r.id ? r : x)).sort((a, b) => a.sortNo - b.sortNo));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '保存失败');
      } finally {
        setBusyId(null);
      }
    },
    [],
  );

  /** 上/下移：只交换相邻两步的 sortNo（不做拖拽 —— 清单式更稳，用户也不要求画布） */
  const move = useCallback(
    async (index: number, dir: -1 | 1) => {
      const other = index + dir;
      if (other < 0 || other >= stages.length) {
        return;
      }
      const a = stages[index];
      const b = stages[other];
      setBusyId(a.id);
      try {
        await api.adminUpdateWorkflowStage(a.id, { sortNo: b.sortNo });
        await api.adminUpdateWorkflowStage(b.id, { sortNo: a.sortNo });
        await load();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '调整顺序失败');
      } finally {
        setBusyId(null);
      }
    },
    [stages, load],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Workflow className="h-5 w-5 text-primary" />
          剧本生成流程
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          从上到下依次执行，关掉的步骤直接跳过。五步全部关闭时，剧本生成会自动回退到「一次调用出全部」的旧方式。
        </p>
      </div>

      {enabledCount === 0 && !loading ? (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-4 text-xs text-amber-900">
            当前所有步骤都已关闭 —— 剧本生成将走旧的单次调用方式（不经过五阶段）。
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">阶段清单（{stages.length} 步）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : null}

          {stages.map((s, i) => (
            <div
              key={s.id}
              className="flex items-start gap-3 rounded-md border bg-card px-3 py-2.5"
              data-testid={`stage-${s.stageCode}`}
            >
              <div className="flex w-6 shrink-0 flex-col items-center pt-0.5">
                <span className="text-[11px] font-medium text-muted-foreground">{i + 1}</span>
                <button
                  type="button"
                  className="mt-1 rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  disabled={i === 0 || busyId !== null}
                  onClick={() => void move(i, -1)}
                  title="上移"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  disabled={i === stages.length - 1 || busyId !== null}
                  onClick={() => void move(i, 1)}
                  title="下移"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{s.stageName}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {s.promptNode}
                  </span>
                  {s.perEpisode === 1 ? (
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                      按集循环
                    </span>
                  ) : null}
                  <span className="text-[10px] text-muted-foreground">
                    模型 {s.modelCode ? s.modelCode : '跟随默认'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{s.stageDesc}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground/80">
                  {STAGE_OUTPUT[s.stageCode]}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Switch
                  checked={s.enabled === 1}
                  disabled={busyId === s.id}
                  onCheckedChange={(v) => void patch(s, { enabled: v ? 1 : 0 })}
                  data-testid={`switch-${s.stageCode}`}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setEditing(s)}
                  data-testid={`edit-${s.stageCode}`}
                >
                  <Pencil className="h-3 w-3" />
                  编辑
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="bg-muted/40">
        <CardContent className="pt-4 text-[11px] leading-relaxed text-muted-foreground">
          <p className="font-medium text-foreground">后台能改的 / 改不了的</p>
          <p className="mt-1">能改：每步的步骤名、执行顺序、开关、挂哪个模型、该步的提示词正文（点「编辑」里的提示词链接跳到任务提示词管理）。</p>
          <p>改不了：每步「吃上游的什么产物、产出写到哪张表」—— 这些由代码决定，因此也不支持新增阶段。这套编剧方法论是一条直线，够用。</p>
        </CardContent>
      </Card>

      {/* 编辑弹窗：只改元数据（步骤名/说明/模型/按集循环），提示词正文跳提示词管理页改 */}
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑步骤 · {editing?.stageName}</DialogTitle>
          </DialogHeader>
          {editing ? (
            <EditForm
              stage={editing}
              models={models}
              onOpenPrompts={(node) => {
                setEditing(null);
                navigate(`/admin/prompt-templates?node=${encodeURIComponent(node)}`);
              }}
              onSave={async (body) => {
                await patch(editing, body);
                setEditing(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const EditForm: React.FC<{
  stage: WorkflowStage;
  models: CatalogModel[];
  onOpenPrompts: (node: string) => void;
  onSave: (body: { stageName: string; stageDesc: string; modelCode: string }) => Promise<void>;
}> = ({ stage, models, onOpenPrompts, onSave }) => {
  const [name, setName] = useState(stage.stageName);
  const [desc, setDesc] = useState(stage.stageDesc ?? '');
  const [model, setModel] = useState(stage.modelCode ?? '');
  const [saving, setSaving] = useState(false);

  const nodeLabel =
    PROMPT_NODE_OPTIONS.find((o) => o.value === stage.promptNode)?.label ?? stage.promptNode;

  return (
    <>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label className="text-xs">步骤名</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} className="h-8 text-sm" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">说明</Label>
          <Textarea
            rows={2}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            className="text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">这一步用哪个模型</Label>
          <Select value={model || '__default__'} onValueChange={(v) => setModel(v === '__default__' ? '' : v)}>
            <SelectTrigger className="h-8 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">跟随默认（script 节点配置）</SelectItem>
              {models.map((m) => (
                <SelectItem key={m.code} value={m.code}>
                  {m.name || m.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">提示词正文</Label>
          <div className="flex items-center justify-between rounded-md border px-2.5 py-2">
            <span className="font-mono text-[11px] text-muted-foreground">{nodeLabel}</span>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => onOpenPrompts(stage.promptNode)}
            >
              去任务提示词管理编辑
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            提示词不在这里内联，跳过去改 —— 同一份提示词只存一处，避免两边对不上。
          </p>
        </div>
      </div>
      <DialogFooter>
        <Button
          size="sm"
          disabled={saving || name.trim().length === 0}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave({ stageName: name.trim(), stageDesc: desc.trim(), modelCode: model });
            } finally {
              setSaving(false);
            }
          }}
        >
          保存
        </Button>
      </DialogFooter>
    </>
  );
};
