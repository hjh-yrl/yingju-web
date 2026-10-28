/* 节点6: 配音生成（v54 对接真实 TTS 接口；v56 语速/情感全链路传递 + 显示上游 voice_id） */
import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, AudioLines, Loader2, Pause, Play, RefreshCw, Sparkles, Square, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
/* [v258] 按钮内积分消耗标签（配音固定 2 积分/条） */
import { CREDIT_UNIT, CostTag } from '@/components/common/CostTag';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import type { NodeProps } from './ScriptNode';

/* [v236c] 配音音色（TTS）：与后端 VoiceService.VOICE_MAP 一一对应的 8 项。
   注意：这不是「系统音色库」——音色库存的是给角色声线用的参考音频，没有 voice_id。 */
const TTS_VOICES = ['清亮女声', '温柔女声', '御姐音', '磁性男声', '沉稳男声', '青年男声', '少年音', '童声'];
const EMOTIONS = ['平静', '深情', '激动', '悲伤', '喜悦', '严肃'];

export const VoiceNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { applyBalance } = useApp();
  const [loading, setLoading] = useState(false);
  /* [v59p] 可选配音模型（管理员下发的 tts 模型；simulated=没配 Key 的演示渠道） */
  const [ttsModels, setTtsModels] = useState<{ code: string; name: string; simulated?: boolean }[]>([]);
  const [model, setModel] = useState('');
  useEffect(() => {
    api.availableModels('tts')
      .then((r) => setTtsModels((r.models ?? []).map((m) => ({ code: m.code, name: m.name || m.code, simulated: m.simulated }))))
      .catch(() => undefined);
  }, []);
  const [voice, setVoice] = useState('磁性男声');
  const [emotion, setEmotion] = useState('深情');
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState<string | null>(null);
  // 后端 storyboards 字段可能是 null 或 {}，统一 Array.isArray 兜底
  const storyboards = Array.isArray(project.storyboards) ? project.storyboards : [];

  /* v55: 配音先行扣积分（node=voice，与 callModel 语义一致），成功才继续生成 */
  const consumeVoice = async (): Promise<boolean> => {
    try {
      const res = await api.consume({
        nodeId: 'voice',
        nodeName: '配音生成',
        providerName: 'MiniMax TTS',
        modelName: 'tts-voice',
        projectId: project.id,
      });
      if (!res.success) {
        toast.error(res.error ?? '积分不足或扣费失败，无法生成配音');
        return false;
      }
      if (res.balance != null) applyBalance(res.balance);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '扣费失败');
      return false;
    }
  };

  const generateAll = async () => {
    const targets = storyboards.filter((s) => s.dialogue);
    if (!targets.length) return;
    setLoading(true);
    try {
      if (!(await consumeVoice())) { setLoading(false); return; }
      /* v56: 透传语速与情感（后端落 tts_speed + voice_emotion，音色中文名由后端映射 voice_id） */
      const res = await api.voiceGenerate(project.id, undefined, model || undefined, voice, speed, emotion);
      if (res.success > 0) {
        // 逐镜回写 voiceStatus
        const map = new Map(res.items.map((i) => [i.shotId, i]));
        update({
          storyboards: storyboards.map((s) => {
            const r = map.get(s.id);
            return r ? { ...s, voiceStatus: r.ok ? 'done' : 'failed' } : s;
          }),
        });
        toast.success(`配音完成：成功 ${res.success} / 失败 ${res.failed}${res.simulated ? '（演示模式）' : ''}`);
      } else {
        toast.error(res.items.find((i) => i.error)?.error ?? '配音生成失败');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '配音生成失败');
    }
    setLoading(false);
  };

  const regenerateOne = async (id: string) => {
    try {
      if (!(await consumeVoice())) return;
      const res = await api.voiceGenerate(project.id, [id], model || undefined, voice, speed, emotion);
      if (res.success > 0) {
        update({ storyboards: storyboards.map((s) => (s.id === id ? { ...s, voiceStatus: 'done' } : s)) });
        toast.success('已重新合成该分镜配音');
      } else {
        toast.error(res.items.find((i) => i.error)?.error ?? '重新合成失败');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重新合成失败');
    }
  };

  const doneCount = storyboards.filter((s) => s.voiceStatus === 'done').length;
  const dialogueCount = storyboards.filter((s) => s.dialogue).length;

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="font-semibold flex items-center gap-2">
                <AudioLines className="h-4 w-4 text-primary" /> 配音生成
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                根据分镜对白批量合成配音（{doneCount}/{dialogueCount} 完成）
              </p>
            </div>
            <Button className="shrink-0" onClick={generateAll} disabled={loading || dialogueCount === 0}>
              {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {loading ? '音频模型合成中…' : '一键合成全部配音'}
              {/* [v258] 配音固定 2 积分/条（points_transactions 61 笔全是 2）→ 总价 = 对白数 × 2，可精确算 */}
              {!loading && dialogueCount > 0 && (
                <CostTag
                  credits={dialogueCount * CREDIT_UNIT.voice}
                  hint={`${dialogueCount} 条对白 × 2 积分/条 = ${dialogueCount * CREDIT_UNIT.voice} 积分`}
                />
              )}
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2 border-t border-border">
            <div className="space-y-2">
              <Label>配音模型</Label>
              <Select value={model || '__default__'} onValueChange={(v) => setModel(v === '__default__' ? '' : v)}>
                <SelectTrigger data-testid="voice-model-node"><SelectValue /></SelectTrigger>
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
                <p className="text-[10px] text-amber-600 dark:text-amber-400">暂无 TTS 模型：请先在「模型配置」为语音供应商配置 Key</p>
              ) : (
                <p className="text-[10px] text-muted-foreground">MiniMax 走 t2a_v2；OpenAI 兼容通道走 /audio/speech</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>音色</Label>
              {/* [v236c] 恢复本地常量：系统音色库已改为「名字 + 参考音频」（给角色声线用），
                  不再持有 TTS voice_id，因此不能作为配音音色下拉的数据源。
                  这 8 项与后端 VoiceService.VOICE_MAP 一一对应。 */}
              <Select value={voice} onValueChange={setVoice}>
                <SelectTrigger className="flex-1" data-testid="voice-preset-select"><SelectValue /></SelectTrigger>
                <SelectContent>{TTS_VOICES.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">中文音色名由后端映射上游 voice_id</p>
            </div>
            <div className="space-y-2">
              <Label>情感</Label>
              <Select value={emotion} onValueChange={setEmotion}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{EMOTIONS.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>语速（{speed.toFixed(1)}x）</Label>
              <Slider value={[speed]} min={0.5} max={2} step={0.1} onValueChange={([v]) => setSpeed(v)} />
            </div>
          </div>
        </CardContent>
      </Card>

      {storyboards.filter((s) => s.dialogue).map((sb) => (
        <Card key={sb.id} className="shadow-card">
          <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3">
            <Badge variant="outline" className="shrink-0 font-mono">#{String(sb.shot).padStart(2, '0')}</Badge>
            <div className="flex-1 min-w-0">
              <p className="text-sm leading-relaxed break-words">{sb.dialogue}</p>
              <div className="flex items-center gap-2 mt-2 text-[10px] text-muted-foreground">
                <Volume2 className="h-3 w-3" />
                <span>{voice} · {emotion} · {speed.toFixed(1)}x 语速 · {sb.duration}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {sb.voiceStatus === 'done' ? (
                <>
                  <div className="flex items-center gap-1.5 h-8 px-2 rounded-md border border-border bg-muted w-28 overflow-hidden">
                    <div className="flex items-end gap-[2px] h-4">
                      {[0.4, 0.9, 0.6, 1, 0.5, 0.8, 0.3].map((h, i) => (
                        <span key={i} className={`w-[3px] rounded-sm bg-primary ${playing === sb.id ? 'animate-pulse' : ''}`} style={{ height: `${h * 100}%` }} />
                      ))}
                    </div>
                    {playing === sb.id && <span className="text-[10px] text-primary ml-1">播放中</span>}
                  </div>
                  {sb.voiceUrl ? (
                    <audio
                      id={`voice-audio-${sb.id}`}
                      key={sb.voiceUrl}
                      src={sb.voiceUrl}
                      className="hidden"
                      onPlay={() => setPlaying(sb.id)}
                      onPause={() => setPlaying(null)}
                      onEnded={() => setPlaying(null)}
                    />
                  ) : null}
                  <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => {
                    // 有真实音频则播放/暂停，否则仅切换动画状态
                    if (sb.voiceUrl) {
                      const el = document.getElementById(`voice-audio-${sb.id}`) as HTMLAudioElement | null;
                      if (el) { if (playing === sb.id) { el.pause(); } else { el.play().catch(() => {}); } }
                    } else {
                      setPlaying(playing === sb.id ? null : sb.id);
                    }
                  }} aria-label="播放配音">
                    {playing === sb.id ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  </Button>
                  <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => regenerateOne(sb.id)} aria-label="重新合成">
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                </>
              ) : (
                <Badge variant="outline" className="text-muted-foreground">待合成</Badge>
              )}
            </div>
          </CardContent>
        </Card>
      ))}

      {doneCount === dialogueCount && dialogueCount > 0 && (
        <div className="flex justify-end">
          <Button onClick={advance}>下一节点：字幕生成 <ArrowRight className="h-4 w-4 ml-2" /></Button>
        </div>
      )}
    </div>
  );
};
