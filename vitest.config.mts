import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts"],
    restoreMocks: true,
    env: {
      NEXT_PUBLIC_API_ENDPOINT: "http://api.test.local",
      // Dummy AES key for tests; never a real one.
      NEXT_PUBLIC_SECRET_KEY: "0000000000000000000000000000000000000000000000000000000000000000",
    },
  },
});
