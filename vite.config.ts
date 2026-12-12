import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5173 },
  build: {
    rollupOptions: {
      output: {
        // React + icons change far less often than app code; isolating them lets returning
        // visitors keep the vendor chunk cached across app deploys. Feature views are split
        // further by React.lazy in App.tsx. (Rolldown takes the function form only.)
        manualChunks(id: string) {
          if (/node_modules\/(react|react-dom|lucide-react|scheduler)\//.test(id)) {
            return "vendor";
          }
          return undefined;
        },
      },
    },
  },
});
