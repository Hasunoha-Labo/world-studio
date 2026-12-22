import { defineConfig } from '@playwright/test'

const ci = Boolean(process.env.CI)
// SOFTWARE_GL=1 reproduces a CI machine's software drawing on a machine that has a GPU.
const software = ci || Boolean(process.env.SOFTWARE_GL)

export default defineConfig({
  testDir: './world',
  testMatch: '*.spec.cjs',
  fullyParallel: true,
  // Software drawing takes every core for one page, and a frame that takes 1 ms on a GPU takes 60 ms or more.
  workers: software ? 2 : 4,
  timeout: software ? 180_000 : 30_000,
  forbidOnly: ci,
  reporter: [['list']],
  use: {
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    // A CI machine has no GPU. Chrome draws WebGL in software only when told it may.
    launchOptions: { args: software ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] : [] },
    trace: ci ? 'retain-on-failure' : 'off',
  },
})
