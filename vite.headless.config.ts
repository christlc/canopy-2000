import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist-headless',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    lib: {
      entry: {
        index: 'src/headless/index.ts',
        cli: 'src/headless/cli.ts',
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.mjs`,
    },
    rollupOptions: {
      external: [/^node:/],
    },
  },
});
