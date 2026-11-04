/* 前台登录页 — 暗色品牌页：左侧产品介绍 + 右侧登录卡
   [v292] 一个输入框同时吃 手机号 / 邮箱 / 用户名：后端按格式判别（含 @ → 邮箱、11 位 → 手机号、其余 → 用户名）。
   这样老用户（只有手机号）、新用户（有邮箱）都不必先想「我这号当初用什么注册的」。
   反馈内联显示，不弹 toast（项目约定）。 */
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { BookOpenText, Clapperboard, Film, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/common/PasswordInput';
import { useApp } from '@/contexts/AppContext';

const msgOf = (e: unknown) => (e instanceof Error ? e.message : '登录失败，请稍后重试');

export const LoginPage: React.FC = () => {
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const { loginByAccount } = useApp();
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const acc = account.trim();
    if (!acc) { setErr('请输入手机号或邮箱'); return; }
    if (password.length < 6) { setErr('请输入密码（至少 6 位）'); return; }
    setErr('');
    setLoading(true);
    try {
      await loginByAccount(acc, password);
      navigate('/');
    } catch (e2) {
      setErr(msgOf(e2));
      setLoading(false);
    }
  };

  const products = [
    { icon: Clapperboard, title: 'AI 短剧', desc: '多幕多集的真人 / 动画短剧，从剧本到成片自动产出。' },
    { icon: BookOpenText, title: 'AI 漫剧', desc: '9:16 竖屏漫画与动漫分集，一键生成连载内容。' },
  ];

  return (
    <div className="flex min-h-screen w-full bg-background">
      {/* 左侧产品介绍区 */}
      <div className="relative hidden lg:flex flex-col justify-between w-[58%] overflow-hidden bg-[radial-gradient(circle_at_20%_20%,hsl(var(--primary)/0.18),transparent_55%),radial-gradient(circle_at_80%_80%,hsl(var(--primary)/0.12),transparent_50%)] p-12 xl:p-16">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Film className="h-6 w-6" />
          </div>
          <div>
            <div className="text-xl font-bold gradient-text tracking-wider">映剧AI</div>
            <div className="text-xs text-muted-foreground">YINGJU AI STUDIO</div>
          </div>
        </div>

        <div className="space-y-8">
          <div className="space-y-4">
            <span className="inline-block rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
              AI 短剧 · 漫剧 · 短视频 自动化生产平台
            </span>
            <h1 className="text-5xl xl:text-6xl font-bold leading-tight text-foreground text-balance">
              你出灵感，AI 兼任<span className="gradient-text">编剧</span>与<span className="gradient-text">导演</span>
            </h1>
            <p className="text-2xl font-semibold text-muted-foreground">短剧 · 漫剧 · 短视频，一站自动化</p>
            <p className="max-w-prose text-sm text-muted-foreground leading-relaxed">
              从剧本创作、分镜拆解，到资产生成、视频合成，映剧AI 把整条生产链路交给 AI 自动化完成，让创作者专注灵感本身。
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 max-w-xl">
            {products.map((p) => (
              <div key={p.title} className="group rounded-xl border border-border bg-card/60 p-5 backdrop-blur transition-colors hover:border-primary/50">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-lg bg-primary/15 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <p.icon className="h-6 w-6" />
                </div>
                <h3 className="text-base font-bold text-foreground">{p.title}</h3>
                <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{p.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-muted-foreground font-mono">© 2026 映剧AI · 让创作回归灵感</p>
      </div>

      {/* 右侧登录卡 */}
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Film className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold gradient-text">映剧AI</span>
          </div>

          <div className="rounded-xl border border-border bg-card/80 p-8 shadow-card backdrop-blur">
            <div className="mb-6">
              <span className="inline-block rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                会员登录
              </span>
              <h2 className="mt-4 text-2xl font-bold text-foreground">进入创作</h2>
              <p className="mt-1 text-sm text-muted-foreground">拍剧或短视频，登录后进入对应产品。</p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="login-account" className="text-muted-foreground">手机号 / 邮箱</Label>
                <Input
                  id="login-account"
                  value={account}
                  onChange={(e) => { setAccount(e.target.value); setErr(''); }}
                  placeholder="手机号或邮箱，都行"
                  autoComplete="username"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="login-password" className="text-muted-foreground">密码</Label>
                <PasswordInput
                  id="login-password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setErr(''); }}
                  placeholder="请输入密码"
                  minLength={6}
                  required
                />
              </div>
              {err && (
                <p data-testid="login-error" className="text-xs text-destructive leading-relaxed">{err}</p>
              )}
              <div className="flex justify-end">
                <Link to="/forgot-password" className="text-xs text-muted-foreground hover:text-primary">
                  忘记密码？
                </Link>
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
                {loading ? '登录中…' : '登录'}
              </Button>
              <p className="text-center text-sm text-muted-foreground">
                还没有账号？
                <Link to="/register" className="ml-1 text-primary hover:underline">注册账号</Link>
              </p>
              <p className="text-center text-[11px] text-muted-foreground leading-relaxed">
                登录即表示同意《会员服务协议》和《隐私政策》
              </p>
            </form>
          </div>

          {/* 次要入口：小字灰色，不引导普通用户 */}
          <p className="mt-6 text-center text-xs text-muted-foreground/60">
            <Link to="/register" className="hover:text-muted-foreground">注册账号</Link>
            <span className="mx-2">·</span>
            <Link to="/tenant/login" className="hover:text-muted-foreground">租户入口</Link>
            <span className="mx-2">·</span>
            <Link to="/admin/login" className="hover:text-muted-foreground">管理入口</Link>
          </p>
        </div>
      </div>
    </div>
  );
};
