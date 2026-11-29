import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(() => {
  const cert = process.env.VISION_HTTPS_CERT;
  const key = process.env.VISION_HTTPS_KEY;
  if (Boolean(cert) !== Boolean(key)) throw new Error('Set both VISION_HTTPS_CERT and VISION_HTTPS_KEY.');
  if (!cert || !key) return { plugins: [react()] };

  return {
    plugins: [react()],
    server: {
      host: '0.0.0.0',
      https: { cert: readFileSync(cert), key: readFileSync(key) },
      proxy: {
        '^/api/live/[a-f0-9]{32}/(?:send-jpeg|watch-jpeg)$': {
          target: 'http://127.0.0.1:8000',
          ws: true,
          rewrite: path => path.slice(4),
        },
        '/api': {
          target: 'http://127.0.0.1:8000',
          rewrite: path => path.slice(4),
          bypass(request) {
            const path = (request.url || '').split('?')[0];
            const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress || '');
            if (/^\/api\/(?:health|frames|transcribe|live(?:\/[a-z0-9_-]+)*|memory(?:\/[a-z0-9_-]+)*)$/.test(path)
                || (loopback && path === '/api/observations')) return;
            return false;
          },
        },
      },
    },
  };
});
