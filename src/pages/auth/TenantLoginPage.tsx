/* 租户子后台登录页: 深色企业管理风格, 与前台创作平台明显区分 */
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Building2, HelpCircle, ShieldCheck, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/common/PasswordInput';
import { useApp } from '@/contexts/AppContext';

export const TenantLoginPage: React.FC = () => {
  const navigate = useNavigate();
  const { loginByPhone } = useApp();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^1[3-9]\d{9}$/.test(phone)) { toast.error('请输入正确的管理员手机号'); return; }
    if (password.length < 6) { toast.error('请输入密码（至少 6 位）'); return; }
    setLoading(true);
    const ok = await loginByPhone(phone, password);
    setLoading(false);
    if (ok) navigate('/tenant/dashboard');
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#0b1220] p-6">
      {/* 深色企业管理渐变背景 + 紫色点缀 */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_15%,hsl(217_91%_60%/0.18),transparent_55%),radial-gradient(circle_at_85%_85%,hsl(262_83%_62%/0.16),transparent_50%)]" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,#0b1220_0%,#0f1a2e_50%,#0b1220_100%)]" />

      <div className="relative z-10 w-full max-w-md">
        {/* 顶部控制台标识 */}
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <div className="flex items-center justify-center gap-2">
            <span className="text-lg font-bold text-white">映剧AI</span>
            <span className="rounded-md bg-primary/20 px-2 py-0.5 text-xs font-medium text-primary">租户管理</span>
          </div>
          <p className="mt-2 text-sm font-medium text-slate-300">租户管理控制台 · Tenant Console</p>
        </div>

        {/* 登录卡 */}
        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-8 shadow-2xl backdrop-blur-xl">
          <div className="mb-6">
            <h1 className="text-xl font-bold text-white">租户管理员登录</h1>
            <p className="mt-1 text-sm text-slate-400">管理本租户用户、积分、兑换码与数据</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tl-phone" className="text-slate-300">
                <Smartphone className="mr-1 inline h-3.5 w-3.5" />管理员手机号
              </Label>
              <Input
                id="tl-phone"
                inputMode="numeric"
                maxLength={11}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                placeholder="请输入管理员手机号"
                className="border-white/10 bg-white/[0.06] text-white placeholder:text-slate-500 focus:border-primary"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tl-pwd" className="text-slate-300">密码</Label>
              <PasswordInput
                id="tl-pwd"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="初始密码为手机号后 6 位"
                className="border-white/10 bg-white/[0.06] text-white placeholder:text-slate-500 focus:border-primary"
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              <Building2 className="mr-2 h-4 w-4" />
              {loading ? '登录中…' : '登录控制台'}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs text-slate-500">
            管理员账号由平台管理员在「租户管理」中创建
          </p>
        </div>

        {/* 底部低调链接 */}
        <div className="mt-6 flex items-center justify-center gap-4 text-xs text-slate-500">
          <Link to="/login" className="inline-flex items-center gap-1 hover:text-slate-300">
            <ArrowLeft className="h-3 w-3" />返回前台登录
          </Link>
          <span>·</span>
          <Link to="/login" className="inline-flex items-center gap-1 hover:text-slate-300">
            <HelpCircle className="h-3 w-3" />帮助
          </Link>
        </div>
      </div>
    </div>
  );
};
