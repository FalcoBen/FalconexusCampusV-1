import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

const authTarget = process.env.VITE_AUTH_URL || "http://localhost:3333";
const studyTarget = process.env.VITE_STUDY_URL || "http://localhost:3000";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: true,

    proxy: {
      "/api/auth": {
        target: authTarget,
        changeOrigin: true,
        secure: false,
        ws: true,
      },
      "/api/study": {
        target: studyTarget,
        changeOrigin: true,
        secure: false,
        ws: true,
      },
      "/api/health": {
        target: authTarget,
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
