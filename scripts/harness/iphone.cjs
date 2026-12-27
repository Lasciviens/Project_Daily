// The mocked app as the owner's iPhone shows it, for pictures the owner looks at: 402×874 at three times the pixels, the
// room iOS keeps for the clock bar and the home line, both drawn in, and the phone's Display scale.
//
//   const { iphone, sideBySide } = require('./scripts/harness/iphone.cjs')
//   const { page, shot } = await iphone(browser)                  // { theme: 'light', scale: 100, …installMocks' options }
//   await page.goto('http://127.0.0.1:5371/Project_Daily/#/goals'); await shot('/tmp/shots/goals.png')
//   await sideBySide(browser, '/tmp/shots/all.png', ['/tmp/shots/goals.png', …])
const fs = require('fs')
const { installMocks, SESSION } = require('./mock-server.cjs')

const SIZE = { width: 402, height: 874 }
/** What iOS keeps free on this phone (px): under the clock bar, over the home line. */
const EDGE = { top: 62, bottom: 34 }
/** The Display scale the owner's own screenshots of 27.11.2026 showed (docs/design/THEME.md §3). */
const OWNER_SCALE = 80

/** The clock, the camera, signal · Wi-Fi · battery, and the home line. */
function drawEdges(light) {
  const ink = light ? '#000' : '#fff', el = document.createElement('div')
  el.id = 'harness-ios'
  el.style.cssText = `position:fixed;inset:0;z-index:2147483647;pointer-events:none;color:${ink};font:600 17px Inter,system-ui`
  el.innerHTML = `<div style="position:absolute;left:52px;top:21px">21:10</div>
    <div style="position:absolute;left:138px;top:14px;width:126px;height:37px;border-radius:19px;background:#000"></div>
    <svg style="position:absolute;right:32px;top:25px" width="68" height="13" fill="${ink}"><rect y="8" width="3" height="5" rx="1"/><rect x="5" y="5.5" width="3" height="7.5" rx="1"/><rect x="10" y="3" width="3" height="10" rx="1"/><rect x="15" width="3" height="13" rx="1"/><path d="M24 4.5a8.5 8.5 0 0 1 12 0l-1.3 1.4a6.6 6.6 0 0 0-9.4 0zM26.4 7.2a5 5 0 0 1 7.2 0L30 11z"/><rect x="41" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="${ink}" opacity=".5"/><rect x="43" y="2.5" width="19" height="8" rx="2"/></svg>
    <div style="position:absolute;left:131px;bottom:8px;width:140px;height:5px;border-radius:3px;background:${ink}"></div>`
  document.documentElement.append(el)
}

/** A signed-in page on the mock, as that phone; `shot(file)` takes its picture. */
async function iphone(browser, { theme = 'dark', scale = OWNER_SCALE, ...mocks } = {}) {
  const context = await browser.newContext({
    viewport: SIZE, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: theme,
    timezoneId: 'Europe/Oslo', locale: 'en-GB', serviceWorkers: 'block',
  })
  const store = await installMocks(context, mocks)
  await context.addInitScript(([session, state]) => {
    localStorage.setItem('sb-mock-auth-token', JSON.stringify(session))
    localStorage.setItem('theme-preference', JSON.stringify({ state, version: 3 }))
  }, [SESSION, { theme, accent: 'blue', scale }])
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: EDGE.top, topMax: EDGE.top, bottom: EDGE.bottom, bottomMax: EDGE.bottom } })
  const shot = async file => {
    await page.evaluate(drawEdges, theme === 'light')
    await page.screenshot({ path: file })
    await page.evaluate(() => document.getElementById('harness-ios')?.remove())
  }
  return { context, page, store, shot }
}

/** Pictures in one row, each in its own proportions. */
async function sideBySide(browser, out, files, width = SIZE.width) {
  const page = await browser.newPage({ viewport: { width: files.length * (width + 16) + 16, height: 900 }, deviceScaleFactor: 2 })
  const img = file => `<img style="width:${width}px;height:auto;border-radius:${Math.round(width / 8)}px" src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}">`
  await page.setContent(`<body style="margin:0;padding:16px;background:#64748b;display:flex;align-items:flex-start;gap:16px">${files.map(img).join('')}</body>`)
  await page.locator('body').screenshot({ path: out })
  await page.close()
}

module.exports = { iphone, sideBySide }
