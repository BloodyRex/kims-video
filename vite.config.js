import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // 2026-12-19: split the React runtime out of the app chunk (was a single
    // ~657KB chunk hitting Vite's 500KB warning; app code is cached less often
    // than the vendor runtime, so this also improves repeat-visit caching).
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
            return "vendor-react";
          }
          // 2026-12-30：截图库单独成块——只在点「保存图片 / 卡片图片」时按需加载，
          // 不再被 vendor 块带着进首屏（中国大陆首屏 JS 减半的关键之一）。
          if (/[\\/]node_modules[\\/]dom-to-image-more[\\/]/.test(id)) return "vendor-capture";
          return "vendor";
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: "https://api.bloodyrex.xyz",
        changeOrigin: true,
        bypass: (req) => {
          if (req.url.endsWith(".json")) return req.url;
        },
      },
      "/intelligence/subscribe": {
        target: "https://api.bloodyrex.xyz",
        changeOrigin: true,
      },
      "/intelligence/send-digest": {
        target: "https://api.bloodyrex.xyz",
        changeOrigin: true,
      },
    },
  },
});
