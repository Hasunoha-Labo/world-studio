// WebKit (iPhone) property tests for the phone 「見かた」 list (issue #36).
const { test } = require('@playwright/test')
const { registerViewListSuite } = require('./view-list-suite.cjs')

test.use({
  browserName: 'webkit',
  viewport: { width: 390, height: 664 },
  hasTouch: true,
  isMobile: true,
})

registerViewListSuite(test, 'WebKit')
