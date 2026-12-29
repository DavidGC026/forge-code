import { build } from 'vite';
import { isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';

const source = name => fileURLToPath(new URL('../electron/' + name + '.ts', import.meta.url));
await build({
  configFile: false, publicDir: false,
  plugins: [{
    name: 'forge-ssh-runtime', enforce: 'pre',
    resolveId(id, importer) {
      if (id === './features' && importer?.endsWith('/extension-host/extension-runtime.ts'))
        return source('web-host/features');
      if (isBuiltin(id)) return { id, external: true };
      if (!id.startsWith('.') && !id.startsWith('/') && !id.startsWith('\u0000') && importer)
        this.error('El host SSH debe ser autónomo. Dependencia inesperada ' + id);
    },
  }],
  build: {
    target: 'node18', outDir: 'dist-electron/ssh-host', emptyOutDir: false,
    lib: { entry: source('ssh-host/server'), name: 'ForgeSshServer', formats: ['cjs'], fileName: () => 'runtime.cjs' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
