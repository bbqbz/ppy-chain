import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { fileURLToPath } from "node:url"

export default defineConfig({
  plugins: [react()],
  base: "/",
  root: fileURLToPath(new URL(".", import.meta.url)),
  server: {
    port: 5173,
    host: "127.0.0.1",
    strictPort: true,
    proxy: {
      "/ppy-bridge-api": "http://127.0.0.1:8791",
      "/battle": "http://127.0.0.1:8787",
    },
  },
})
