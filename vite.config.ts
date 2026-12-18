import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { dstatusThemePlugin } from "dstatus/theme-vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), dstatusThemePlugin()],
  // Tailwind 由 Vite 插件处理，避免嵌套工程再加载上级目录的 PostCSS 配置。
  css: { postcss: {} },
  build: {
    outDir: "dist",
    modulePreload: { polyfill: false },
    minify: "terser",
    terserOptions: { compress: { passes: 2 }, format: { comments: /@license|@preserve/ } },
    // DStatus already serves each build under a content-digest directory.
    // Keep the retry URL predictable even after a failed dynamic import.
    rollupOptions: { output: {
      chunkFileNames: chunk => chunk.name === "Secondary" ? "assets/secondary.js" : "assets/[name]-[hash].js"
    } },
    sourcemap: false
  }
});
