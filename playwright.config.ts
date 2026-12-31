import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./tests/ui",
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    baseURL,
    // Keep visual assertions deterministic; the app also honors this preference
    // by reducing CSS transition durations.
    reducedMotion: "reduce",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: {
    command:
      "npx wrangler pages dev dist --ip 127.0.0.1 --port 3000 --persist-to .wrangler/state",
    url: `${baseURL}/api/health/db`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
