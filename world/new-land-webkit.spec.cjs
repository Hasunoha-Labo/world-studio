// The game's land and its town, in WebKit on a phone. The tests are in land-tests.cjs.
const { test } = require('@playwright/test')
const landTests = require('./land-tests.cjs')
test.use({ browserName: 'webkit', viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
landTests({ touch: true })
