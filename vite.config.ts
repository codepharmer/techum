import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5291, strictPort: true, proxy: {
    '/api': 'http://127.0.0.1:8000', '/data': 'http://127.0.0.1:8000',
  } },
  // Preview proxies too, so a production build can be measured locally against the API.
  preview: { port: 5292, strictPort: true, proxy: {
    '/api': 'http://127.0.0.1:8000', '/data': 'http://127.0.0.1:8000',
  } },
});
