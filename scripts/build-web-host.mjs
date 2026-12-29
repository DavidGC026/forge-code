import { build } from 'vite';
import { isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';

const target = name => fileURLToPath(new URL('../electron/web-host/' + name + '.ts', import.meta.url));
const shims = new Map([['path', 'path'], ['crypto', 'crypto'], ['async_hooks', 'scope']]);
await build({
  configFile: false, publicDir: false,
  plugins: [{
    name: 'forge-worker-runtime', enforce: 'pre',
    resolveId(id, importer) {
      if (id === './features' && importer?.endsWith('/extension-host/extension-runtime.ts')) return target('features');
      if (!isBuiltin(id)) return null;
      const shim = shims.get(id.replace(/^node:/, ''));
      if (shim) return target(shim);
      this.error('Una dependencia de Node llegó al Worker: ' + id);
    },
  }],
  build: {
    target: 'chrome120', outDir: 'dist-electron/web-host', emptyOutDir: false,
    lib: { entry: target('worker'), name: 'ForgeWorker', formats: ['iife'], fileName: () => 'runtime.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
