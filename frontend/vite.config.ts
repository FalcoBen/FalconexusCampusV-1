import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // 0.0.0.0 so the dev server is reachable from outside the container/host
    host: '0.0.0.0',
    port: Number(process.env.FRONTEND_PORT) || 5173,
    strictPort: true,
    allowedHosts: true,
    // Vite here act as the API gateway 
    // this origin and the dev server forwards /api/* to the right backend, so there are no CORS preflights and no hard-coded ports in the app code.
    proxy: {
      '/api/auth': {
        target: 'http://localhost:3333',
        changeOrigin: true,
        cookieDomainRewrite: '',
      },
    },
  },
})
