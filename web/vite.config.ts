import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// In development the API runs on :3000 and is reached through this proxy, so the browser always talks to ONE origin (no CORS, cookies or tokens across sites).
// In production the same is done by the web container's nginx (see web/nginx.conf).
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/v1': 'http://localhost:3000' } },
  // Two pages: the back office (index.html) and the customer app (shop.html, served under /shop/).
  build: { sourcemap: false, rollupOptions: { input: { main: 'index.html', shop: 'shop.html' } } },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test-setup.ts'] },
});
