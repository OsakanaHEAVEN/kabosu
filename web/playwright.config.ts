import { defineConfig } from "@playwright/test";
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  timeout: 100000,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5189",
    channel: "chrome",
    launchOptions: { args: ["--disable-gpu"] },
  },
  webServer: [
    {
      env: { VITE_EMPTY_TEST: "1" },
      command: npm + " run dev -- --bypass-lock --port 5189",
      url: "http://127.0.0.1:5189",
    },
    {
      command:
        npm + " exec -- vite preview --host 127.0.0.1 --port 5190 --strictPort",
      url: "http://127.0.0.1:5190",
    },
  ],
});
