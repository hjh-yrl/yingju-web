/* 忘记密码页: 邮箱 → 邮箱验证码 → 重置密码 → 跳回登录
   [v292] 从「手机号 + 短信验证码」改为「邮箱 + 邮箱验证码」：
   注册已经改成邮箱发码，短信通道只剩这一个用途，多半也还没配真实 provider，
   两套心智对用户是负担。短信入口后端仍保留，旧链接不会 404。
   反馈一律内联，不弹 toast（项目约定）。 */
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/common/PasswordInput';
import { api } from '@/services/api';

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const msgOf = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请稍后重试');

export const ForgotPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [hint, setHint] = useState('');

  /* 60s 验证码倒计时 */
  React.useEffect(() => {
    if (countdown <= 0) return;
    const t = window.setInterval(() => setCountdown((c) => c - 1), 1000);
    return () => window.clearInterval(t);
  }, [countdown > 0]);

  const handleSendCode = async () => {
    const mail = email.trim();
    if (!EMAIL_RE.test(mail)) { setErr('请输入正确的邮箱地址'); return; }
    if (countdown > 0 || sending) return;
    setErr('');
    setHint('');
    setSending(true);
    try {
      const r = await api.sendEmailCode(mail, 'reset');
      setCountdown(60);
      setHint(r.devCode ? `验证码已生成（开发环境：${r.devCode}）` : `验证码已发送至 ${mail}，请查收`);
    } catch (e) {
      setErr(msgOf(e));
    }
    setSending(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const mail = email.trim();
    if (!EMAIL_RE.test(mail)) { setErr('请输入正确的邮箱地址'); return; }
    if (!/^\d{6}$/.test(code)) { setErr('请输入 6 位邮箱验证码'); return; }
    if (newPassword.length < 6) { setErr('新密码至少 6 位'); return; }
    if (newPassword !== confirm) { setErr('两次输入的密码不一致'); return; }
    setErr('');
    setHint('');
    setLoading(true);
    try {
      await api.resetPasswordByEmail(mail, code, newPassword);
      navigate('/login');
    } catch (e2) {
      setErr(msgOf(e2));
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center p-6 film-grid">
      <div className="w-full max-w-md">
        <Link to="/login" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6">
          <ArrowLeft className="h-4 w-4" /> 返回登录
        </Link>
        <div className="rounded-lg border border-border bg-card shadow-sm p-8">
          <div className="mb-6 text-center">
            <KeyRound className="h-10 w-10 text-primary mx-auto mb-3" />
            <h1 className="text-xl font-bold">找回密码</h1>
            <p className="text-sm text-muted-foreground mt-1">通过注册邮箱 + 邮箱验证码重置密码</p>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="fp-email" className="flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5" />邮箱
              </Label>
              <Input
                id="fp-email"
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setErr(''); }}
                placeholder="请输入注册时填的邮箱"
                autoComplete="email"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fp-code" className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />邮箱验证码
              </Label>
              <div className="flex gap-2">
                <Input
                  id="fp-code"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setErr(''); }}
                  placeholder="6 位验证码"
                  className="flex-1"
                  required
                />
                <Button type="button" variant="outline" className="shrink-0" onClick={handleSendCode}
                  disabled={countdown > 0 || sending || !EMAIL_RE.test(email.trim())}>
                  {countdown > 0 ? `${countdown}s 后重发` : sending ? '发送中…' : '获取验证码'}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fp-pwd">新密码</Label>
              <PasswordInput id="fp-pwd" value={newPassword}
                onChange={(e) => { setNewPassword(e.target.value); setErr(''); }}
                placeholder="设置新密码（至少 6 位）" minLength={6} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fp-pwd2">确认新密码</Label>
              <PasswordInput id="fp-pwd2" value={confirm}
                onChange={(e) => { setConfirm(e.target.value); setErr(''); }}
                placeholder="再次输入新密码" minLength={6} required />
            </div>

            {err && <p data-testid="fp-error" className="text-xs text-destructive leading-relaxed">{err}</p>}
            {!err && hint && <p data-testid="fp-hint" className="text-xs text-muted-foreground leading-relaxed">{hint}</p>}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <KeyRound className="h-4 w-4 mr-2" />}
              {loading ? '提交中…' : '重置密码'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
};
