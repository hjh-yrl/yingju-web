import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/* [v194-UI] 全局滚动容器访问器。
   布局从「页面级滚动」改为「视口锁死 + main 独立滚动」后，`window.scrollTo`
   不再是有效的滚动途径（实测 winScrollY 恒为 0）。
   所有「滚到顶部 / 滚到某元素」的逻辑都应改用本函数拿到真正的滚动容器：
     · 旧布局（页面级滚动）→ 回退到 document.scrollingElement，行为不变；
     · 新布局（UserLayout 的 main 承担滚动）→ 返回该 main。
   这样无需在每个页面各写一套 matchMedia 分支。 */
export function getScrollContainer(): HTMLElement {
  const main = document.querySelector('main');
  if (main && main.scrollHeight > main.clientHeight + 1) return main;
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** [v194-UI] 滚动到容器顶部（替代裸 window.scrollTo({top:0})）。 */
export function scrollContainerToTop(behavior: ScrollBehavior = 'auto') {
  getScrollContainer().scrollTo({ top: 0, behavior });
}

/** [v194-UI] 把某元素滚动到容器可视区（带可选顶部偏移，替代裸 window.scrollTo(y)）。 */
export function scrollContainerToElement(el: HTMLElement, offsetTop = 0, behavior: ScrollBehavior = 'smooth') {
  const scroller = getScrollContainer();
  const target = scroller.scrollTop + (el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - offsetTop;
  scroller.scrollTo({ top: Math.max(0, target), behavior });
}

export type Params = Partial<
  Record<keyof URLSearchParams, string | number | null | undefined>
>;

export function createQueryString(
  params: Params,
  searchParams: URLSearchParams
) {
  const newSearchParams = new URLSearchParams(searchParams?.toString());

  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) {
      newSearchParams.delete(key);
    } else {
      newSearchParams.set(key, String(value));
    }
  }

  return newSearchParams.toString();
}

export function formatDate(
  date: Date | string | number,
  opts: Intl.DateTimeFormatOptions = {}
) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: opts.month ?? "long",
    day: opts.day ?? "numeric",
    year: opts.year ?? "numeric",
    ...opts,
  }).format(new Date(date));
}
