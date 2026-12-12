import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `npm run dev` serves the page with hot reload. API calls and WebSockets go to
// `scalev dev`, which runs the worker and its Durable Objects on port 8792.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:8792', ws: true },
    },
  },
})
