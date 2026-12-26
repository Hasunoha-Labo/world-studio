// The game's land and its town, in Chromium with a mouse. The tests are in land-tests.cjs.
const { test } = require('@playwright/test')
const landTests = require('./land-tests.cjs')
test.use({ channel: 'chrome', viewport: { width: 960, height: 680 } })
landTests({ touch: false })
