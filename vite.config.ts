import { defineConfig } from 'vite';
const port = Number(process.env.PORT) || 5173;
export default defineConfig({
  cacheDir: `node_modules/.vite-${port}`,
  server: { port, strictPort: true, hmr: !process.env.PORT, watch: { ignored: ['**/assets_src/**', '**/shots/**', '**/.pi-subagents/**', '**/tools/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 3000 },
});
