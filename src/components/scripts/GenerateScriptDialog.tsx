/* [v135] 剧本生成配置弹框——计划集数 / 是否续写 / LLM 模型选择
   - 计划集数：数值输入（1-99，默认沿用项目设定）
   - 续写开关：开=基于已有剧本继续往下写；关=全新生成
   - LLM 模型：复用 GET /models/available?model_type=chat，默认跟随顶栏全局 LLM 模型
   v52: 新增「自动生成资产」开关（默认开）+ 勾选后显示图像模型选择（type=image）
   [v190] 弹窗退化为**纯设置表单**。用户原话：
     「点击生成剧本之后，直接关闭弹窗，然后在右侧任务栏显示，不要再有个弹窗什么显示后台运行的按钮了」
     → 故删除弹窗内的进度视图（GenerationProgress）与「后台运行 / 取消任务 / 关闭」三个按钮，
       关闭动作由调用方（ScriptEditPage.handleGenerate）在提交瞬间完成；
       进度 / 取消 / 失败原因一律去右侧任务栏（TaskCenter）看
       —— 剧本任务本就按 type=script 出现在那里，且已有「就地二次确认」的取消入口，
          所以这次删除不会造成取消能力缺口。 */
import React, { useEffect, useState } from 'react';
import { Loader2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api } from '@/services/api';
import type { CatalogModel } from '@/types';
import { readGlobalChatModel } from '@/components/common/GlobalModelSelect';

export interface GenerateScriptOptions {
  totalEpisodes: number;
  model?: string;
  continuation: boolean;
  autoAsset?: boolean;
  assetModel?: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultEpisodes: number;
  hasExistingScript: boolean;
  onConfirm: (opts: GenerateScriptOptions) => Promise<void>;
  loading: boolean;
}

export const GenerateScriptDialog: React.FC<Props> = ({ open, onOpenChange, defaultEpisodes, hasExistingScript, onConfirm, loading }) => {
  const [episodes, setEpisodes] = useState(String(defaultEpisodes));
  const [continuation, setContinuation] = useState(false);
  /* [v135] 默认跟随顶栏全局 LLM 模型，未选过则回落 default */
  const [model, setModel] = useState(() => readGlobalChatModel() || 'default');
  const [chatModels, setChatModels] = useState<CatalogModel[]>([]);
  /* v52: 自动资产生成开关 + 图像模型选择 */
  const [autoAsset, setAutoAsset] = useState(true);
  /* [v135] 资产生成默认使用 gpt-image-2 */
  const [assetModel, setAssetModel] = useState('gpt-image-2');
  const [imageModels, setImageModels] = useState<CatalogModel[]>([]);

  useEffect(() => {
    if (open) {
      api.availableModels('chat').then((r) => setChatModels(r.models)).catch(() => setChatModels([]));
      api.availableModels('image').then((r) => {
        const list = r.models || [];
        setImageModels(list);
        /* [v135] 确保选中的模型在列表里，否则回退 default */
        if (assetModel !== 'default' && list.length > 0 && !list.some(m => m.code === assetModel)) {
          setAssetModel('default');
        }
      }).catch(() => setImageModels([]));
    }
  }, [open]);

  /* [v135] 每次打开弹窗时同步顶栏全局 LLM 模型 */
  useEffect(() => {
    if (open) {
      const globalModel = readGlobalChatModel();
      if (globalModel) setModel(globalModel);
      setEpisodes(String(defaultEpisodes));
    }
  }, [open, defaultEpisodes]);

  const handleConfirm = async () => {
    /* [v181] 不再限死最高 99 集：集数由用户自己定，仅保底 ≥1 */
    const n = Math.max(1, Number(episodes) || defaultEpisodes);
    if (continuation && !hasExistingScript) {
      toast.error('当前项目还没有剧本，无法续写，请先全新生成');
      return;
    }
    await onConfirm({
      totalEpisodes: n,
      model: model !== 'default' ? model : undefined,
      continuation,
      autoAsset,
      assetModel: autoAsset && assetModel !== 'default' ? assetModel : undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !loading && onOpenChange(v)}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wand2 className="h-5 w-5 text-primary" /> 生成剧本设置
          </DialogTitle>
          <DialogDescription>配置计划集数、生成模式、使用的 LLM 模型，以及是否自动生成资产。</DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <Label htmlFor="gen-episodes" className="text-sm">计划集数</Label>
            <Input
              id="gen-episodes"
              type="number"
              min={1}
              value={episodes}
              onChange={(e) => setEpisodes(e.target.value)}
              className="px-3"
            />
            {/* [v181] 不再限死 99 集 */}
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-4 py-3">
            <div className="min-w-0">
              <Label className="text-sm">续写模式</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                {continuation ? '基于已有剧本继续往下写，承接角色与剧情' : '从头生成全新剧本'}
              </p>
            </div>
            <Switch checked={continuation} onCheckedChange={setContinuation} disabled={!hasExistingScript} />
          </div>

          <div className="space-y-2">
            <Label className="text-sm">LLM 模型</Label>
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="default">默认模型</SelectItem>
                {chatModels.map((m) => (
                  <SelectItem key={m.code} value={m.code}>
                    {m.name}{m.simulated ? '（演示）' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">选择用于生成剧本的大语言模型。</p>
          </div>

          {/* v52: 自动生成资产开关 + 图像模型选择 */}
          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-4 py-3">
            <div className="min-w-0">
              <Label className="text-sm">自动生成资产</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                {autoAsset ? '剧本生成后自动生成角色/场景/道具资产' : '仅生成剧本，资产稍后手动生成'}
              </p>
            </div>
            <Switch checked={autoAsset} onCheckedChange={setAutoAsset} />
          </div>

          {autoAsset && (
            <div className="space-y-2">
              <Label className="text-sm">资产生成模型</Label>
              <Select value={assetModel} onValueChange={setAssetModel}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">默认图像模型</SelectItem>
                  {imageModels.map((m) => (
                    <SelectItem key={m.code} value={m.code}>
                      {m.name}{m.simulated ? '（演示）' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">选择生成资产（角色立绘 / 场景 / 道具）的图像模型。</p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>取消</Button>
          <Button onClick={handleConfirm} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Wand2 className="h-4 w-4 mr-1.5" />}
            {continuation ? '续写剧本' : '生成剧本'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};