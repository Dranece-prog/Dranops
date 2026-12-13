import { defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources (the "dranops-source"
// export condition) so tests never depend on a previous build. Vitest runs
// tests in Vite's SSR environment, hence `ssr.resolve`.
export default defineConfig({
  ssr: {
    resolve: {
      conditions: ['dranops-source', 'node', 'import', 'default'],
    },
  },
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/*/src/**/*.test.{ts,tsx}',
      'scripts/**/*.test.mjs',
    ],
  },
});
