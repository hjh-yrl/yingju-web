/* [v280] 剧本标签编辑器（剧本信息 → 基本信息里用）
   ------------------------------------------------------------------
   需求口径（用户原话）：「标签是**多选**，支持自由追加自定义文字，没有硬性上限，
   只是标签太多会影响 AI 解析剧本方向，一般建议 3～7 个最合适」。

   因此这里刻意**不做**这些事：
   · 不做「最多 N 个」的拦截（用户明确说没有硬性上限）；
   · 不做「只能从预置词里选」的白名单（必须能自由追加自定义文字）；
   · 不弹任何确认框/toast —— 加一个标签就该立刻出现在 chip 行里。
   只做一件事：在超过 7 个时给一句**提示**（不是拦截），因为超过这个量确实会让 AI 判方向更散。

   标签的两个来源（后端写入，进页面就能看到）：
   ① 生成剧本时模型给的 root.tags；② 导入剧本识别时模型给的 tags。
   用户在这里增删后走 updateProject 落库（projects.tags，json 数组）。
*/

import { Plus, Sparkles, X } from 'lucide-react';
import React, { useState } from 'react';
import { cn } from '@/lib/utils';

/** 常用题材词：只是「一键补充」的候选，不是白名单（输入框仍然自由输入） */
const SUGGESTIONS = [
  '仙侠', '玄幻', '都市', '复仇', '虐恋', '甜宠', '悬疑', '逆袭',
  '古装', '年代', '黑化', '爽文', '脑洞', '热血', '宫廷', '职场',
  '校园', '神医', '赘婿', '萌宝', '玄幻重生', '先婚后爱',
];

/** 与后端 ScriptTags.MAX_ONE 对齐：标签是短词，超长属于「描述」而不是标签 */
const MAX_ONE = 12;
/** 只是提示阈值，不拦截 */
const SUGGEST_COUNT = 7;

export interface ScriptTagsEditorProps {
  value: string[];
  /** 每次增删都回调完整数组（父层直接 updateProject） */
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

/** 清洗：去 # 前缀、压空白、去重（口径与后端 ScriptTags.normalize 保持一致） */
export function normalizeTags(raw: string[]): string[] {
  const out: string[] = [];
  for (const item of raw) {
    if (!item) continue;
    let v = item.trim();
    while (v.startsWith('#') || v.startsWith('＃')) v = v.substring(1).trim();
    v = v.replace(/[\r\n\t]+/g, ' ').trim();
    if (!v) continue;
    if (v.length > MAX_ONE) v = v.substring(0, MAX_ONE);
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

export const ScriptTagsEditor: React.FC<ScriptTagsEditorProps> = ({ value, onChange, disabled }) => {
  const [draft, setDraft] = useState('');
  const tags = normalizeTags(value ?? []);

  const commit = (raw: string) => {
    /* 支持一次贴入多个（中文/英文逗号、顿号、空格分隔）—— 用户常从别处复制一串词 */
    const parts = raw.split(/[,，、\s]+/).filter(Boolean);
    if (!parts.length) return;
    const next = normalizeTags([...tags, ...parts]);
    if (next.length !== tags.length) onChange(next);
    setDraft('');
  };

  const addOne = (t: string) => {
    const next = normalizeTags([...tags, t]);
    if (next.length !== tags.length) onChange(next);
  };

  const removeOne = (t: string) => onChange(tags.filter((x) => x !== t));

  /* 未添加过的候选词（最多 12 个，避免把弹窗/表单撑高） */
  const candidates = SUGGESTIONS.filter((s) => !tags.includes(s)).slice(0, 12);

  return (
    <div className="space-y-2">
      {/* chip 行 + 内联输入框（点击即输，不弹二级弹窗） */}
      <div
        className="flex flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5"
        data-testid="script-tags-editor"
      >
        {tags.map((t) => (
          <span
            key={t}
            className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs text-primary"
            data-testid={`script-tag-${t}`}
          >
            {t}
            {!disabled && (
              <button
                type="button"
                aria-label={`删除标签 ${t}`}
                onClick={() => removeOne(t)}
                className="rounded-sm text-primary/60 transition-colors hover:text-destructive"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        <input
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            /* 中文输入法组词时的回车不能当提交（否则「xianxia」拼音会被当成标签） */
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
            } else if (e.key === 'Backspace' && !draft && tags.length) {
              /* 空输入时按退格删最后一个 —— 与常见标签输入框一致 */
              removeOne(tags[tags.length - 1]);
            }
          }}
          onBlur={() => commit(draft)}
          placeholder={tags.length ? '继续添加…' : '输入标签后回车，或点下面的常用词'}
          maxLength={MAX_ONE}
          data-testid="script-tags-input"
          className="min-w-[8rem] flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground disabled:opacity-50"
        />
      </div>

      {/* 常用词一键补充 */}
      {!disabled && candidates.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Sparkles className="h-3 w-3" /> 常用
          </span>
          {candidates.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => addOne(c)}
              data-testid={`script-tag-suggest-${c}`}
              className="inline-flex items-center gap-0.5 rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
            >
              <Plus className="h-2.5 w-2.5" />
              {c}
            </button>
          ))}
        </div>
      )}

      {/* 超过建议数量只提示、不拦截 */}
      <p
        className={cn('text-[11px]', tags.length > SUGGEST_COUNT ? 'text-warning' : 'text-muted-foreground')}
        data-testid="script-tags-hint"
      >
        {tags.length > SUGGEST_COUNT
          ? `已 ${tags.length} 个：标签太多会让 AI 判断剧本方向时更发散，建议精简到 3~7 个。`
          : '建议 3~7 个：会作为题材依据参与剧本生成与资产出图。'}
      </p>
    </div>
  );
};
