/* 忘记密码页: 手机号 → 短信验证码 → 重置密码 → 跳回登录 */
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/common/PasswordInput';
import { api } from '@/services/api';

export const ForgotPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);

  /* 60s 验证码倒计时 */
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
      const r = await api.sendSmsCode(phone, 'reset');
      toast.success(`验证码已发送${r.devCode ? `（开发环境：${r.devCode}）` : ''}`);
      setCountdown(60);
    } catch (e) { toast.error(e instanceof Error ? e.message : '发送失败'); }
    setSending(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirm) { toast.error('两次输入的密码不一致'); return; }
    if (newPassword.length < 6) { toast.error('新密码至少 6 位'); return; }
    setLoading(true);
    try {
      await api.resetPasswordByPhone(phone, code, newPassword);
      toast.success('密码重置成功，请使用新密码登录');
      navigate('/login');
    } catch (err) { toast.error(err instanceof Error ? err.message : '重置失败'); }
    setLoading(false);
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
            <p className="text-sm text-muted-foreground mt-1">通过注册手机号 + 短信验证码重置密码</p>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="fp-phone"><Smartphone className="h-3.5 w-3.5 inline mr-1" />手机号</Label>
              <Input id="fp-phone" inputMode="numeric" maxLength={11} value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                placeholder="请输入注册时的手机号" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fp-code"><ShieldCheck className="h-3.5 w-3.5 inline mr-1" />短信验证码</Label>
              <div className="flex gap-2">
                <Input id="fp-code" inputMode="numeric" maxLength={6} value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6 位验证码" className="flex-1" required />
                <Button type="button" variant="outline" className="shrink-0" onClick={handleSendCode}
                  disabled={countdown > 0 || sending || phone.length !== 11}>
                  {countdown > 0 ? `${countdown}s 后重发` : sending ? '发送中…' : '获取验证码'}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fp-pwd">新密码</Label>
              <PasswordInput id="fp-pwd" value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)} placeholder="设置新密码（至少 6 位）" minLength={6} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fp-pwd2">确认新密码</Label>
              <PasswordInput id="fp-pwd2" value={confirm}
                onChange={(e) => setConfirm(e.target.value)} placeholder="再次输入新密码" minLength={6} required />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              <KeyRound className="h-4 w-4 mr-2" />
              {loading ? '提交中…' : '重置密码'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
};
