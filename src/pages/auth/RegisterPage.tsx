/* 注册页 — 暗色品牌页：左侧产品介绍 + 右侧注册卡 */
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Film, Loader2, Sparkles, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/common/PasswordInput';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';

export const RegisterPage: React.FC = () => {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const { registerByPhone } = useApp();
  const navigate = useNavigate();

  React.useEffect(() => {
    if (countdown <= 0) return;
    const t = window.setInterval(() => setCountdown((c) => c - 1), 1000);
    return () => window.clearInterval(t);
  }, [countdown > 0]);

  const handleSendCode = async () => {
    if (!/^1[3-9]\d{9}$/.test(phone)) { toast.error('请输入正确的手机号'); return; }
    if (countdown > 0 || sending) return;
    setSending(true);
    try {
      const r = await api.sendSmsCode(phone, 'register');
      toast.success(`验证码已发送${r.devCode ? `（开发环境：${r.devCode}）` : ''}`);
      setCountdown(60);
    } catch (e) { toast.error(e instanceof Error ? e.message : '发送失败'); }
    setSending(false);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^1[3-9]\d{9}$/.test(phone)) { toast.error('请输入正确的手机号'); return; }
    if (!/^\d{6}$/.test(code)) { toast.error('请输入 6 位短信验证码'); return; }
    if (password.length < 6) { toast.error('密码至少 6 位'); return; }
    if (password !== confirm) { toast.error('两次输入的密码不一致'); return; }
    setLoading(true);
    const ok = await registerByPhone(phone, code, password);
    setLoading(false);
    if (ok) navigate('/');
  };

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
        <div className="space-y-4">
          <span className="inline-block rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            AI 短剧 × AI 短视频
          </span>
          <h1 className="text-5xl xl:text-6xl font-bold leading-tight text-foreground text-balance">
            人人都是当<span className="gradient-text">导演</span>
          </h1>
          <p className="text-2xl font-semibold text-muted-foreground">创意皆可成片</p>
          <p className="max-w-prose text-sm text-muted-foreground leading-relaxed">
            从一个故事，到一部剧；从一个想法，到一条视频。
          </p>
        </div>
        <p className="text-xs text-muted-foreground font-mono">© 2026 映剧AI · 多租户 SaaS 平台</p>
      </div>

      {/* 右侧注册卡 */}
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
                注册账号
              </span>
              <h2 className="mt-4 text-2xl font-bold text-foreground">开始创作</h2>
              <p className="mt-1 text-sm text-muted-foreground">注册后赠送 1000 积分，立即开启创作。</p>
            </div>

            <form onSubmit={handleRegister} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="reg-phone" className="text-muted-foreground">手机号</Label>
                <Input
                  id="reg-phone"
                  inputMode="numeric"
                  maxLength={11}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                  placeholder="请输入手机号"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reg-code" className="text-muted-foreground">短信验证码</Label>
                <div className="flex gap-2">
                  <Input
                    id="reg-code"
                    inputMode="numeric"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="6 位验证码"
                    className="flex-1"
                    required
                  />
                  <Button type="button" variant="outline" className="shrink-0" onClick={handleSendCode}
                    disabled={countdown > 0 || sending || phone.length !== 11}>
                    {countdown > 0 ? `${countdown}s` : sending ? '发送中' : '获取验证码'}
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="reg-password" className="text-muted-foreground">设置密码</Label>
                <PasswordInput
                  id="reg-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="设置密码（至少 6 位）"
                  minLength={6}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reg-confirm" className="text-muted-foreground">确认密码</Label>
                <PasswordInput
                  id="reg-confirm"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="再次输入密码"
                  minLength={6}
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                <UserPlus className="h-4 w-4 mr-2" />
                {loading ? '注册中…' : '注册并赠送 1000 积分'}
              </Button>
              <p className="text-center text-sm text-muted-foreground">
                已有账号？
                <Link to="/login" className="ml-1 text-primary hover:underline">立即登录</Link>
              </p>
              <p className="text-center text-[11px] text-muted-foreground leading-relaxed">
                注册即表示同意《会员服务协议》和《隐私政策》
              </p>
            </form>
          </div>

          <p className="mt-6 text-center text-xs text-muted-foreground/60">
            <Link to="/tenant/login" className="hover:text-muted-foreground">租户入口</Link>
            <span className="mx-2">·</span>
            <Link to="/admin/login" className="hover:text-muted-foreground">管理入口</Link>
          </p>
        </div>
      </div>
    </div>
  );
};