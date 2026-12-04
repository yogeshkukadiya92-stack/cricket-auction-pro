import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    host: '0.0.0.0',
    allowedHosts: true,
    hmr: {
      overlay: false,
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (_err, _req, res) => {
            if (res && 'writeHead' in res && !res.headersSent) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Backend API offline', offline: true }));
            }
          });
        },
      },
    },
  },
  optimizeDeps: {
    include: ['exceljs', 'jszip'],
  },
  build: {
    rollupOptions: {
      output: {
        // React changes far less often than app code, so keep it in its own
        // long-cached chunk instead of re-downloading it with every deploy.
        manualChunks: {
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
