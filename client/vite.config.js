import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        // Tell the server the address the browser used (X-Forwarded-Host), so
        // it can show the right agency's branding.
        xfwd: true,
      },
    },
  },
  test: {
    // jsdom is a fake browser that runs inside Node, so components can render in tests.
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
  },
})
