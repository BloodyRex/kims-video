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
