/** Real Electron file input and authenticated profile storage, using bundled artwork only. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

async function settings(page) {
  await page.locator('[data-slot="settings.launcher"] button').first().click()
  await page.getByRole('button', { name: '工作台背景' }).click()
  const panel = page.locator('[data-code2api-background-settings]')
  await panel.waitFor()
  return panel
}

export async function setBackground(page, home) {
  const path = join(home, 'code2api', 'background.v1')
  const endpoint = new URL('/code2api/background', page.url())
  assert.equal((await fetch(endpoint, { headers: { 'x-code2api': '1' } })).status, 401)
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
    .some(entry => entry.name.endsWith('/code2api/background'))), false)
  assert.equal(await page.evaluate(async () => (await fetch('/code2api/background')).status), 403)
  const mark = page.locator('[data-slot="conversation.hero.brand.mark"] > span').first()
  const start = page.locator('[data-code2api-start]').first()
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert.equal(await mark.evaluate(el => getComputedStyle(el).animationName), 'ink-seal-in')
    assert.match(await start.evaluate(el => getComputedStyle(el, '::before').transitionProperty), /transform/)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await mark.evaluate(el => getComputedStyle(el).animationName), 'none')
    assert.equal(await start.evaluate(el => getComputedStyle(el, '::before').transitionDuration), '0s')
  } finally { await page.emulateMedia({ reducedMotion: null }) }
  const panel = await settings(page)
  const picker = panel.locator('input[type=file]')
  const submit = panel.getByRole('button', { name: '保存背景' })
  await picker.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not a PNG') })
  await panel.getByRole('status').filter({ hasText: '无法使用' }).waitFor()
  assert.ok(await submit.isDisabled())
  await picker.setInputFiles(fileURLToPath(new URL('../public/hills.webp', import.meta.url)))
  await panel.locator('img').waitFor()
  const slider = panel.locator('input[type=range]')
  await slider.fill('0')
  assert.equal(await panel.locator('img').evaluate(img => img.style.opacity), '1')
  await slider.fill('100')
  assert.equal(await panel.locator('img').evaluate(img => img.style.opacity), '0')
  await slider.fill('37')
  await panel.locator('select').first().selectOption('contain')
  await panel.locator('select').last().selectOption('bottom')
  assert.ok(!existsSync(path))
  await submit.click()
  await page.locator('body[data-code2api-background=home]').waitFor()
  const picture = () => page.evaluate(() => document.body.style.getPropertyValue('--wall-image'))
  const original = await picture()
  assert.equal(original, 'url("' + await panel.locator('img').evaluate(img => img.src) + '")')
  await panel.locator('input[type=checkbox]').check()
  await submit.click()
  await page.locator('body[data-code2api-background=all]').waitFor()
  assert.equal(await picture(), original)
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600)
  const saved = readFileSync(path)
  assert.equal(await page.evaluate(async () => (await fetch('/code2api/background', {
    method: 'POST', headers: { 'x-code2api': '1', 'x-background': '{}', 'content-type': 'image/webp' }, body: 'bad',
  })).status), 400)
  assert.deepEqual(readFileSync(path), saved)
  await page.keyboard.press('Escape')
  const hero = page.locator('[data-slot="main.conversation"] > [data-phase="hero"]')
  assert.match(await hero.evaluate(root => getComputedStyle(root).backgroundImage), /blob:/)
  assert.equal(await hero.evaluate(root => getComputedStyle(root, '::after').content), 'none')
}

export async function resetBackground(page, home) {
  await page.locator('body[data-code2api-background=all]').waitFor()
  const panel = await settings(page)
  assert.equal(await panel.locator('input[type=range]').inputValue(), '37')
  assert.equal(await panel.locator('select').first().inputValue(), 'contain')
  assert.equal(await panel.locator('select').last().inputValue(), 'bottom')
  assert.ok(await panel.locator('input[type=checkbox]').isChecked())
  const image = await panel.locator('img').evaluate(img => img.src)
  assert.equal(await page.evaluate(() => document.body.style.getPropertyValue('--wall-image')), 'url("' + image + '")')
  await panel.getByRole('button', { name: '恢复默认' }).click()
  await panel.locator('[role=status]').filter({ hasText: '已恢复' }).waitFor()
  assert.ok(!existsSync(join(home, 'code2api', 'background.v1')))
  assert.equal(await page.locator('body').getAttribute('data-code2api-background'), null)
  assert.equal(await page.evaluate(async src => {
    const picture = new Image()
    picture.src = src
    return picture.decode().then(() => true, () => false)
  }, image), false)
  await page.keyboard.press('Escape')
}
