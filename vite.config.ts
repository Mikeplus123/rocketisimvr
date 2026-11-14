import { defineConfig } from 'vitest/config';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev:vr` = HTTPS on the LAN (WebXR on a Quest needs a secure origin)
const https = !!process.env.VR_HTTPS;

export default defineConfig({
  base: './',
  plugins: https ? [basicSsl()] : [],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
  server: { port: 5173, host: https },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
