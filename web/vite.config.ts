import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * En desarrollo, /api y /config.json se reenvían al sitio desplegado (CloudFront),
 * así el frontend local trabaja con datos reales sin problemas de CORS.
 * Define VIGIA_API_URL en web/.env.local (ver .env.example).
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VIGIA_');
  const target = env.VIGIA_API_URL;
  const proxyTo = target ? { target, changeOrigin: true, secure: true } : undefined;

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: proxyTo ? { '/api': proxyTo, '/config.json': proxyTo } : undefined,
    },
    build: {
      target: 'es2022',
      sourcemap: false,
    },
  };
});
