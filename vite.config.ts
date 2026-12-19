import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { dstatusThemePlugin } from "dstatus/theme-vite";

export default defineConfig({
  resolve: {
    alias: [
      { find: "react-dom/client", replacement: "preact/compat/client" },
      { find: "react-dom", replacement: "preact/compat" },
      { find: "react/jsx-runtime", replacement: "preact/jsx-runtime" },
      { find: "react", replacement: "preact/compat" },
    ],
  },
  base: "./",
  plugins: [
    react(),
    tailwindcss(),
    dstatusThemePlugin(),
    {
      name: "preact-license",
      apply: "build",
      transformIndexHtml(html) {
        return html.replace(
          "</head>",
          "<!-- Preact\n" + readFileSync("node_modules/preact/LICENSE", "utf8") + "-->\n</head>",
        );
      },
    },
  ],
  // Tailwind 由 Vite 插件处理，避免嵌套工程再加载上级目录的 PostCSS 配置。
  css: { postcss: {} },
  build: {
    outDir: "dist",
    modulePreload: { polyfill: false },
    minify: "terser",
    terserOptions: { compress: { passes: 2 }, format: { comments: /@license|@preserve/ } },
    // DStatus already serves each build under a content-digest directory.
    // Keep the retry URL predictable even after a failed dynamic import.
    rollupOptions: {
      output: {
        chunkFileNames: (chunk) =>
          ["Night", "Day"].includes(chunk.name)
            ? "assets/[name].js"
            : chunk.name === "Secondary"
              ? "assets/secondary.js"
              : "assets/[name]-[hash].js",
      },
    },
    sourcemap: false,
  },
});
