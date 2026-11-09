/* [v294] 管理后台：火山语音合成配置（数字人口播的前置依赖）
 *
 * 🔴 这个页面为什么必须存在：
 *    v293 做数字人口播时，后端在入口处拦了「未配置 TTS」，提示语写的是
 *    「请到后台填入 AppID / AccessToken」—— 但当时后台**没有这个页面**，
 *    表 volc_tts_config 只能靠手工 SQL 写。提示语指路到不存在的入口，
 *    比不提示更糟（用户会怀疑自己没找对地方，实际是根本没做）。
 *    这里补上真实入口。
 *
 * 两套鉴权并存（与 VolcTtsConfig 实体注释一致）：
 *    v1：AppID + AccessToken（头 Authorization: Bearer;  token，**分号**）
 *    v3：单个 ApiKey（头 X-Api-Key）
 *    填了 ApiKey 就走 v3，否则走 v1。所以「试音」按钮必须在，光看字段非空
 *    判断不了 AppID 和 Token 是不是同一个应用的。
 *
 * 交互：不使用 toast/弹窗，状态直接写在卡片上（沿用本项目一贯做法）。 */
import { CheckCircle2, CircleAlert, Database, FlaskConical, Loader2, Mic, Play, RefreshCw, Save, Trash2 } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { api } from '@/services/api';

type Feedback = { kind: 'ok' | 'warn' | 'error'; text: string } | null;

export const VolcTtsPage: React.FC = () => {
  const [appId, setAppId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiKeyResourceId, setApiKeyResourceId] = useState('seed-tts-2.0');
  const [cluster, setCluster] = useState('volcano_tts');
  const [defaultVoice, setDefaultVoice] = useState('zh_female_vv_uranus_bigtts');
  const [enabled, setEnabled] = useState(false);

  const [hasAppId, setHasAppId] = useState(false);
  const [hasAccessToken, setHasAccessToken] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  /* 试音结果：音频地址 + 用户本轮的文本，两者一起展示才知道听的是哪句话 */
  const [testAudio, setTestAudio] = useState<string | null>(null);
  const [testText, setTestText] = useState('你好，我是你的数字人，这段声音就是我要说的话。');

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { config } = await api.adminVolcTtsConfig();
      /* appId 明文回显（只是应用编号，不是密钥，用户要能确认配的是哪个应用）；
         Token / Key 不回显，输入框留空即「不修改」 */
      setAppId(config.appId ?? '');
      setCluster(config.cluster || 'volcano_tts');
      setDefaultVoice(config.defaultVoice || 'zh_female_vv_uranus_bigtts');
      setApiKeyResourceId(config.apiKeyResourceId || 'seed-tts-2.0');
      setEnabled(config.enabled);
      setHasAppId(config.hasAppId);
      setHasAccessToken(config.hasAccessToken);
      setHasApiKey(config.hasApiKey);
      setUpdatedAt(config.updatedAt ?? null);
      setAccessToken('');
      setApiKey('');
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof Error ? e.message : '读取配置失败' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * 清空某一项已保存的凭据。
   *
   * 🔴 为什么需要单独的按钮：保存接口的语义是「留空 = 不修改」，
   * 这让用户填错 Key 后**永远清不掉**（只能拿别的值覆盖）。
   * 后端约定用 "-" 作为「清空」哨兵，这里就发它。
   * 只对「已配置」的项显示按钮，否则点了没意义。
   */
  const handleClear = async (field: 'appId' | 'accessToken' | 'apiKey') => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.saveAdminVolcTtsConfig({ [field]: '-' });
      setFeedback({ kind: res.ready ? 'ok' : 'warn', text: res.message || '已清空' });
      await load();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '清空失败' });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {    e.preventDefault();
    /* 校验放在提交前：v1 走 AppID+Token，v3 走 ApiKey，两条路满足其一即可。
       这里不强制二选一，因为老配置可能是 v1、新配置可能只想填 Key，
       硬性要求「必须都填」会让只走 v3 的人无法保存。 */
    const willHaveAppId = hasAppId || !!appId.trim();
    const willHaveToken = hasAccessToken || !!accessToken.trim();
    const willHaveKey = hasApiKey || !!apiKey.trim();
    if (!willHaveKey && !(willHaveAppId && willHaveToken)) {
      setFeedback({ kind: 'error', text: 'v1 鉴权需同时填 AppID + AccessToken；v3 鉴权填 ApiKey。请至少选一种配齐' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.saveAdminVolcTtsConfig({
        appId: appId.trim() || undefined, /* 留空 = 不修改 */
        accessToken: accessToken.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
        cluster: cluster.trim() || undefined,
        defaultVoice: defaultVoice.trim() || undefined,
        enabled,
        apiKeyResourceId: apiKeyResourceId.trim() || undefined,
      });
      setFeedback({ kind: res.ready ? 'ok' : 'warn', text: res.message || '已保存' });
      setAccessToken('');
      setApiKey('');
      await load();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  /* 试音：真调一次合成。
     为什么不只校验字段非空 —— AppID 与 AccessToken 必须属于同一个应用，
     填错组合时字段全都非空但上游会拒。只有真发一次才暴露。 */
  const handleTest = async () => {
    if (!testText.trim()) {
      setFeedback({ kind: 'error', text: '请先填入要合成的文字' });
      return;
    }
    setTesting(true);
    setFeedback(null);
    setTestAudio(null);
    try {
      const res = await api.testAdminVolcTts({ text: testText.trim(), voiceType: defaultVoice.trim() || undefined });
      if (res.ok && res.audioUrl) {
        setTestAudio(res.audioUrl);
        setFeedback({ kind: 'ok', text: res.message || '语音合成成功' });
      } else {
        setFeedback({ kind: 'error', text: res.message || '试音失败' });
      }
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof Error ? e.message : '试音失败' });
    } finally {
      setTesting(false);
    }
  };

  /* 试音成功后自动播一次：用户点「试音」的意图就是「听一下」，
     还要再点一次播放属于多余步骤。浏览器可能拦截自动播放，
     失败就安静留在播放器上让他自己点（不弹任何提示）。 */
  useEffect(() => {
    if (!testAudio) return;
    const el = audioRef.current;
    if (!el) return;
    el.play().catch(() => {
      /* 自动播放被拦，无副作用 */
    });
  }, [testAudio]);

  const feedbackClass =
    feedback?.kind === 'ok'
      ? 'text-success'
      : feedback?.kind === 'warn'
        ? 'text-amber-600'
        : 'text-destructive';
  const FeedbackIcon = feedback?.kind === 'ok' ? CheckCircle2 : CircleAlert;

  const v3Mode = hasApiKey || !!apiKey.trim();
  const configured = v3Mode || ((hasAppId || !!appId.trim()) && (hasAccessToken || !!accessToken.trim()));

  /* 前端同步做一次「音色 ↔ 资源版本」错配提示。
     后端也有同样校验（保存时返回 warning），这里做是为了**在输入时就看见**，
     不用等保存后才发现——这个错配的报错信息不指向原因，事后排查很费时间。
     🔴 [v294b] 规则必须与后端 voiceResourceMismatch() 逐条对齐，否则会出现
     「页面标红说不行、后端却放行」或者反过来的矛盾提示，比不提示更让人困惑。
     三条规则：
       ① seed-icl-* 是声音复刻专用，只能配 ICL_ 开头的克隆音色；
       ② 2.0 音色（名字带 _bigtts）只能配 seed-tts-2.0；
       ③ 1.0 音色只能配 seed-tts-1.0。 */
  const voiceIsV2 = /_bigtts/.test(defaultVoice);
  const voiceIsIcl = defaultVoice.trim().startsWith('ICL_');
  const resIsV2 = apiKeyResourceId.startsWith('seed-tts-2.0');
  const resIsIcl = apiKeyResourceId.startsWith('seed-icl');
  const v3Mismatch = (() => {
    if (!v3Mode || !defaultVoice.trim()) return null;
    if (resIsIcl && !voiceIsIcl) {
      return `资源版本 ${apiKeyResourceId} 是声音复刻专用，但音色 ${defaultVoice} 不是克隆音色。官方预置音色请把资源版本改成 ${
        voiceIsV2 ? 'seed-tts-2.0' : 'seed-tts-1.0'
      }，否则合成不出声；只有用自己训练的音色（ID 以 ICL_ 开头）才选 seed-icl 系列`;
    }
    if (voiceIsV2 && !resIsV2 && !resIsIcl) {
      return `音色 ${defaultVoice} 是 2.0 音色，资源版本要选 seed-tts-2.0`;
    }
    if (!voiceIsV2 && resIsV2) {
      return `资源版本是 ${apiKeyResourceId}，但音色 ${defaultVoice} 是 1.0 音色，两者不匹配`;
    }
    return null;
  })();

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-balance">语音合成配置</h1>
        <p className="text-sm text-muted-foreground mt-1">
          数字人口播把台词变成声音就靠这里。火山「声音驱动」接口没有文本字段，说什么话完全由音频决定
        </p>
      </div>

      {/* 状态概览：一眼看出「能不能用」和「走哪条鉴权路」 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Mic className="h-4 w-4 text-primary" /> 当前状态
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-1.5" />}
              刷新
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">可用状态</div>
              <div className={`font-medium ${configured && enabled ? 'text-success' : 'text-amber-600'}`}>
                {configured && enabled ? '可用' : enabled ? '已启用但凭据不全' : '未启用'}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">鉴权方式</div>
              <div className="font-mono text-sm">{v3Mode ? 'v3（ApiKey）' : 'v1（AppID + Token）'}</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">默认音色</div>
              <div className="font-mono text-sm">{defaultVoice || '—'}</div>
            </div>
          </div>
          {/* [v294b] 把「还差哪一步」直接写在页面上：
              原来只说「未启用」，管理员不知道是缺凭据还是开关没开，两件事动作完全不同 */}
          {!(configured && enabled) && (
            <div
              data-testid="tts-next-step"
              className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400"
            >
              {!configured
                ? '还差一步：填入 API Key（新版控制台）或 AppID + AccessToken（旧版），然后保存。取 Key 的入口在下方「凭据配置」里的链接。'
                : '还差一步：凭据已就绪，只需把下方「启用语音合成」开关打开。凭据不用重填。'}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 配置表单 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Database className="h-4 w-4 text-primary" /> 凭据配置
            {updatedAt && <span className="text-xs font-normal text-muted-foreground">更新于 {updatedAt}</span>}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-muted-foreground space-y-1">
              <div>
                火山语音有<b className="text-foreground">两套鉴权</b>，填哪套都行：<b className="text-foreground">新版控制台只给 ApiKey</b>（走 v3），
                旧版才给 AppID + AccessToken（走 v1）。两套都填时优先走 v3。
              </div>
              <div>
                取 ApiKey：
                <a
                  href="https://console.volcengine.com/speech/app"
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline underline-offset-2 mx-1"
                >
                  console.volcengine.com/speech/app
                </a>
                （语音技术 → 应用管理 → 语音合成大模型 → 创建/查看应用）
              </div>
              <div>
                查音色 ID：
                <a
                  href="https://console.volcengine.com/speech/new/voices?projectName=default"
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline underline-offset-2 mx-1"
                >
                  音色库
                </a>
                这里的凭据和「火山人像库」的 AK/SK <b className="text-foreground">不是一回事</b>，别互相复制。
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="tts-appid">AppID（v1）</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="tts-appid"
                    value={appId}
                    onChange={(e) => setAppId(e.target.value)}
                    placeholder="火山语音应用编号，形如 1234567890"
                    disabled={saving}
                  />
                  {hasAppId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="shrink-0 text-muted-foreground"
                      onClick={() => void handleClear('appId')}
                      disabled={saving}
                      data-testid="tts-clear-appid"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  只是应用编号、不是密钥，所以明文回显，便于确认配的是哪个应用。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="tts-token">AccessToken（v1）</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="tts-token"
                    type="password"
                    autoComplete="new-password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder={hasAccessToken ? '已配置（留空不修改）' : '与 AppID 配套的 AccessToken'}
                    disabled={saving}
                  />
                  {hasAccessToken && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="shrink-0 text-muted-foreground"
                      onClick={() => void handleClear('accessToken')}
                      disabled={saving}
                      data-testid="tts-clear-token"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  必须与上面的 AppID 属于<b className="text-foreground">同一个应用</b>，填错组合请求会被上游拒。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="tts-apikey">ApiKey（v3，可选）</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="tts-apikey"
                    type="password"
                    autoComplete="new-password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={hasApiKey ? '已配置（留空不修改）' : '填了就走 v3，可替代 AppID + Token'}
                    disabled={saving}
                  />
                  {hasApiKey && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="shrink-0 text-muted-foreground"
                      onClick={() => void handleClear('apiKey')}
                      disabled={saving}
                      data-testid="tts-clear-apikey"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">填了这一项就优先走 v3，v1 的两项可以不管。</p>
              </div>
              {/* 🔴 这一项必须给用户手选，不能藏在代码里：
                  ResourceId 决定「哪些音色能用」+「按哪个商品计费」，
                  选错的表现是直接报错或没声音，而不是音质变差。 */}
              <div className="space-y-2">
                <Label htmlFor="tts-resource">v3 资源版本 X-Api-Resource-Id</Label>
                <select
                  id="tts-resource"
                  value={apiKeyResourceId}
                  onChange={(e) => setApiKeyResourceId(e.target.value)}
                  disabled={saving}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-mono shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <option value="seed-tts-2.0">seed-tts-2.0（配 2.0 音色，名称带 _uranus_bigtts）</option>
                  <option value="seed-tts-1.0">seed-tts-1.0（配 1.0 音色，如 zh_female_qingxin）</option>
                  <option value="seed-icl-2.0">seed-icl-2.0（声音复刻 2.0 克隆音色）</option>
                </select>
                <p className="text-xs text-muted-foreground">
                  必须与音色版本一致：<b className="text-foreground">2.0 音色配 seed-tts-2.0，1.0 音色配 seed-tts-1.0</b>。
                  配错会直接报错，不是音质差一点。若提示「requested resource not granted」，
                  说明该账号没开通这个版本的计费商品，换另一个版本试试。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="tts-voice">默认音色 voice_type</Label>
                <Input
                  id="tts-voice"
                  value={defaultVoice}
                  onChange={(e) => setDefaultVoice(e.target.value)}
                  placeholder="zh_female_vv_uranus_bigtts"
                  className="font-mono text-xs"
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  数字人弹窗里的音色下拉会覆盖这里的默认值；这一项是兜底。
                </p>
                {/* 错配提示：放在音色框正下方，用户改音色时立刻能看到该切哪个资源版本 */}
                {v3Mismatch && (
                  <p className="text-xs text-amber-600" data-testid="tts-voice-mismatch">
                    {v3Mismatch}
                  </p>
                )}
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="tts-cluster">业务集群 cluster</Label>
                <Input
                  id="tts-cluster"
                  value={cluster}
                  onChange={(e) => setCluster(e.target.value)}
                  placeholder="volcano_tts"
                  className="font-mono text-xs"
                  disabled={saving}
                />
                <p className="text-xs text-muted-foreground">
                  大模型语音合成固定 <code className="px-1 rounded bg-muted">volcano_tts</code>，一般不用改。
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Switch checked={enabled} onCheckedChange={setEnabled} id="tts-enabled" />
              <Label htmlFor="tts-enabled" className="cursor-pointer">启用语音合成</Label>
            </div>

            <Separator />

            <div className="flex items-center justify-between gap-4">
              <div className="text-xs text-muted-foreground">
                {configured
                  ? '凭据已齐，保存后数字人口播即可生成有声视频'
                  : 'v1 需 AppID + AccessToken；v3 需 ApiKey。至少配齐一套'}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={() => void handleTest()} disabled={testing || saving || !configured}>
                  {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
                  {testing ? '合成中…' : '试音'}
                </Button>
                <Button type="submit" disabled={saving || loading}>
                  {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                  {saving ? '保存中…' : '保存配置'}
                </Button>
              </div>
            </div>

            {/* 内联反馈（不使用 toast） */}
            {feedback && (
              <div className={`flex items-start gap-2 text-sm ${feedbackClass}`} data-testid="tts-feedback">
                <FeedbackIcon className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{feedback.text}</span>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* 试音：独立卡片，把「听」和「存」分开。配好凭据后第一件事就是听一下对不对 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-primary" /> 试音
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            真调一次火山合成来验凭据 —— 字段全填对但 AppID 和 Token 不属于同一个应用时，只有真发请求才暴露。
            合成成功才计费，失败不扣钱。
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="tts-test-text">试音文字</Label>
            <Input
              id="tts-test-text"
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder="随便写一句，用来听音色"
              maxLength={200}
              disabled={testing}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleTest()}
              disabled={testing || !configured || !testText.trim()}
            >
              {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FlaskConical className="h-4 w-4 mr-2" />}
              {testing ? '合成中…' : '合成并播放'}
            </Button>
            {!configured && <span className="text-xs text-muted-foreground">先配好上面的凭据</span>}
          </div>
          {/* 试音音频：只有合成成功才出现。不加条件渲染的话空 src 会产生一条无意义的请求 */}
          {testAudio && (
            <div className="space-y-2 pt-1" data-testid="tts-test-audio">
              <audio ref={audioRef} src={testAudio} controls className="w-full h-9" />
              <p className="text-xs text-muted-foreground break-all font-mono">{testAudio}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 说明：告诉运营这条链路依赖什么、哪里会卡 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Mic className="h-4 w-4 text-primary" /> 数字人口播怎么用到这份配置
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 font-mono text-xs text-primary">1</span>
            <span>用户在「数字人口播」弹窗输入台词 → 服务端调本页配置的凭据合成语音</span>
          </div>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 font-mono text-xs text-primary">2</span>
            <span>音频落自有存储，得到一个 URL；火山「声音驱动」用这个 URL 决定数字人说什么</span>
          </div>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 font-mono text-xs text-primary">3</span>
            <span>图片 + 音频一起提交给火山，按秒计费（0.3 元/秒），失败不扣钱</span>
          </div>
          <div className="flex items-start gap-3 text-muted-foreground">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              火山上游要能<b className="text-foreground">公网访问</b>图片和音频地址。存储配成本地 localhost 时，
              合成能成功但视频生成会失败（火山取不到文件）。
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
