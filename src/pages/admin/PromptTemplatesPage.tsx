/* [v78] admin 各任务提示词管理：按任务节点维护模板，生成链路按模板渲染
 *  [v79] 资产生图按资产类型拆三类（角色/场地/道具）+ 用途双维度（generate 生成拼接 / expand 提取输出格式） */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileCode2, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { PROMPT_NODE_OPTIONS, PROMPT_PURPOSE_OPTIONS, type PromptTemplate } from '@/types';

const NODE_LABEL: Record<string, string> = Object.fromEntries(
  PROMPT_NODE_OPTIONS.map((o) => [o.value, o.label]),
);
const PURPOSE_LABEL: Record<string, string> = Object.fromEntries(
  PROMPT_PURPOSE_OPTIONS.map((o) => [o.value, o.label]),
);

/* [v79] 资产生图三类资产节点（快捷 tab） */
const ASSET_NODES = ['asset_character', 'asset_location', 'asset_prop'];
const ASSET_NODE_LABEL: Record<string, string> = {
  asset_character: '角色',
  asset_location: '场地',
  asset_prop: '道具',
};

/* [v183] 各节点可用占位符说明：后台改模板时必须知道每个 {xxx} 会被替换成什么。
   来源 = 后端各节点 applyOrDefault/renderCustom 调用点逐个核对，非推测。
   规则：写法是 {key}（花括号内只有单词字符）；未在本表中的 {xxx} 会原样残留在提示词里，不报错。
   模板里的 JSON 片段（如 {"shots":[...]}）不会被误替换，因为 {" 不构成 {key}。 */
interface PlaceholderDoc {
  key: string;
  desc: string;
}
const NODE_PLACEHOLDERS: Record<string, PlaceholderDoc[]> = {
  /* ---- 资产图像提示词（generate=生成拼接 / expand=提取输出格式，两个用途共用同一组占位符）---- */
  asset_character: [
    { key: 'kind', desc: '资产类型中文标签，固定为「人物」' },
    { key: 'name', desc: '资产名称（角色名）' },
    { key: 'enName', desc: '资产英文名；未填写时为空串（模板可让模型自行翻译）' },
    { key: 'content', desc: '资产描述原文（用户填写的角色描述 / 剧情）' },
    { key: 'style', desc: '视觉风格后缀，形如「，画面风格：写实电影感，自然光影」；项目未选风格时为空' },
  ],
  asset_location: [
    { key: 'kind', desc: '资产类型中文标签，固定为「场地」' },
    { key: 'name', desc: '资产名称（场地名）' },
    { key: 'enName', desc: '资产英文名；未填写时为空串' },
    { key: 'content', desc: '资产描述原文（场地描述）' },
    { key: 'style', desc: '视觉风格后缀；项目未选风格时为空' },
  ],
  asset_prop: [
    { key: 'kind', desc: '资产类型中文标签，固定为「道具」' },
    { key: 'name', desc: '资产名称（道具名）' },
    { key: 'enName', desc: '资产英文名；未填写时为空串' },
    { key: 'content', desc: '资产描述原文（道具描述）' },
    { key: 'style', desc: '视觉风格后缀；项目未选风格时为空' },
  ],
  /* ---- 资产提示词提取（批量富化的指令外壳）---- */
  asset_extract: [
    { key: 'characters', desc: '本次要提取的角色名清单（顿号分隔）' },
    { key: 'scenes', desc: '本次要提取的场地名清单（顿号分隔）' },
    { key: 'props', desc: '本次要提取的道具名清单（顿号分隔）' },
  ],
  /* ---- 剧本生成（大纲 / 逐集续写）---- */
  script_generate: [
    { key: 'taskDesc', desc: '本次创作任务描述句。全新创作=「围绕主题「X」创作一部 N 集竖屏短剧大纲。」；续写=「这是一部竖屏短剧，请【续写】接下来的 N 集，集号从 M 开始（…）。」' },
    { key: 'background', desc: '项目设定块，形如「【项目设定】（必须严格贴合以下设定展开创作）／一句话概括：…／项目背景/世界观：…」；两项都空时为空串' },
    { key: 'taskTail', desc: '收尾要求段：前情上下文（续写时）+「要求：保持角色与设定一致…」+「结构：JSON」+「必须恰好生成 N 集」' },
    { key: 'qualityBlock', desc: '创作质量硬约束段（8 条：冲突驱动 / 钩子收尾 / 角色一致性 / 对白有个性 / 禁 AI 套话 / 每幕 120-260 字 / 避免重复 / 道具角色准确）' },
    { key: 'schema', desc: '输出 JSON 结构骨架（集号已按起始集填好）' },
    { key: 'mode', desc: '生成模式：fresh = 全新创作，continuation = 续写' },
    { key: 'total', desc: '本次要生成的集数' },
    { key: 'startNo', desc: '起始集号（全新创作时固定为 1）' },
    { key: 'theme', desc: '项目主题名；未填写时为空串' },
    { key: 'context', desc: '已有剧情上下文（续写时的前情摘要；全新创作为空串）' },
  ],
  /* ---- 角色小传 ---- */
  script_character: [
    { key: 'character', desc: '要撰写小传的目标角色名' },
    { key: 'script', desc: '剧本全文（全部集的标题 / 一句话简介 + 各幕内容拼接）' },
  ],
  /* ---- 单集重写 ---- */
  script_rewrite: [
    { key: 'episodeNo', desc: '要重写的集号' },
    { key: 'episodeTitlePart', desc: '原标题片段，形如「（原标题《…》）」；该集无标题时为空串' },
    { key: 'background', desc: '项目设定块（同剧本生成）' },
    { key: 'context', desc: '前后剧情上下文块（相邻集内容）' },
    { key: 'schema', desc: '输出 JSON 结构骨架（已填好目标集号）' },
  ],
  /* ---- [v184] 剧本五阶段工作流 ---- */
  /* Step0 脑洞重构：产出核心概念 + 3 个走向（模型自选推荐走向，全自动，无人工拍板入口） */
  script_brainstorm: [
    { key: 'logline', desc: '项目「一句话概括」（原始脑洞）' },
    { key: 'background', desc: '项目「背景/世界观」' },
    { key: 'schema', desc: '输出 JSON 结构骨架（含 options[3] 与 recommended 字段）' },
  ],
  /* Step1 故事大纲：四幕骨架 + 钩子链 + 人物关系表 + 情绪曲线 */
  script_outline: [
    { key: 'logline', desc: '项目「一句话概括」（Step0 重构后的最新值）' },
    { key: 'background', desc: '项目「背景/世界观」（含 Step0 选定的走向与主题内核）' },
    { key: 'brainstorm', desc: 'Step0 脑洞重构结论文本（选定走向 + 备选走向 + 主题内核）' },
    { key: 'total', desc: '目标集数' },
  ],
  /* Step2 分集规划：每集情绪走势 / 悬念钩子 / 核心冲突 / 简介 */
  script_beat_sheet: [
    { key: 'logline', desc: '项目「一句话概括」' },
    { key: 'background', desc: '项目「背景/世界观」' },
    { key: 'outline', desc: 'Step1 产出的故事大纲全文' },
    { key: 'total', desc: '目标集数（必须恰好生成这么多集）' },
    { key: 'schema', desc: '输出 JSON 结构骨架（episodes[] 含 title/emotion/hook/coreConflict/intro）' },
  ],
  /* Step3 单集初稿：按集循环调用；⚠️ 对白/动作行格式必须与下游分镜解析契约一致 */
  script_draft: [
    { key: 'logline', desc: '项目「一句话概括」' },
    { key: 'background', desc: '项目「背景/世界观」' },
    { key: 'outline', desc: 'Step1 大纲（已按篇幅预算裁剪到 1800 字内，避免挤占输出预算导致返回截断）' },
    { key: 'episodePlan', desc: '本集的分集规划（标题/情绪走势/核心冲突/简介/结尾钩子）' },
    { key: 'characters', desc: '全剧分集节奏清单（相邻集带钩子，用于保持连贯、不抢后面集的戏）' },
    { key: 'episodeNo', desc: '本次要写的集号' },
    { key: 'sceneCount', desc: '本集幕数要求（固定文案「3-5」）' },
    { key: 'schema', desc: '输出 JSON 结构骨架（已填好目标集号）' },
  ],
  /* Step4 剧本精修：按集循环；产出分场摘要/场末状态/拍摄提示/对白整理 */
  script_polish: [
    { key: 'logline', desc: '项目「一句话概括」' },
    { key: 'background', desc: '项目「背景/世界观」' },
    { key: 'episodePlan', desc: '本集分集规划（剧情走向不得改动）' },
    { key: 'draft', desc: '待精修的本集初稿 JSON（Step3 的产出，含各幕 content）' },
    { key: 'episodeNo', desc: '本次要精修的集号' },
    { key: 'schema', desc: '输出 JSON 结构骨架（scenes[] 含 content/summary/dialogues + 顶层 endState/shootNotes）' },
  ],
  /* ---- 分镜生成 ---- */
  storyboard: [
    { key: 'episodeTitle', desc: '目标集标题' },
    { key: 'sceneCtx', desc: '本集幕内容上下文（各幕标题 + 内容）' },
    { key: 'sceneCount', desc: '本集幕数量' },
    { key: 'shotAvg', desc: '分镜目标平均时长（秒）' },
    { key: 'shotMax', desc: '分镜最大时长（秒）' },
    { key: 'lensAvg', desc: '镜头平均时长（秒）' },
    { key: 'lensMax', desc: '镜头最大时长（秒）' },
    { key: 'countHint', desc: '分镜数量提示（按本集时长算出的建议条数）' },
    { key: 'dialogueSpeed', desc: '对白语速（字/秒）' },
    { key: 'dialogueMaxChars', desc: '单镜对白建议最大字数（按语速与时长算出）' },
    { key: 'extraPromptPart', desc: '用户补充要求段，形如「\\n- 补充要求：…」；无补充时为空串' },
  ],
  /* ---- 分镜镜头生成 ---- */
  lens_generate: [
    { key: 'count', desc: '本次要生成的镜头数' },
    { key: 'shotDuration', desc: '所属分镜的总时长（秒）' },
    { key: 'lensAvg', desc: '镜头平均时长（秒）' },
    { key: 'lensMax', desc: '镜头最大时长（秒）' },
    { key: 'closeUpQuota', desc: '特写镜头配额（条数）' },
    { key: 'segment', desc: '当前镜头所在时段段位描述' },
    { key: 'shotTitle', desc: '分镜标题' },
    { key: 'shotSize', desc: '景别' },
    { key: 'cameraMovement', desc: '运镜方式' },
    { key: 'visualDescription', desc: '画面描述' },
    { key: 'motionDescription', desc: '运动描述' },
    { key: 'characterAction', desc: '人物动作' },
    { key: 'dialogue', desc: '本镜对白原文' },
    { key: 'extraPart', desc: '补充要求段（空串，或「- 补充要求：…\\n」）' },
    { key: 'fixHintPart', desc: '回炉修正提示段；上一版该镜未通过校验时非空，通过时为空串' },
  ],
  /* ---- 提示词提取骨架 ---- */
  prompt_expand: [
    { key: 'dialectRules', desc: '模型方言纪律块；Seedance 模型注入官方规范为空串，其他模型注入通用纪律' },
    { key: 'shotTitle', desc: '分镜标题' },
    { key: 'visualDescription', desc: '画面描述' },
    { key: 'motionDescription', desc: '运动描述' },
    { key: 'characterAction', desc: '人物动作' },
    { key: 'dialogue', desc: '本镜对白' },
    { key: 'currentPrompt', desc: '当前提示词（仅参考文风措辞，镜头数量与时间轴以本模板为准）' },
    { key: 'refBlock', desc: '【主体与参考定义】整块（角色 / 场地 / 道具参考图与一致性约束）' },
    { key: 'lensBlock', desc: '【镜头阶段】整块（逐镜头段落）' },
    { key: 'styleBlock', desc: '【风格层】整块（项目视觉风格定义）' },
  ],
  /* ---- 提示词优化 ---- */
  prompt_optimize: [
    { key: 'style', desc: '项目视觉风格定义' },
    { key: 'refSummary', desc: '参考图信息摘要（挂了哪些参考图、各自作用）' },
    { key: 'current', desc: '当前待优化的提示词原文' },
    { key: 'direction', desc: '用户输入的优化方向' },
    { key: 'lensBlock', desc: '镜头信息块（逐镜头时间轴与内容）' },
    { key: 'lensCount', desc: '镜头数量' },
    { key: 'lensRules', desc: '镜头相关规则块（数量与时长硬约束）' },
    { key: 'dialectRules', desc: '优化纪律块（按模型方言差异注入）' },
  ],
  /* ---- 画面风格层 ---- */
  style_layer: [
    { key: 'style', desc: '项目视觉风格（已兜底，未选风格时为「写实电影感，自然光影」）' },
  ],
  /* ---- 视频拆解理解 ---- */
  video_reverse: [
    { key: 'head', desc: '开场角色设定句（原生视频 / 抽帧两条路径文案不同）' },
    { key: 'title', desc: '视频标题；无则「(无)」' },
    { key: 'author', desc: '视频作者；无则「(未知)」' },
    { key: 'durationMs', desc: '视频时长（毫秒）' },
    { key: 'structRule', desc: '结构拆解规则（集 → 幕 → 分镜）' },
    { key: 'timingRule', desc: '时间码与 groupNo 分组规则（≤15s 单分镜 / >15s 按场景段落切）' },
  ],
  /* ---- [v237] 口播视频生成：15 / 30 秒两档各一条独立模板 ---- */
  narration_prompt_15: [
    { key: 'segmentSeconds', desc: '分段时长上限（本节点固定为 15）' },
    { key: 'refCount', desc: '用户上传的参考图数量（0~9）' },
    { key: 'refList', desc: '参考图编号清单，形如「图片1、图片2、图片3」；无图时为「无」' },
    { key: 'videoUrl', desc: '源视频地址；未上传时为空串' },
  ],
  narration_prompt_30: [
    { key: 'segmentSeconds', desc: '分段时长上限（本节点固定为 30）' },
    { key: 'refCount', desc: '用户上传的参考图数量（0~9）' },
    { key: 'refList', desc: '参考图编号清单，形如「图片1、图片2、图片3」；无图时为「无」' },
    { key: 'videoUrl', desc: '源视频地址；未上传时为空串' },
  ],
  /* ---- [v268] 跳舞复刻：标准 / 增强两档 ---- */
  replica_prompt_standard: [
    { key: 'refIndex', desc: '人物参考图在最终参考图顺序里的位置，即提示词里的 @ImageN（当前这条链路固定为 1）' },
  ],
  replica_prompt_enhance: [
    { key: 'refIndex', desc: '人物参考图在最终参考图顺序里的位置，即提示词里的 @ImageN（当前这条链路固定为 1）' },
  ],
  /* [v240] 参考图分类：输出是给代码解析的 JSON，不是文案 */
  narration_classify: [
    { key: 'refCount', desc: '本次要分类的图片张数（输出数组长度必须等于它）' },
  ],
};

/* [v183] 节点级注意事项：光看占位符不够，这几条不知道就一定会踩坑 */
const NODE_NOTES: Record<string, string> = {
  asset_character: '资产描述已是完整提示词（含固定尾部段落）时，「生成拼接」会原样透传、不套模板；「提取输出格式」始终套模板。',
  asset_location: '资产描述已是完整提示词（含固定尾部段落）时，「生成拼接」会原样透传、不套模板；「提取输出格式」始终套模板。',
  asset_prop: '资产描述已是完整提示词（含固定尾部段落）时，「生成拼接」会原样透传、不套模板；「提取输出格式」始终套模板。',
  asset_extract: '剧本设定 / 画面风格 / 剧本正文 / 待生成清单 / 输出格式模板由代码注入，模板里改不到。',
  script_generate: '{taskDesc} 已含集数与模式信息，模板需自行保证与内置文案等价，否则生成效果会漂移。',
  /* [v184] 五阶段注意事项 —— 光看占位符不知道就会踩坑 */
  script_draft: '🔴 对白行必须写「角色名：台词」，动作行必须写「△ [镜头标注] 内容」且方括号后**不带冒号** —— 下游分镜按冒号判对白，带上会把动作当台词配音。',
  script_polish: '🔴 精修只做「除冗余/修 OOC/补钩子/换具体」，剧情走向与幕数不得改动；输出 JSON，精简后的 content 同样要遵守对白/动作行格式。',
  script_beat_sheet: '输出的 emotion/hook/coreConflict 会分别写入剧集的「剧集定位」「一句话简介」「核心冲突」三列，字段名不能改。',
  script_brainstorm: 'Step0 为**全自动**：模型从 3 个走向里自选推荐（recommended 字段），系统不弹人工确认。',
  script_outline: 'Step1 大纲是纯文本产物，整段写入剧本快照 scripts.content.outline，不解析结构。',
  video_reverse: 'JSON 结构的字段名必须与解析代码一致，改字段名会导致拆解结果静默丢字段。',
  /* [v237] 口播两档模板：输出格式是硬约束，改了分镜就拆不出来 */
  narration_prompt_15: '🔴 输出必须以「片段1：」「片段2：」开头（每段一行标识）—— 后端按该标识切分镜，格式不对整段只会生成 1 个分镜。',
  narration_prompt_30: '🔴 输出必须以「片段1：」「片段2：」开头（每段一行标识）—— 后端按该标识切分镜，格式不对整段只会生成 1 个分镜。',
  /* [v240] 分类模板是**接口契约**，改坏=识别结果整体作废 */
  narration_classify: '🔴 这条不是文案而是接口：必须只输出 JSON 数组、长度 = {refCount}、字段为 index/kind/name/confidence/age/evidence，kind 只能取 character/scene/prop/costume/hairstyle/shoes/unknown。age 只有 kind=character 时才给，取值婴儿/幼儿/儿童/少年/青年/成年/中年/老年/高龄（其它类目给空串）—— 人物资产落库要按它建「年龄段」节点，写错或漏掉就只落一行扁平资产。字段名或枚举写错，整批识别结果会被丢弃（缺项按「待分类」处理）。',
  prompt_expand: '镜头数量与时间轴以本模板为准，{currentPrompt} 仅供文风参考。',
  /* [v268] 复刻两档：这两条就是「点开始生成时实际发出去的提示词」，见下三条约束 */
  replica_prompt_standard: '🔴 这是**直接发给视频模型**的提示词，不是给人看的说明。三条硬约束：① 人物必须用 @Image{refIndex} 引用参考图（写成「参考图中人物」模型认不出是哪张图）；② 时长、比例、分辨率由系统另传参数，提示词里不要写；③ 两档模板各改各的，改「标准」不影响「增强」。',
  replica_prompt_enhance: '🔴 这是**直接发给视频模型**的提示词，不是给人看的说明。三条硬约束：① 人物必须用 @Image{refIndex} 引用参考图；② 时长、比例、分辨率由系统另传参数，提示词里不要写；③ 增强档要靠**约束更具体**（逐帧一致、逐拍对齐、不得自由发挥）来体现，不是把标准档复制一遍。',
};

/* [v183] 尚未接入模板渲染的旧节点：填了不生效，需明确告知，避免管理员白折腾 */
const LEGACY_NODES = ['video', 'script', 'voice'];

/* [v183] 占位符清单：onInsert 传入时可点击插入到模板末尾 */
const PlaceholderList: React.FC<{ node: string; onInsert?: (key: string) => void }> = ({
  node,
  onInsert,
}) => {
  const list = NODE_PLACEHOLDERS[node];
  if (LEGACY_NODES.includes(node)) {
    return (
      <p className="text-[11px] text-muted-foreground">
        该节点为历史遗留节点，当前生成链路未接入模板渲染，填写后不会生效。
      </p>
    );
  }
  if (!list || list.length === 0) {
    return <p className="text-[11px] text-muted-foreground">该节点暂无可用占位符。</p>;
  }
  return (
    <div className="space-y-1">
      {list.map((p) => (
        <div key={p.key} className="flex items-start gap-2">
          <button
            type="button"
            onClick={onInsert ? () => onInsert(p.key) : undefined}
            className={`shrink-0 rounded px-1 py-0.5 font-mono text-[11px] ${
              onInsert
                ? 'bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer'
                : 'bg-muted text-foreground'
            }`}
            title={onInsert ? '点击插入到模板末尾' : undefined}
            data-testid={`ph-${node}-${p.key}`}
          >
            {`{${p.key}}`}
          </button>
          <span className="flex-1 text-[11px] leading-relaxed text-muted-foreground">{p.desc}</span>
        </div>
      ))}
    </div>
  );
};

interface TemplateForm {
  node: string;
  purpose: string;
  name: string;
  template: string;
  enabled: number;
}

const EMPTY_FORM: TemplateForm = { node: 'asset_character', purpose: 'generate', name: '', template: '', enabled: 1 };

export const PromptTemplatesPage: React.FC = () => {
  const [items, setItems] = useState<PromptTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /* [v184] 支持 ?node=xxx 深链：后台「剧本生成流程」页点「去任务提示词管理编辑」跳过来时
     直接按该阶段节点过滤，省掉用户再选一次下拉。 */
  const [searchParams] = useSearchParams();
  const [nodeFilter, setNodeFilter] = useState(searchParams.get('node') ?? '');
  const [purposeFilter, setPurposeFilter] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PromptTemplate | null>(null);
  const [form, setForm] = useState<TemplateForm>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<PromptTemplate | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.adminListPromptTemplates(nodeFilter || undefined, purposeFilter || undefined);
      setItems(res.items ?? []);
    } catch (e) {
      toast.error('加载失败' + '：' + (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [nodeFilter, purposeFilter, toast]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, node: nodeFilter || 'asset_character', purpose: purposeFilter || 'generate' });
    setDialogOpen(true);
  };

  const openEdit = (t: PromptTemplate) => {
    setEditing(t);
    setForm({ node: t.node, purpose: t.purpose || 'generate', name: t.name, template: t.template, enabled: t.enabled });
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.node.trim() || !form.name.trim() || !form.template.trim()) {
      toast.error('节点、名称与模板内容均为必填');
      return;
    }
    setSaving(true);
    try {
      const body = {
        node: form.node,
        purpose: form.purpose,
        name: form.name.trim(),
        template: form.template,
        enabled: form.enabled,
      };
      if (editing) {
        await api.adminUpdatePromptTemplate(editing.id, body);
        toast.success(`「${form.name.trim()}」更新成功`);
      } else {
        await api.adminCreatePromptTemplate(body);
        toast.success(`「${form.name.trim()}」已加入 ${NODE_LABEL[form.node] ?? form.node} 模板`);
      }
      setDialogOpen(false);
      await load();
    } catch (e) {
      toast.error('保存失败' + '：' + (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (t: PromptTemplate, enabled: boolean) => {
    try {
      await api.adminUpdatePromptTemplate(t.id, {
        node: t.node,
        purpose: t.purpose || 'generate',
        name: t.name,
        template: t.template,
        enabled: enabled ? 1 : 0,
        sortNo: t.sortNo,
      });
      await load();
    } catch (e) {
      toast.error('操作失败' + '：' + (e as Error).message);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    try {
      await api.adminDeletePromptTemplate(deleteTarget.id);
      toast.success(`「${deleteTarget.name}」已移除`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error('删除失败' + '：' + (e as Error).message);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <FileCode2 className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-bold">提示词管理</h2>
        </div>
        {/* [v183] 顶部说明改为通用规则：各节点的具体占位符清单在编辑弹窗内按节点展示 */}
        <p className="text-sm text-muted-foreground hidden lg:block">
          每个节点一条启用模板即生效，未启用则回退内置提示词。占位符写法 {'{key}'}
          （花括号内只有单词字符），保存前请在下方查看该节点的可用占位符——写成清单外的名字会原样残留在提示词里。
        </p>
        <div className="ml-auto flex items-center gap-2">
          <select
            value={nodeFilter}
            onChange={(e) => setNodeFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            data-testid="template-node-filter"
          >
            <option value="">全部节点</option>
            {PROMPT_NODE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            value={purposeFilter}
            onChange={(e) => setPurposeFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            data-testid="template-purpose-filter"
          >
            <option value="">全部用途</option>
            {PROMPT_PURPOSE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <Button onClick={openCreate} data-testid="template-add">
            <Plus className="h-4 w-4 mr-1" /> 新增模板
          </Button>
        </div>
      </div>

      {/* [v79] 资产生图三类资产快捷 tab */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">资产生图：</span>
        {ASSET_NODES.map((n) => (
          <button
            key={n}
            onClick={() => {
              setNodeFilter((prev) => (prev === n ? '' : n));
              setPurposeFilter('');
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              nodeFilter === n
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:bg-primary/10'
            }`}
            data-testid={`template-tab-${n}`}
          >
            {ASSET_NODE_LABEL[n]}资产
          </button>
        ))}
        {nodeFilter === 'asset_character' ||
        nodeFilter === 'asset_location' ||
        nodeFilter === 'asset_prop' ? (
          <span className="text-[11px] text-muted-foreground">
            提取（{PURPOSE_LABEL['expand']}）与生成（{PURPOSE_LABEL['generate']}）分开维护
          </span>
        ) : null}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> 加载中…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed p-16 text-center text-muted-foreground">
          暂无模板，点击右上角「新增模板」创建
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((t) => (
            <Card key={t.id} data-testid={`template-card-${t.id}`}>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      t.enabled === 1 ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {NODE_LABEL[t.node] ?? t.node}
                  </span>
                  {t.purpose ? (
                    <span className="rounded-md px-2 py-0.5 text-[11px] font-medium bg-secondary text-secondary-foreground">
                      {PURPOSE_LABEL[t.purpose] ?? t.purpose}
                    </span>
                  ) : null}
                  <span className="font-semibold truncate flex-1">{t.name}</span>
                  <Switch
                    checked={t.enabled === 1}
                    onCheckedChange={(v) => void toggle(t, v)}
                    aria-label={`启用 ${t.name}`}
                    data-testid={`template-toggle-${t.id}`}
                  />
                </div>
                <pre className="mt-2 rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
                  {t.template}
                </pre>
                <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span>#{t.sortNo ?? 0}</span>
                  <span className="truncate">创建 {t.createdAt ?? ''}</span>
                </div>
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => openEdit(t)}
                    data-testid={`template-edit-${t.id}`}
                  >
                    <Pencil className="h-3.5 w-3.5 mr-1" /> 编辑
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 text-destructive"
                    onClick={() => setDeleteTarget(t)}
                    data-testid={`template-delete-${t.id}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" /> 删除
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent data-testid="template-dialog">
          <DialogHeader>
            <DialogTitle>{editing ? `编辑模板「${editing.name}」` : '新增提示词模板'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>任务节点 *</Label>
              <select
                value={form.node}
                onChange={(e) => setForm((p) => ({ ...p, node: e.target.value }))}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                data-testid="template-node-input"
              >
                {PROMPT_NODE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>用途 *</Label>
              <select
                value={form.purpose}
                onChange={(e) => setForm((p) => ({ ...p, purpose: e.target.value }))}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                data-testid="template-purpose-input"
              >
                {PROMPT_PURPOSE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {/* [v183] 只对资产节点解释用途：任务级节点只有 generate 生效，讲「提取输出格式」会误导 */}
              {ASSET_NODES.includes(form.node) ? (
                <p className="text-[11px] text-muted-foreground">
                  生成拼接：资产生成时渲染的提示词骨架；提取输出格式：提示词提取时 LLM 参照输出的格式模板
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label>模板名称 *</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="如：角色资产生成模板"
                data-testid="template-name-input"
              />
            </div>
            <div className="space-y-1.5">
              <Label>模板内容 *</Label>
              <Textarea
                value={form.template}
                onChange={(e) => setForm((p) => ({ ...p, template: e.target.value }))}
                placeholder="{taskDesc}\n{background}{taskTail}"
                rows={7}
                data-testid="template-content-input"
              />
              {/* [v183] 按当前节点展示可用占位符；点标签即插入到模板末尾。原先是写死的资产占位符文案，
                  切到剧本/分镜等节点时完全对不上，是用户反馈「占位符没写清楚」的直接原因。 */}
              <div className="rounded-md border bg-muted/40 p-2">
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-[11px] font-medium">
                    {NODE_LABEL[form.node] ?? form.node} 可用占位符
                  </span>
                  {NODE_PLACEHOLDERS[form.node]?.length ? (
                    <span className="text-[11px] text-muted-foreground">点击插入到末尾</span>
                  ) : null}
                </div>
                <PlaceholderList
                  node={form.node}
                  onInsert={(key) => setForm((p) => ({ ...p, template: `${p.template}{${key}}` }))}
                />
                {NODE_NOTES[form.node] ? (
                  <p className="mt-1.5 border-t pt-1.5 text-[11px] text-muted-foreground">
                    {NODE_NOTES[form.node]}
                  </p>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                checked={form.enabled === 1}
                onCheckedChange={(v) => setForm((p) => ({ ...p, enabled: v ? 1 : 0 }))}
                aria-label="启用模板"
              />
              <Label className="cursor-pointer">启用（生成时生效）</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              取消
            </Button>
            <Button onClick={() => void save()} disabled={saving} data-testid="template-save">
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} 保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent data-testid="template-confirm-delete">
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除模板？</AlertDialogTitle>
            <AlertDialogDescription>
              删除「{deleteTarget?.name}」后，{NODE_LABEL[deleteTarget?.node ?? ''] ?? deleteTarget?.node ?? ''} 将回退内置提示词。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="template-confirm-delete-ok">
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
