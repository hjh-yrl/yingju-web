import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
  /* [v133g] 对象存储地址改为环境变量驱动，避免硬编码现网 MinIO。
     默认值与生产 Nginx 的 STORAGE_PROXY_TARGET 保持同源口径。 */
  const env = loadEnv(mode, process.cwd(), "");
  const storageOrigin = env.VITE_STORAGE_ORIGIN || "http://8.134.196.145:9000/yingju";
  const originUrl = new URL(storageOrigin);
  const storageTarget = originUrl.origin; // http://host:port
  const storagePath = originUrl.pathname.replace(/\/$/, ""); // /yingju
  /* [v286] dev 后端反代目标。原先靠 VITE_API_BASE=http://localhost:8080 直连，
     换了设备就废：别的机器上的浏览器会把 localhost 解析成它自己 → 接口全挂。
     改成同源 /api 反代后，dev 与生产 nginx（default.conf.template 里 `/api/` → backend:8080 剥离前缀）
     口径一致，任何设备用自己的 IP 打开都能通。 */
  const devApiTarget = env.VITE_DEV_API_TARGET || "http://localhost:8080";
  // [v286] 本地磁盘存储的静态文件映射（backend /files/** -> ./uploads/**），同样同源反代
  const devFileTarget = devApiTarget;

  return {
    plugins: [
      react(),
      svgr({
        svgrOptions: {
          icon: true,
          exportType: "named",
          namedExport: "ReactComponent",
        },
      }),
    ],
    resolve: {
      alias: {
        // ESM 下不可用 __dirname，改用 import.meta.url 定位 src
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
      /* [v265] onnxruntime-web 默认入口是 "all"（含 WebGPU/JSEP），会去拉
         ort-wasm-simd-threaded.jsep.wasm（22MB）。深度捕捉只用 CPU/WASM，代码里
         改 import 'onnxruntime-web/wasm' → 解析到 ort.wasm.bundle.min.mjs（48KB，glue 内联），
         .wasm 仍从 /ort/ 单独拉。
         🔴 不要加 "onnxruntime-web-use-extern-wasm" 条件：那会选 extern 版，
           extern 版要 `import()` 一个 .mjs，而 vite 拒绝 import /public 下的文件
           （报 "This file is in /public and will be copied as-is"，500）。 */
      conditions: ["module", "browser", "development|production"],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
      /* [v265] 交给浏览器原生 ESM，避免预构建把 wasm 入口改写成 jsep 版本 */
      exclude: ["onnxruntime-web"],
    },
    /* [v133] 视频代理：Canvas 截帧需同源视频（外域会 taint），
       通过 Vite dev server 中转 /api/storage-proxy → 对象存储，浏览器侧为同源请求 */
    server: {
      /* [v286] 默认 vite 只绑 127.0.0.1，局域网/手机用自己的 IP 打不开（netstat 里是 127.0.0.1:5173）。
         host:true = 监听 0.0.0.0，dev server 才对同网段可见。 */
      host: true,
      proxy: {
        /* 🔴 必须排在 "/api" 之前：vite 按 key 的书写顺序匹配，前缀 /api 会把
           /api/storage-proxy 一起吃掉，截帧代理就变 404 了。 */
        "/api/storage-proxy": {
          target: storageTarget,
          changeOrigin: true,
          rewrite: (path) =>
            path.replace(/^\/api\/storage-proxy/, storagePath),
        },
        /* [v286] 后端 API 同源反代：/api/xxx -> http://localhost:8080/xxx（剥离 /api），
           与生产 nginx 完全同一套语义。 */
        "/api": {
          target: devApiTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ""),
          /* 0 = 不设超时：AI 剧本/视频生成、链接解析都是长请求（几十秒到分钟级），
             设了超时会在浏览器侧看到 504 ECONNRESET 的假故障。 */
          timeout: 0,
          proxyTimeout: 0,
        },
        /* [v286] 本地存储文件（storage.type=local 时 URL 形如 http://host:8080/files/xxx） */
        "/files": {
          target: devFileTarget,
          changeOrigin: true,
          timeout: 0,
          proxyTimeout: 0,
        },
      },
    },
  };
});
