import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Reads the repo-root .env. Only the public client-side environment key and the edge URL are exposed
// to the browser: each prefix below is a full variable name, so FLAGSMITH_API_KEY never leaks.
export default defineConfig({
  plugins: [react()],
  envDir: '..',
  envPrefix: ['VITE_', 'FLAGSMITH_ENVIRONMENT_KEY', 'FLAGSMITH_EDGE_URL'],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
});
