import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app runs at http://localhost:5173: list that origin in your Google client and in the public key's allowedOrigins.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
});
