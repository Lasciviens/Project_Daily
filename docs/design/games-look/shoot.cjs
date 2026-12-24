// Renders the mock-ups to PNG. Usage: node shoot.cjs [A|B|C ...]
const { chromium } = require(require('path').resolve('node_modules/playwright'))
const D = __dirname + '/'
const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['C']
const shots = [['phone-library', 402, 874, 'library', ''], ['phone-game', 402, 874, 'game', ''], ['phone-fix', 402, 874, 'fix', ''], ['laptop-library', 1469, 680, 'library', ''], ['phone-library-dark', 402, 874, 'library', 'dark']]
;(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
  for (const d of dirs) for (const [name, w, h, screen, theme] of shots) {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })
    const p = await c.newPage(); const errs = []
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()))
    await p.goto(`file://${D}${d}.html?screen=${screen}&theme=${theme}`); await p.waitForTimeout(250)
    // Anything wider than its box (cut text that is not meant to be cut) or wider than the page.
    const over = await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => !e.closest('svg') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('trunc') && e.tagName !== 'MAIN').map(e => e.className + ':' + e.textContent.slice(0, 30)).slice(0, 8))
    await p.screenshot({ path: `${D}${d}-${name}.png` })
    console.log(d, name, errs.length ? 'ERRORS ' + errs.join(' | ') : 'ok', over.length ? 'OVERFLOW ' + JSON.stringify(over) : '')
    await c.close()
  }
  await b.close()
})()
