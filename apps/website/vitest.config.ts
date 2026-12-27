import { defineConfig } from 'vitest/config'

// Plain config for unit tests: the app's vite.config.ts loads the TanStack
// Start and Cloudflare build plugins, which tests do not need.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
})
