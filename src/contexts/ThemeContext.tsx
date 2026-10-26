/* @refresh reset */
/* 主题上下文: light/dark 切换 + localStorage 持久化(key: yingju_ai_theme) */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark';
const THEME_KEY = 'yingju_ai_theme';

interface ThemeCtx {
  theme: Theme;
  toggleTheme: () => void;
}

/* HMR 防护: context 挂 globalThis，热替换新旧模块共享同一实例 */
const THEME_CTX_KEY = '__yingju_theme_context__';
const ThemeContext = ((globalThis as Record<string, unknown>)[THEME_CTX_KEY] ??=
  createContext<ThemeCtx>({ theme: 'dark', toggleTheme: () => {} })) as React.Context<ThemeCtx>;

/** 读取初始主题: localStorage → 系统偏好 → 默认 dark */
const readInitial = (): Theme => {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* localStorage 不可用时忽略 */ }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
  return 'dark';
};

/** 应用主题到 <html> class */
const applyTheme = (t: Theme) => {
  const root = document.documentElement;
  root.classList.toggle('dark', t === 'dark');
  root.style.colorScheme = t;
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<Theme>(readInitial);

  /* 初始化同步（覆盖 index.html 的默认 dark class） */
  useEffect(() => { applyTheme(theme); }, [theme]);

  /* [v248] 实时跟随系统配色：原来只在挂载时读一次 prefers-color-scheme，
     用户切了系统主题必须刷新页面才生效 —— 那不叫「跟随」。
     这里监听 change：**用户手动选过主题（localStorage 有值）就让位**，不去抢他的选择。
     （当前 ThemeToggle 没有任何引用点，localStorage 实际恒为空，所以默认就是纯跟随系统。） */
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq?.addEventListener) return;
    const onChange = (e: MediaQueryListEvent) => {
      try {
        if (localStorage.getItem(THEME_KEY)) return; // 用户手动指定过 → 不跟随
      } catch { /* localStorage 不可用 → 仍跟随系统 */ }
      setTheme(e.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch { /* 忽略写入失败 */ }
      return next;
    });
  }, []);

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);
