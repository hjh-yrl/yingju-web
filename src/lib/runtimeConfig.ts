/**
 * [v133g] 运行时配置读取工具
 *
 * 背景：前端原先把「对象存储地址」等环境相关值用 Vite 构建期变量烤进 dist，
 *       导致同一镜像换环境（dev/staging/prod）就必须重新构建，镜像无法复用。
 *
 * 方案：构建期变量作为默认值，运行时由 nginx 生成 /runtime-config.js 覆盖。
 *   优先级：window.__RUNTIME_CONFIG__[key] > import.meta.env[key] > fallback
 *   这样镜像只需构建一次，生产改环境变量重启容器即可。
 */

declare global {
  interface Window {
    __RUNTIME_CONFIG__?: Record<string, string | undefined>;
  }
}

export function runtimeConfig(key: string, fallback = ""): string {
  const fromWindow =
    typeof window !== "undefined" ? window.__RUNTIME_CONFIG__?.[key] : undefined;
  if (fromWindow) return fromWindow;

  const fromBuild = (import.meta.env as Record<string, string | undefined>)[key];
  if (fromBuild) return fromBuild;

  return fallback;
}
