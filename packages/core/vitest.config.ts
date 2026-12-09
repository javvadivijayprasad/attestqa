import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // `expect.poll` waits one second by default. The browser tests of the page
    // poll for a screen to draw, and with the whole suite running beside them a
    // screen has taken longer: three of five preflight runs on 9 Dec 2026 failed
    // there, each time in a different check, and the file passed alone every
    // time. A poll that succeeds returns at once, so this costs a passing run
    // nothing.
    expect: { poll: { timeout: 5000 } },
  },
});
