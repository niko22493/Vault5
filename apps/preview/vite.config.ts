import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { MOCK_PORT } from './mock/scenario.ts';
import { startMockServer } from './mock/server.ts';

/** Arranca el servidor simulado con `npm run preview` y lo cierra con Vite. */
function mockServer(): Plugin {
  return {
    name: 'vault5-mock-server',
    apply: 'serve',
    async configureServer(vite) {
      try {
        const { server } = await startMockServer();
        vite.httpServer?.once('close', () => {
          server.closeAllConnections();
          server.close();
        });
      } catch (error) {
        // Lo normal es otra preview abierta: esta puede usar el servidor de aquella.
        vite.config.logger.warn(
          `El servidor simulado no pudo usar el puerto ${MOCK_PORT}: ${String(error)}`,
        );
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), mockServer()],
  // Rutas relativas: la preview compilada se puede abrir desde cualquier carpeta web.
  base: './',
  server: { host: '127.0.0.1', port: 5173 },
});
