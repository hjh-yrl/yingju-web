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
      proxy: {
        "/api/storage-proxy": {
          target: storageTarget,
          changeOrigin: true,
          rewrite: (path) =>
            path.replace(/^\/api\/storage-proxy/, storagePath),
        },
      },
    },
  };
});
