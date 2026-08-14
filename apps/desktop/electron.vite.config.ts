import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Absolute aliases based on this config file's location (apps/desktop), so the
// workspace TS sources resolve the same way from every vite root (main:
// apps/desktop, renderer: src/renderer). Entry files may be index.ts or
// index.tsx (JSX lives in .tsx per TS rules).
const workspace = (pkg: string): string => {
  const base = resolve(import.meta.dirname, '../../packages', pkg, 'src');
  return existsSync(resolve(base, 'index.tsx'))
    ? resolve(base, 'index.tsx')
    : resolve(base, 'index.ts');
};

const RENDERER_ALIASES = {
  '@dsh-desktop/protocol': workspace('protocol'),
  '@dsh-desktop/plugin-core': workspace('plugin-core'),
  '@dsh-desktop/feature-commands': workspace('feature-commands'),
  '@dsh-desktop/feature-shortcuts': workspace('feature-shortcuts'),
  '@dsh-desktop/feature-theme': workspace('feature-theme'),
  '@dsh-desktop/feature-statusbar': workspace('feature-statusbar'),
  '@dsh-desktop/feature-context': workspace('feature-context'),
  '@dsh-desktop/feature-markdown': workspace('feature-markdown'),
  '@dsh-desktop/feature-plan-mode': workspace('feature-plan-mode'),
};

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@dsh-desktop/protocol': workspace('protocol'),
        '@dsh-desktop/client-runtime': workspace('client-runtime'),
      },
    },
  },
  preload: {
    // Sandboxed preloads must be CommonJS (ESM preloads need sandbox: false).
    // Force a CJS bundle under the .cjs extension and bundle the shared
    // protocol package in (the sandboxed preload cannot load npm packages at
    // runtime — only 'electron' + node builtins).
    build: {
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
    plugins: [externalizeDepsPlugin({ exclude: ['@dsh-desktop/protocol'] })],
  },
  renderer: {
    plugins: [react()],
    resolve: {
      alias: RENDERER_ALIASES,
    },
  },
});
