import { defineConfig, devices } from "@playwright/test";

import type { DemoOptions } from "./demo/record-reviewer-demo.spec";

// Recording of the reviewer demo, NOT a test suite. Kept apart from
// playwright.config.ts (testDir ./e2e), so `npm run test:e2e` never runs it.
// Runs against an app you started yourself: no webServer, no mocks.
//
//   npm run demo:record
//
// Env: BASE_URL (default http://localhost:3000), API_URL (default
// http://localhost:8000), RESULT_URL (skip the upload and record this result).
export default defineConfig<DemoOptions>({
  testDir: "./demo",
  testMatch: "record-reviewer-demo.spec.ts",
  outputDir: "./test-results/demo",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  // Upload + a real AI run (up to ~60 s) + about 90 s of recording.
  timeout: 6 * 60_000,
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
    // The default per-test video stays off: it would also capture the
    // unrecorded setup. The spec opens its own recording context with this.
    video: "off",
    recordVideo: { size: { width: 1920, height: 1080 } },
  },
});
