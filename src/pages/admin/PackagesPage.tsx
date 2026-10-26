/* 管理后台: 套餐配置（积分充值套餐 + 会员等级） */
import React, { useState } from 'react';
import { BadgeCheck, Crown, Package, Plus, Receipt, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useApp } from '@/contexts/AppContext';
import { toast } from 'sonner';
import type { MemberLevel, RechargePackage } from '@/types';

/* 折扣显示：1.0 → 无折扣，0.9 → 9折 */
const fmtDiscount = (d: number) => (d >= 1 ? '无折扣' : `${(d * 10).toFixed(1).replace(/\.0$/, '')} 折`);

interface PackageForm {
  name: string;
  price: string;
  credits: string;
  bonusCredits: string;
  discount: string;
  isLimited: boolean;
  status: boolean;
}

const EMPTY_PKG: PackageForm = {
  name: '', price: '', credits: '', bonusCredits: '0', discount: '1.0', isLimited: false, status: true,
};

export const PackagesPage: React.FC = () => {
  const { packages, memberLevels, addPackage, updatePackage, deletePackage, updateMemberLevel } = useApp();
  const [pkgOpen, setPkgOpen] = useState(false);
  const [editPkgId, setEditPkgId] = useState<string | null>(null);
  const [pkgForm, setPkgForm] = useState<PackageForm>(EMPTY_PKG);
  const [lvlOpen, setLvlOpen] = useState(false);
  const [editLvl, setEditLvl] = useState<MemberLevel | null>(null);
  const [lvlForm, setLvlForm] = useState({ name: '', discount: '1.0', benefits: '', status: true });

  /* ===== 充值套餐 ===== */
  const openCreatePkg = () => {
    setEditPkgId(null);
    setPkgForm(EMPTY_PKG);
    setPkgOpen(true);
  };

  const openEditPkg = (p: RechargePackage) => {
    setEditPkgId(p.id);
    setPkgForm({
      name: p.name,
      price: String(p.price),
      credits: String(p.credits),
      bonusCredits: String(p.bonusCredits),
      discount: String(p.discount),
      isLimited: p.isLimited,
      status: p.status === 'enabled',
    });
    setPkgOpen(true);
  };

  const submitPkg = async () => {
    const name = pkgForm.name.trim();
    const price = Number(pkgForm.price);
    const credits = Math.floor(Number(pkgForm.credits));
    const bonus = Math.floor(Number(pkgForm.bonusCredits));
    const discount = Number(pkgForm.discount);
    if (!name) { toast.error('请输入套餐名称'); return; }
    if (!Number.isFinite(price) || price <= 0) { toast.error('售价必须为大于 0 的数字'); return; }
    if (!Number.isFinite(credits) || credits < 1) { toast.error('积分数必须为正整数'); return; }
    if (!Number.isFinite(bonus) || bonus < 0) { toast.error('赠送积分必须为不小于 0 的整数'); return; }
    if (!Number.isFinite(discount) || discount < 0.1 || discount > 1) { toast.error('活动折扣需在 0.1 ~ 1.0 之间'); return; }
    if (editPkgId) {
      await updatePackage(editPkgId, {
        name, price, credits, bonusCredits: bonus, discount,
        isLimited: pkgForm.isLimited,
        status: pkgForm.status ? 'enabled' : 'disabled',
      });
      toast.success(`套餐「${name}」已更新`);
    } else {
      await addPackage({
        name, price, credits, bonusCredits: bonus, discount,
        isLimited: pkgForm.isLimited,
        status: pkgForm.status ? 'enabled' : 'disabled',
      });
    }
    setPkgOpen(false);
  };

  /* ===== 会员等级 ===== */
  const openEditLvl = (l: MemberLevel) => {
    setEditLvl(l);
    setLvlForm({ name: l.name, discount: String(l.discount), benefits: l.benefits, status: l.status === 'enabled' });
    setLvlOpen(true);
  };

  const submitLvl = async () => {
    const name = lvlForm.name.trim();
    const discount = Number(lvlForm.discount);
    if (!name) { toast.error('请输入等级名称'); return; }
    if (!Number.isFinite(discount) || discount < 0.1 || discount > 1) { toast.error('折扣需在 0.1 ~ 1.0 之间'); return; }
    if (!lvlForm.benefits.trim()) { toast.error('请输入权益说明'); return; }
    if (editLvl) {
      await updateMemberLevel(editLvl.id, {
        name, discount, benefits: lvlForm.benefits.trim(),
        status: lvlForm.status ? 'enabled' : 'disabled',
      });
      toast.success(`会员等级「${name}」已更新`);
    }
    setLvlOpen(false);
  };

  const stats = [
    { icon: Package, label: '套餐总数', value: packages.length, suffix: '个' },
    { icon: BadgeCheck, label: '启用中', value: packages.filter((p) => p.status === 'enabled').length, suffix: '个' },
    { icon: Sparkles, label: '限时活动', value: packages.filter((p) => p.isLimited).length, suffix: '个' },
    { icon: Receipt, label: '累计销量', value: packages.reduce((s, p) => s + p.salesCount, 0).toLocaleString(), suffix: '笔' },
  ];

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">套餐配置</h1>
          <p className="text-sm text-muted-foreground mt-1">
            积分充值套餐与会员等级配置 · 实付金额 = 套餐价 × 活动折扣 × 会员折扣
          </p>
        </div>
        <Button onClick={openCreatePkg} className="shrink-0"><Plus className="h-4 w-4 mr-2" />新建套餐</Button>
      </div>

      {/* 概览 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {stats.map((s, i) => (
          <Card key={i} className="shadow-card">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-primary/30 text-primary">
                <s.icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">{s.label}</div>
                <div className="text-lg font-bold font-mono truncate">
                  {s.value}<span className="text-xs text-muted-foreground ml-0.5">{s.suffix}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="packages">
        <TabsList>
          <TabsTrigger value="packages"><Package className="h-3.5 w-3.5 mr-1" />充值套餐</TabsTrigger>
          <TabsTrigger value="levels"><Crown className="h-3.5 w-3.5 mr-1" />会员等级</TabsTrigger>
        </TabsList>

        {/* 充值套餐列表 */}
        <TabsContent value="packages">
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="text-sm">充值套餐列表（共 {packages.length} 个）</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">套餐名称</TableHead>
                      <TableHead className="whitespace-nowrap">价格（元）</TableHead>
                      <TableHead className="whitespace-nowrap">积分数</TableHead>
                      <TableHead className="whitespace-nowrap">赠送积分</TableHead>
                      <TableHead className="whitespace-nowrap">限时活动</TableHead>
                      <TableHead className="whitespace-nowrap">活动折扣</TableHead>
                      <TableHead className="whitespace-nowrap">启用状态</TableHead>
                      <TableHead className="whitespace-nowrap">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {packages.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="whitespace-nowrap font-medium">{p.name}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="font-mono text-xs font-semibold">¥{(p.price * p.discount).toFixed(2)}</div>
                          {p.discount < 1 && (
                            <div className="font-mono text-[10px] text-muted-foreground line-through">¥{p.price.toFixed(2)}</div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{p.credits.toLocaleString()}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">
                          {p.bonusCredits > 0
                            ? <span className="text-success">+{p.bonusCredits.toLocaleString()}</span>
                            : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {p.isLimited
                            ? <Badge variant="outline" className="border-accent/60 text-accent"><Sparkles className="h-3 w-3 mr-1" />限时</Badge>
                            : <Badge variant="secondary">常规</Badge>}
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{fmtDiscount(p.discount)}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Switch
                            checked={p.status === 'enabled'}
                            onCheckedChange={(v) => updatePackage(p.id, { status: v ? 'enabled' : 'disabled' })}
                            aria-label={`启停套餐${p.name}`}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openEditPkg(p)}>编辑</Button>
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" aria-label={`删除套餐${p.name}`}>
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
                                <AlertDialogHeader>
                                  <AlertDialogTitle>确认删除套餐「{p.name}」？</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    删除后用户端将无法再购买该套餐，历史充值记录不受影响。
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>取消</AlertDialogCancel>
                                  <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => deletePackage(p.id)}>
                                    确认删除
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 会员等级列表 */}
        <TabsContent value="levels">
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Crown className="h-4 w-4 text-accent" />会员等级配置（L1 ~ L5，共 {memberLevels.length} 级）
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">等级</TableHead>
                      <TableHead className="whitespace-nowrap">名称</TableHead>
                      <TableHead className="whitespace-nowrap">折扣</TableHead>
                      <TableHead className="whitespace-nowrap">权益说明</TableHead>
                      <TableHead className="whitespace-nowrap">状态</TableHead>
                      <TableHead className="whitespace-nowrap">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {memberLevels.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant="outline" className={l.level === 'L5' ? 'border-accent/60 text-accent' : 'border-primary/50 text-primary'}>
                            {l.level}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-medium">{l.name}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{fmtDiscount(l.discount)}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground max-w-[320px] truncate" title={l.benefits}>
                          {l.benefits}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Switch
                            checked={l.status === 'enabled'}
                            onCheckedChange={(v) => updateMemberLevel(l.id, { status: v ? 'enabled' : 'disabled' })}
                            aria-label={`启停等级${l.name}`}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openEditLvl(l)}>编辑</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* 新建/编辑套餐弹窗 */}
      <Dialog open={pkgOpen} onOpenChange={setPkgOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editPkgId ? '编辑套餐' : '新建套餐'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="pkg-name">套餐名称</Label>
              <Input id="pkg-name" value={pkgForm.name} onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })} placeholder="例如：进阶套餐" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="pkg-price">售价（元）</Label>
                <Input id="pkg-price" type="number" min="0.01" step="0.1" value={pkgForm.price} onChange={(e) => setPkgForm({ ...pkgForm, price: e.target.value })} placeholder="9.9" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pkg-credits">积分数</Label>
                <Input id="pkg-credits" type="number" min="1" step="1" value={pkgForm.credits} onChange={(e) => setPkgForm({ ...pkgForm, credits: e.target.value })} placeholder="500" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="pkg-bonus">赠送积分</Label>
                <Input id="pkg-bonus" type="number" min="0" step="1" value={pkgForm.bonusCredits} onChange={(e) => setPkgForm({ ...pkgForm, bonusCredits: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pkg-discount">活动折扣</Label>
                <Input id="pkg-discount" type="number" min="0.1" max="1" step="0.05" value={pkgForm.discount} onChange={(e) => setPkgForm({ ...pkgForm, discount: e.target.value })} />
                <p className="text-[10px] text-muted-foreground">0.1 ~ 1.0，1.0 为无折扣</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">限时活动</div>
                <p className="text-xs text-muted-foreground mt-0.5">开启后充值页展示「限时」角标</p>
              </div>
              <Switch checked={pkgForm.isLimited} onCheckedChange={(v) => setPkgForm({ ...pkgForm, isLimited: v })} />
            </div>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">启用状态</div>
                <p className="text-xs text-muted-foreground mt-0.5">停用后该套餐不可用于用户充值</p>
              </div>
              <Switch checked={pkgForm.status} onCheckedChange={(v) => setPkgForm({ ...pkgForm, status: v })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPkgOpen(false)}>取消</Button>
            <Button onClick={submitPkg}>{editPkgId ? '保存修改' : '创建套餐'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑会员等级弹窗 */}
      <Dialog open={lvlOpen} onOpenChange={setLvlOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑会员等级</DialogTitle>
          </DialogHeader>
          {editLvl && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-md border border-border p-3">
                <Badge variant="outline" className={editLvl.level === 'L5' ? 'border-accent/60 text-accent' : 'border-primary/50 text-primary'}>
                  {editLvl.level}
                </Badge>
                <span className="text-xs text-muted-foreground">等级固定，不可修改</span>
              </div>
              <div className="space-y-2">
                <Label htmlFor="lvl-name">等级名称</Label>
                <Input id="lvl-name" value={lvlForm.name} onChange={(e) => setLvlForm({ ...lvlForm, name: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lvl-discount">折扣（0.1 ~ 1.0）</Label>
                <Input id="lvl-discount" type="number" min="0.1" max="1" step="0.01" value={lvlForm.discount} onChange={(e) => setLvlForm({ ...lvlForm, discount: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lvl-benefits">权益说明</Label>
                <Textarea id="lvl-benefits" value={lvlForm.benefits} onChange={(e) => setLvlForm({ ...lvlForm, benefits: e.target.value })} placeholder="充值享 X 折，累计充值满 X 元解锁…" />
              </div>
              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">启用状态</div>
                  <p className="text-xs text-muted-foreground mt-0.5">停用后该等级不参与折扣计算</p>
                </div>
                <Switch checked={lvlForm.status} onCheckedChange={(v) => setLvlForm({ ...lvlForm, status: v })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLvlOpen(false)}>取消</Button>
            <Button onClick={submitLvl}>保存修改</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
