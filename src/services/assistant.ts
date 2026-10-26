/* [v247] AI 助手前端客户端。
   ------------------------------------------------------------------
   🔴 为什么不能用 services/api.ts 的 request()：
   它内部 `await res.json()`，会把 SSE 流一次性读成字符串再抛解析错误。
   助手对话必须自己 fetch + ReadableStream 逐块解析。

   事件协议（后端 AssistantController 发）：
     meta             {conversationId}
     reasoning        {text}           思考过程增量（折叠显示）
     delta            {text}           正文增量
     tool_start       {name, args}     开始调工具
     tool_result      {name, ok, summary}
     confirm_required {toolCallId, projectName, changes[], ignoredFields[], rejected[]}
     usage            {tokensIn, tokensOut, credits, awaitingConfirm}
     error            {message}
     done             {latencyMs}      收到即关闭连接
*/

import { API_BASE, tokenStore } from './api';

export interface AssistantEvent {
  name: string;
  data: Record<string, unknown>;
}

export interface FieldChange {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

export interface ConfirmPayload {
  toolCallId: string;
  projectId: string;
  projectName: string;
  changes: FieldChange[];
  ignoredFields?: string[];
  rejected?: string[];
  /* [v249b] 三页工具（剧本/分镜/资产）带来的扩展字段。
     后端 pendingRecord 统一落，老工具（update_project_fields）不传这些，保持兼容。 */
  kind?: 'fields' | 'credits';
  /** 人类可读的动作名，如「重写第 1 集剧本」「生成该分镜视频」 */
  title?: string;
  /** 操作对象，如「第 1 集」/「分镜 #3」/「角色：林小满」 */
  target?: string;
  credits?: number;
  balance?: number;
  balanceAfter?: number;
  /* [v255] 工具名。前端要靠它判断「这张卡是不是新建项目」——
     新建项目确认后要接着把用户拖入的剧本导进去，认错了就会导错地方。
     `title` 是人类可读文案，不能拿来当判据。 */
  toolName?: string;
}

export interface ChatParams {
  message: string;
  conversationId?: string | null;
  projectId?: string | null;
  pageContext?: string | null;
  signal?: AbortSignal;
}

/** 流式对话：逐个事件回调。返回时代表流已正常结束（或收到 done）。 */
export async function streamAssistantChat(
  params: ChatParams,
  onEvent: (e: AssistantEvent) => void,
): Promise<void> {
  const token = tokenStore.get();
  const res = await fetch(`${API_BASE}/assistant/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      message: params.message,
      conversationId: params.conversationId ?? null,
      projectId: params.projectId ?? null,
      pageContext: params.pageContext ?? null,
    }),
    signal: params.signal,
  });

  if (!res.ok || !res.body) {
    let msg = `请求失败（HTTP ${res.status}）`;
    try {
      const j = (await res.json()) as Record<string, unknown>;
      if (typeof j.error === 'string') msg = j.error;
      else if (typeof j.message === 'string') msg = j.message;
    } catch {
      /* 非 JSON 响应，保留默认文案 */
    }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';

  /* 按空行切 SSE 事件块；\r\n 兼容 nginx 之类会改写换行的中间层 */
  const flush = (raw: string) => {
    let name = '';
    const dataLines: string[] = [];
    for (const line of raw.split('\n')) {
      const l = line.replace(/\r$/, '');
      if (l.startsWith('event:')) name = l.slice(6).trim();
      else if (l.startsWith('data:')) dataLines.push(l.slice(5).trim());
    }
    if (!name) return;
    let data: Record<string, unknown> = {};
    if (dataLines.length) {
      try {
        data = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      } catch {
        data = { raw: dataLines.join('\n') };
      }
    }
    onEvent({ name, data });
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx = buf.indexOf('\n\n');
    while (idx >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      if (raw.trim()) flush(raw);
      idx = buf.indexOf('\n\n');
    }
  }
  if (buf.trim()) flush(buf);
}

/** 确认写操作：返回执行结果（含 diff 与改后的项目） */
export async function confirmToolCall(toolCallId: string): Promise<Record<string, unknown>> {
  const token = tokenStore.get();
  const res = await fetch(`${API_BASE}/assistant/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ toolCallId }),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof j.error === 'string' ? j.error : `操作失败（HTTP ${res.status}）`);
  return j;
}

/** 取消写操作 */
export async function rejectToolCall(toolCallId: string): Promise<void> {
  const token = tokenStore.get();
  await fetch(`${API_BASE}/assistant/reject`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ toolCallId }),
  }).catch(() => undefined);
}

/* ==================== 会话历史（[v249]） ====================
   🔴 隔离原则：历史属于「锦上添花」，它任何一个失败都**不能**影响主对话。
   所以这三个函数**永不抛异常**，失败返回空 + ok:false，调用方据此显示「加载失败」，
   聊天输入框照常可用。 */

export interface ConversationSummary {
  id: string;
  title: string | null;
  projectId: string | null;
  pageContext: string | null;
  updatedAt: string | null;
}

export interface HistoryMessage {
  id: string;
  role: string;
  content: string;
  /** [v251] 这一轮用到的工具（OpenAI 原始结构 `[{id, function:{name, arguments}}]` 的 JSON 串）。
      后端以前会把「只调工具、没说话」的消息整条丢掉，导致历史里看不到任何功能痕迹。 */
  toolCalls?: string | null;
  createdAt: string | null;
}

/** [v251] 历史里待确认的卡片（字段与流式 confirm_required 基本一致，额外带 toolName） */
export interface PendingCard {
  toolCallId: string;
  toolName?: string;
  kind?: 'fields' | 'credits';
  target?: string;
  projectName?: string;
  changes?: FieldChange[];
  ignoredFields?: string[];
  credits?: number;
  balance?: number;
  balanceAfter?: number;
}

const asList = <T,>(j: Record<string, unknown>, key: string): T[] => {
  const v = j[key];
  return Array.isArray(v) ? (v as T[]) : [];
};

/** 最近会话列表 */
export async function listConversations(
  limit = 20,
): Promise<{ ok: boolean; items: ConversationSummary[] }> {
  try {
    const token = tokenStore.get();
    const res = await fetch(`${API_BASE}/assistant/conversations?limit=${limit}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return { ok: false, items: [] };
    const j = (await res.json()) as Record<string, unknown>;
    return { ok: true, items: asList<ConversationSummary>(j, 'conversations') };
  } catch {
    return { ok: false, items: [] };
  }
}

/** 某个会话的历史消息 + 其中还没处理的确认卡 */
export async function listMessages(
  convId: string,
  limit = 50,
): Promise<{ ok: boolean; items: HistoryMessage[]; pendingCards: PendingCard[] }> {
  try {
    const token = tokenStore.get();
    const res = await fetch(`${API_BASE}/assistant/conversations/${convId}/messages?limit=${limit}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return { ok: false, items: [], pendingCards: [] };
    const j = (await res.json()) as Record<string, unknown>;
    const all = asList<HistoryMessage>(j, 'messages');
    return {
      ok: true,
      /* [v251] 以前这里还要求 content 非空 —— 和后端那道 continue 是同一个病：
         「只调工具、没说话」的那一轮被丢掉，历史里就只剩对话、看不到功能。
         现在只要有工具调用就留下（靠 toolCalls 渲染成痕迹行）。 */
      items: all.filter(
        (m) => m.role === 'user' || m.role === 'assistant'
          ? Boolean(m.content?.trim()) || Boolean(m.toolCalls?.trim())
          : false,
      ),
      pendingCards: asList<PendingCard>(j, 'pendingCards'),
    };
  } catch {
    return { ok: false, items: [], pendingCards: [] };
  }
}

/** 删除会话（失败静默，界面上按「已删除」处理更符合预期） */
export async function deleteConversation(convId: string): Promise<boolean> {
  try {
    const token = tokenStore.get();
    const res = await fetch(`${API_BASE}/assistant/conversations/${convId}`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return res.ok;
  } catch {
    return false;
  }
}
