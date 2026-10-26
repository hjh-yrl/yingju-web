/* 复现: HMR 热更新后 LoginPage 抛「useApp 必须在 AppProvider 内使用」
   机制: 热替换产生新旧两个模块实例，各自 createContext → context 对象不同 →
         新 Provider 树中 useContext(旧 context) 返回 null → 抛错
   修复: context 挂到 globalThis，新旧模块共享同一实例 */
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../contexts/AppContext';
import { LoginPage } from '../pages/auth/LoginPage';

const Consumer: React.FC = () => {
  useApp();
  return <div data-testid="consumer-ok" />;
};

const ThemeConsumer: React.FC = () => <div data-testid="theme-consumer-ok" />;

describe('useApp / AppProvider HMR 双实例防护', () => {
  it('A. 初始渲染: AppProvider 内的 LoginPage 正常渲染（不抛 useApp 错误）', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = render(
      <AppProvider>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </AppProvider>,
    );
    expect(container.querySelector('form, input')).toBeTruthy();
    spy.mockRestore();
  });

  it('B. 复现用户症状: 热替换新旧模块实例共存时（新 Provider + 旧消费者）不再抛错', async () => {
    vi.resetModules();
    const oldMod = await import('../contexts/AppContext');
    vi.resetModules();
    const newMod = await import('../contexts/AppContext');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    /* 新模块的 Provider + 旧模块（仍在运行的页面闭包）的 useApp */
    const OldConsumer: React.FC = () => { oldMod.useApp(); return null; };
    expect(() => render(<newMod.AppProvider><OldConsumer /></newMod.AppProvider>)).not.toThrow(
      'useApp 必须在 AppProvider 内使用',
    );
    spy.mockRestore();
  });

  it('C. 边界: 同根因的 ThemeContext 双实例共享同一 context 对象', async () => {
    vi.resetModules();
    await import('../contexts/ThemeContext');
    const before = (globalThis as Record<string, unknown>)['__yingju_theme_context__'];
    vi.resetModules();
    const t2 = await import('../contexts/ThemeContext');
    const after = (globalThis as Record<string, unknown>)['__yingju_theme_context__'];
    /* 修复前: 每次模块实例各自 createContext，globalThis 上无挂载 → undefined */
    expect(before).toBeDefined();
    /* 修复后: 新模块必须复用同一 context 实例 */
    expect(before).toBe(after);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<t2.ThemeProvider><ThemeConsumer /></t2.ThemeProvider>)).not.toThrow();
    spy.mockRestore();
  });
});
