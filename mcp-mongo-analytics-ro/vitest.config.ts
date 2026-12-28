import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    reporters: ['default'],
    coverage: {
      reporter: ['text', 'lcov']
    },
    // The first integration run may have to download the MongoDB binary.
    hookTimeout: 180000,
    testTimeout: 30000
  }
})
