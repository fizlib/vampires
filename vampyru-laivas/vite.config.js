import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the socket.io traffic is proxied to the local game server.
// In production set VITE_SERVER_URL to the backend address (e.g. the Northflank URL).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: 'http://127.0.0.1:3001', ws: true, changeOrigin: true },
      '/ship-admin': { target: 'http://127.0.0.1:3001', changeOrigin: true },
    },
  },
});
