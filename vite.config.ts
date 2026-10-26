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
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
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
