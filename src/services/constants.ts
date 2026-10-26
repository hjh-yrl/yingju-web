/* 映剧AI 前端常量与演示生成函数（与后端无关） */
import type { BillingRule, Project, WorkflowNodeId } from '@/types';

export const WORKFLOW_NODES: { id: WorkflowNodeId; name: string; modelType: string; icon: string }[] = [
  { id: 'script', name: '剧本', modelType: 'llm', icon: 'FileText' },
  { id: 'assets', name: '素材资产', modelType: 'image', icon: 'Boxes' },
  { id: 'storyboard', name: '分镜脚本', modelType: 'llm', icon: 'LayoutGrid' },
  { id: 'image', name: '图片渲染', modelType: 'image', icon: 'Image' },
  { id: 'video', name: '视频生成', modelType: 'video', icon: 'Film' },
  { id: 'voice', name: '配音生成', modelType: 'audio', icon: 'Mic' },
  { id: 'subtitle', name: '字幕生成', modelType: 'llm', icon: 'Captions' },
  { id: 'export', name: '合成导出', modelType: 'compound', icon: 'Package' },
];

/* 视频参数化常量 */
export const ASPECT_RATIOS = [
  { value: '9:16', label: '9:16 竖屏', ratio: 9 / 16, desc: '抖音 / 小红书 / 视频号' },
  { value: '16:9', label: '16:9 横屏', ratio: 16 / 9, desc: 'B 站 / 西瓜 / YouTube' },
  { value: '4:3', label: '4:3 传统', ratio: 4 / 3, desc: '传统电视 / 漫剧' },
  { value: '3:4', label: '3:4 画作', ratio: 3 / 4, desc: '小红书图文风' },
  { value: '1:1', label: '1:1 方形', ratio: 1, desc: '朋友圈 / 信息流' },
] as const;

export const VIDEO_RESOLUTIONS = [
  { value: '720P', label: '720P 高清', dimension: { '9:16': '720×1280', '16:9': '1280×720', '4:3': '960×720', '3:4': '720×960', '1:1': '720×720' } },
  { value: '480P', label: '480P 标清', dimension: { '9:16': '480×854', '16:9': '854×480', '4:3': '640×480', '3:4': '480×640', '1:1': '480×480' } },
] as const;

export const ASPECT_CLASS: Record<string, string> = {
  '9:16': 'aspect-[9/16]',
  '16:9': 'aspect-[16/9]',
  '4:3': 'aspect-[4/3]',
  '3:4': 'aspect-[3/4]',
  '1:1': 'aspect-square',
};

export const NODE_NAME: Record<WorkflowNodeId, string> = {
  script: '剧本',
  assets: '素材资产',
  storyboard: '分镜脚本',
  image: '图片渲染',
  video: '视频生成',
  voice: '配音生成',
  subtitle: '字幕生成',
  export: '合成导出',
};

export function generateScriptDemo(theme: string): Project['script'] {
  return {
    title: theme || '无题短剧',
    logline: `围绕「${theme || '都市情感'}」展开的精品短剧，三幕式结构，强冲突快节奏，适配竖屏短视频观看习惯。`,
    scenes: [
      {
        id: `sc-${Date.now()}-1`,
        scene: '第一幕·开场冲突',
        location: '夜·都市街头',
        characters: ['男主', '反派'],
        content: `【开场】霓虹闪烁的都市街头，男主手持一份被撕碎的合同，站在雨中。\n反派（画外音）：「你以为凭一个创意就能翻身？」\n男主攥紧拳头：「我会让所有人看到，谁才是真正的赢家。」`,
      },
      {
        id: `sc-${Date.now()}-2`,
        scene: '第二幕·转折崛起',
        location: '日·创业园区',
        characters: ['男主', '女主'],
        content: '【转折】三个月后，男主的团队拿下首轮融资。女主作为投资人代表到访。\n女主：「我看好你的产品，更看好你这个人。」\n男主：「那就一起，把失去的都拿回来。」',
      },
      {
        id: `sc-${Date.now()}-3`,
        scene: '第三幕·高潮结局',
        location: '夜·发布会现场',
        characters: ['男主', '反派', '女主'],
        content: '【高潮】发布会上，男主当众揭露反派的商业欺诈。聚光灯下，反派仓皇离场。\n男主牵起女主的手：「这一程，谢谢有你。」\n【全剧终】',
      },
    ],
  };
}

export function generateAssetsDemo(script?: Project['script']): { kind: '场地' | '人物' | '道具'; name: string; description: string }[] {
  const locations = script?.scenes.map((s) => s.location) ?? ['夜·都市街头', '日·创业园区'];
  const chars = Array.from(new Set(script?.scenes.flatMap((s) => s.characters) ?? ['男主', '女主']));
  const assets = [];
  for (const loc of locations.slice(0, 2)) {
    assets.push({ kind: '场地' as const, name: loc, description: `${loc}，电影级光影氛围，竖屏构图` });
  }
  for (const c of chars.slice(0, 2)) {
    assets.push({ kind: '人物' as const, name: c, description: `${c}，高颜值主角设定，服装质感精致，半身立绘` });
  }
  assets.push({ kind: '道具' as const, name: '核心信物', description: '贯穿剧情的关键道具，细节特写质感' });
  return assets;
}

export function generateStoryboardsDemo(script?: Project['script']): Omit<Project['storyboards'][number], 'id'>[] {
  const scenes = script?.scenes ?? [];
  const boards = [];
  let shot = 1;
  for (const sc of scenes.slice(0, 3)) {
    boards.push({
      shot: shot++,
      scene: sc.scene,
      description: `全景：${sc.location}，交代环境氛围`,
      dialogue: '（环境音，无对白）',
      duration: '3s',
    });
    boards.push({
      shot: shot++,
      scene: sc.scene,
      description: `中近景：人物表演核心冲突`,
      dialogue: sc.content.split('\n').find((l) => l.includes('「')) ?? sc.content.slice(0, 30),
      duration: '5s',
    });
  }
  return boards;
}

export function generateSubtitlesDemo(storyboards: Project['storyboards']): Project['subtitles'] {
  let t = 0;
  const fmt = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(2, '0')}`;
  };
  return storyboards
    .filter((sb) => sb.dialogue && sb.dialogue.includes('「'))
    .map((sb, i) => {
      const start = t;
      const d = parseFloat(sb.duration) || 5;
      t += d;
      return {
        id: `sub-${i}`,
        index: i + 1,
        text: sb.dialogue.replace(/[「」]/g, ''),
        start: fmt(start),
        end: fmt(start + d),
      };
    });
}

/* ---------------- 模拟调用计费 ---------------- */

export function calcCredits(tokens: number, rule: BillingRule): number {
  return Math.round(tokens * rule.tokenMultiplier * rule.tokenToCredit * 100) / 100;
}

export function randomTokens(nodeId: WorkflowNodeId): number {
  const base: Record<string, [number, number]> = {
    script: [12000, 30000],
    assets: [30000, 80000],
    storyboard: [15000, 40000],
    image: [50000, 120000],
    video: [90000, 200000],
    voice: [20000, 60000],
    subtitle: [8000, 20000],
    export: [100000, 250000],
  };
  const [min, max] = base[nodeId] ?? [10000, 30000];
  return Math.floor(min + Math.random() * (max - min));
}

let txSeq = 100;
let logSeq = 100;
let anSeq = 100;

export function nextTxId() { return `tx-${txSeq++}`; }

export function nextAnomalyId() { return `an-${anSeq++}`; }

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
