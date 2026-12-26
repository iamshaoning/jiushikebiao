import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// 部署到 GitHub Pages 时需将 base 改为对应仓库名（如 '/jiushikebiao-new/'）
// 当前用相对路径，兼容任意子路径部署；HashRouter 对 base 不敏感
export default defineConfig({
  base: './',
  // Vite 8 原生支持 tsconfig paths（替代 vite-tsconfig-paths 插件）
  resolve: {
    tsconfigPaths: true,
  },
  build: {
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        // Vite 8 使用 Rolldown，手动分包改用 codeSplitting.groups
        // 依赖按体积/更新频率拆分，页面本身由路由级 dynamic import 分包
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'dnd', test: /node_modules[\\/]@dnd-kit[\\/]/ },
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
          ],
        },
      },
    },
  },
  plugins: [react(), tailwindcss()],
})
