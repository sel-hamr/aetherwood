import { defineConfig } from 'vite';

// Each agent runs its own server: PORT=52xx npx vite. A cache per port keeps the servers independent.
const port = Number(process.env.PORT ?? 5200);

export default defineConfig({
  cacheDir: `node_modules/.vite-aether-${port}`,
  server: {
    port, strictPort: true, hmr: process.env.PORT === undefined,
    watch: { ignored: ['**/source_assets/**', '**/shots/**', '**/tools/**', '**/.pi-subagents/**'] },
  },
  build: { target: 'es2022' },
});
