// Run with Playwright resolvable and the static Vite server on port 19054.
// node_modules/.bin/vite --config vite.pages.config.ts --host 127.0.0.1 --port 19054
// node --test scripts/check-planner.cjs
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { chromium } = require('playwright')

test('phone planner supports RC drag at overlapping marks and a private offline course preview', async () => {
  const browser = await chromium.launch()
  try {
    const origin = 'http://127.0.0.1:19054'
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, colorScheme: 'dark', serviceWorkers: 'block',
    })
    page.setDefaultTimeout(5000)
    await page.route('**/*', (route) => {
      const request = new URL(route.request().url())
      if (request.origin !== origin || request.pathname.startsWith('/api/')) return route.abort()
      return route.continue()
    })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { value: async ({ url }) => { window.shared = url } })
      Object.defineProperty(navigator, 'geolocation', { value: undefined })
    })
    await page.goto(origin, { waitUntil: 'networkidle' })
    const intro = page.locator('.pre-event-intro strong')
    assert.match(await intro.innerText(), /艇種.*参加艇数.*コース/u)
    assert.match(await intro.innerText(), /共有.*座標/u)
    const button = (name) => page.getByRole('button', { name })
    const longitude = page.getByRole('spinbutton', { name: '本部船の経度' })
    const share = button('設定コースを共有')
    await button(/本部船.*位置$/u).click()
    await page.locator('.pre-event-map__clearance').getByText(/離岸距離を確認できません/u).waitFor()
    assert(await button('大会URLを発行').isDisabled())
    const before = await longitude.inputValue()
    await button('本部船の位置を変える').click()
    const rc = page.locator('.pre-event-map-mark.is-editable')
    const box = await rc.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 35, y - 15, { steps: 10 })
    await page.mouse.up()
    assert.notEqual(await longitude.inputValue(), before)
    await button('移動を完了').click()

    const picker = page.getByRole('combobox', { name: '地図のマークを選ぶ' })
    await picker.selectOption({ index: 1 })
    assert(await button('現在地で打つ').isDisabled())
    await button('ここに行く').click()
    // Wait for Leaflet's flyTo to finish before closing navigation.
    await page.waitForTimeout(500)
    await button('マーク詳細を閉じる').click()
    await page.waitForFunction(() => {
      const map = document.querySelector('.pre-event-map').getBoundingClientRect()
      return Array.from(document.querySelectorAll('.pre-event-map-mark')).every((mark) => {
        const { top, bottom, left, right } = mark.getBoundingClientRect()
        return top >= map.top && bottom <= map.bottom && left >= map.left && right <= map.right
      })
    })
    await button(/風・長さ.*推奨値/u).click()
    const speed = page.getByRole('spinbutton', { name: '風速（kt）' })
    await speed.fill('0')
    assert(await share.isDisabled())
    await speed.fill('8.5')
    await page.getByRole('radio', { name: '1マーク距離を入力' }).click()
    const distance = page.getByRole('spinbutton', { name: '1マークまでの距離（m）' })
    await distance.fill('901')
    assert(await share.isDisabled())
    await button('変更を全マークに反映').click()
    await share.click()
    const shared = await page.evaluate(() => window.shared)
    assert(shared.startsWith(origin + '/#course='))
    await page.goto(shared)
    await page.reload({ waitUntil: 'networkidle' })
    await button(/風・長さ.*推奨値/u).click()
    assert.equal(await speed.inputValue(), '8.5')
    assert.equal(await distance.inputValue(), '901')
    assert.equal(await page.locator('.pre-event-map-mark.is-recorded').count(), 0)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  } finally {
    await browser.close()
  }
})
