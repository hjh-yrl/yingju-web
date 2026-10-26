/* [v188] 「后台默认模型」的唯一取法 —— 各页不要再各写一遍 `list.find(m => m.isDefault)`。
 *
 * 背景（用户 2026-10-16）：「在视频制作的时候那个页面，视频模型默认是后台选中的默认模型」——
 * 「后台选中」= 后台「模型管理」页把该模型标了 `model_catalog.is_default = 1`
 * （admin 接口 /models/available 会把它透传成 `isDefault`）。
 *
 * 🔴 为什么要「显式排序」而不是直接 find：
 *   本环境后台**允许同一类型标多条默认**（`AdminCatalogService` 不做唯一约束），
 *   实测 video 类型有 **2 条** isDefault=1（`sd-2.0-480p` / `doubao-seedance-2-0-mini-260615`）。
 *   而 `/models/available` 的 SQL 是 MyBatis-Plus 的 `selectList(eq(status,'enabled'))`，
 *   **不带 ORDER BY** → `find()` 拿到哪条取决于存储引擎的返回顺序（不可依赖）。
 *   排序键取 **id 字典序**：与 InnoDB 主键序（= 当前接口的实际返回顺序）一致，
 *   所以本函数今天与其它页面 `find(isDefault)` 的结果**相同**，但不再依赖未定义的顺序；
 *   后台把多余的默认取消之后，这条规则自然退化成「唯一那条」，无需改代码。
 *
 * 用法：
 *   const def = pickDefaultModel(videoModels);          // 取后台默认（无默认则 undefined）
 *   if (def && supportsCurrentMode(def)) setModel(def.code);
 */
export function pickDefaultModel<
  T extends { id?: string; code: string; isDefault?: boolean | number | null },
>(models: readonly T[]): T | undefined {
  const candidates = models.filter((m) => Number(m.isDefault) > 0);
  if (candidates.length === 0) return undefined;
  return [...candidates].sort(
    (a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')) || a.code.localeCompare(b.code),
  )[0];
}
