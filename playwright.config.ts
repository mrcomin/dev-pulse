import { defineConfig, devices } from "@playwright/test";

const PORT = 8799;
// Locally you can point at an installed Chrome (E2E_CHROME=/usr/bin/google-chrome); CI installs Playwright's Chromium.
const executablePath = process.env.E2E_CHROME || undefined;

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never", outputFolder: "e2e/.report" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Smooth scrolling and entrance animations make clicks flaky; the site honors this setting.
    reducedMotion: "reduce",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions: { executablePath } } },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions: { executablePath } } },
  ],
  webServer: {
    command: `node scripts/e2e-setup.mjs && npx wrangler dev -c e2e/.wrangler.toml --persist-to e2e/.state --port ${PORT} --var ADMIN_TOKEN:e2e-local-admin-token-0123456789abcdef`,
    url: `http://localhost:${PORT}/api/taxonomy`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
