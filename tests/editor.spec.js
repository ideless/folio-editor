import { test, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const demo = pathToFileURL('demo-dist/index.html').href
test('the offline demo loads all Forma fonts and includes their notices', async ({ page }) => {
  await page.goto(demo)
  const families = await page.evaluate(async () => {
    const fonts = [...document.fonts].filter((font) => font.family.startsWith('Forma'))
    await Promise.all(fonts.map((font) => font.load()))
    return fonts.map((font) => font.family).sort()
  })
  const expected = ['FormaMath', 'FormaScript', 'FormaScriptScript', 'FormaText']
  if (existsSync('node_modules/forma-input/src/fonts/NewCMMath-Book.otf')) {
    expected.push('FormaMathFallback', 'FormaTextFallback')
  }
  expect(families).toEqual(expected.sort())
  const notices = await page.locator('#notices').textContent()
  expect(notices).toContain('New Computer Modern by Antonis Tsolomitis')
  expect(notices).toContain('GUST is the Polish TeX Users Group')
})
test('browser commands', async ({ page }) => {
  await page.goto(pathToFileURL('check-dist/index.html').href)
  await expect(page.locator('#report .fail')).toHaveText([])
  await expect(page.locator('#summary')).toHaveText(/passed, 0 failed$/)
})
test('protected fields retain editable gaps and survive native editing', async ({ page }) => {
  await page.goto(pathToFileURL('check-dist/index.html').href)
  await expect(page.locator('#summary')).toHaveText(/passed, 0 failed$/)
  const fields = page.locator('#fields')
  const content = fields.locator('.fo-content')
  const labels = content.locator('.field-label')
  const paragraphs = content.locator('p')
  await expect(labels).toHaveText(['idea', 'proof'])
  await paragraphs.first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Delete')
  await paragraphs.nth(1).click()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Delete')
  await page.keyboard.type('Thought')
  await page.keyboard.press('Control+z')
  await expect(paragraphs.nth(1)).toHaveText('')
  await page.keyboard.press('Control+Shift+z')
  await expect(paragraphs.nth(1)).toHaveText('Thought')
  await paragraphs.last().click()
  await page.keyboard.press('Backspace')
  await page.keyboard.type('Argument')
  for (const key of ['Delete', 'Backspace', 'x', 'Enter', 'Control+b']) {
    await content.evaluate((root) => {
      const ps = root.querySelectorAll('p')
      getSelection().setBaseAndExtent(ps[0].firstChild, 2, ps[2].firstChild, 3)
    })
    await page.keyboard.press(key)
    await expect(labels).toHaveText(['idea', 'proof'])
  }
  await fields.getByRole('button', { name: 'Markdown', exact: true }).click()
  await expect(fields.locator('textarea.fo-source')).toHaveValue(
    'Before\n\n<!-- idea -->\n\nThought\n\n<!-- proof -->\n\nArgument',
  )
  await fields.locator('textarea.fo-source').fill('<!-- changed -->')
  await fields.getByRole('button', { name: 'Write' }).click()
  await expect(labels).toHaveText(['changed'])
  await paragraphs.last().click()
  await page.keyboard.type('<!-- typed -->')
  await expect(labels).toHaveText(['changed', 'typed'])
  await page.keyboard.type('After')
  await expect(paragraphs.last()).toHaveText('After')
})
test('edit a formula, verify source, undo, and insert via backslash menu', async ({ page }) => {
  await page.goto(demo)
  await page.locator('div.fo-math').first().click()
  await expect(page.locator('.fo-content div.fo-math .fm-keyboard')).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('abc')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await expect(page.locator('.fo-source')).toHaveValue(/abc/)
  await page.getByRole('button', { name: 'Write' }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('div.fo-math').first()).toHaveAttribute('data-latex', /frac/)
  await page.locator('.fo-content h1').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' \\inline-math')
  await page.keyboard.press('Enter')
  await page.locator('.fm-keyboard').pressSequentially('x')
  await page.keyboard.press('Enter')
  await expect(page.locator('h1 .fo-math')).toHaveAttribute('data-latex', 'x')
})
test('empty formulas stay clickable and support undo', async ({ page }) => {
  const content = await writeDocument(page, 'Before\n\nAfter')
  const before = content.locator('p').first()
  await before.click()
  await page.keyboard.press('End')
  await page.keyboard.type('$')
  await content.locator('p').last().click()
  const inline = before.locator('span.fo-math')
  await expect(inline.locator('.fm-empty')).toBeVisible()
  await inline.click()
  await page.keyboard.type('x')
  await page.keyboard.press('Enter')
  await expect(inline).toHaveAttribute('data-latex', 'x')
  await page.keyboard.type('$$')
  await page.keyboard.press('Escape')
  const display = content.locator('div.fo-math')
  await expect(display.locator('.fm-empty')).toBeVisible()
  await expect(content).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(display).toHaveCount(0)
  await expect(content.locator('.fo-math')).toHaveCount(1)
  await page.keyboard.press('Control+Shift+z')
  await display.click()
  await page.keyboard.type('y')
  await page.keyboard.press('Enter')
  await expect(display).toHaveAttribute('data-latex', 'y')
})
test('block symbols and labeled arrows stay in place on focus and blur', async ({ page }) => {
  await page.goto(demo)
  const latex = String.raw`-\frac{1}{n}\log_{2}\mathcal{V}\left(G\right)=1-\frac{1}{n}\sum_{v}h\left(T_{v}\right)+o_{\mathbb{P}}\left(1\right)\xrightarrow{\mathbb{P}}\gamma\left[c\right]^{2}.`
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await page.locator('.fo-source').fill('$$\n' + latex + '\n$$\n\nAfter')
  await page.getByRole('button', { name: 'Write' }).click()
  const block = page.locator('div.fo-math')
  const positions = () =>
    block.locator('math :is(mi, mn, mo, svg, mfrac)').evaluateAll((symbols) =>
      symbols.map((symbol) => {
        const { x, y, width, height } = symbol.getBoundingClientRect()
        return [x, y, width, height]
      }),
    )
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(block.locator('.fm-arrow svg').first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    if (width === 390) await block.evaluate((node) => (node.scrollLeft = 40))
    const before = await positions()
    await block.click()
    await expect(block.locator('.fm-keyboard')).toBeFocused()
    await expect.poll(positions).toEqual(before)
    await page.locator('.fo-content p').click()
    await expect(block.locator(':scope > math')).toBeVisible()
    expect(await positions()).toEqual(before)
  }
})
test('Forma commands scroll vertically and keep the selection visible', async ({ page }) => {
  await page.goto(demo)
  for (const [selector, width, height] of [
    ['span.fo-math', 1024, 640],
    ['div.fo-math', 320, 700],
  ]) {
    await page.setViewportSize({ width, height })
    await page.locator(selector).first().click()
    await page.keyboard.type('\\')
    await expect(page.locator('.fm-menu')).toBeInViewport({ ratio: 1 })
    for (const list of ['.fm-tabs', '.fm-results']) {
      expect(await page.locator(list).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    const results = page.locator('.fm-results')
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowDown')
    await expect(results.getByRole('option', { selected: true })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
  }
})
test('demo fits small screens', async ({ page }) => {
  await page.goto(demo)
  for (const width of [320, 390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await expect(page.locator('.fo-content img')).toBeVisible()
  }
})

test('native selection survives backslash and typing, dollar switches to Forma', async ({
  page,
}) => {
  await page.goto(demo)
  const title = page.locator('.fo-content h1')
  // Target the first word, since the heading rule spans the full column.
  await title.dblclick({ position: { x: 20, y: 18 } })
  const selected = await page.evaluate(() => getSelection().toString())
  expect(selected.trim()).not.toBe('')
  await page.keyboard.type('\\bold')
  await expect(page.locator('.fo-query')).toHaveText('\\bold')
  expect(await page.evaluate(() => getSelection().toString())).toBe(selected)
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => getSelection().toString())).toBe(selected)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('$')
  await expect(title.locator('.fm-keyboard')).toBeFocused()
  await page.keyboard.type('\\frac')
  await page.keyboard.press('Enter')
  await expect(title.locator('.fm-field mfrac')).toBeVisible()
})

async function writeDocument(page, source) {
  await page.goto(demo)
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await page.locator('.fo-source').fill(source)
  await page.getByRole('button', { name: 'Write', exact: true }).click()
  return page.locator('.fo-content')
}

test('keyboard copy and paste preserve formatting inside a word', async ({ page }) => {
  const content = await writeDocument(page, 'See [**partial**](/abc) here.\n\nTarget')
  await content.focus()
  await content.locator('strong').evaluate((strong) => {
    getSelection().setBaseAndExtent(strong.firstChild, 1, strong.firstChild, 4)
  })
  await page.keyboard.press('ControlOrMeta+c')
  await content
    .locator('p')
    .last()
    .evaluate((p) => getSelection().selectAllChildren(p))
  await page.keyboard.press('ControlOrMeta+v')
  await expect(content.locator('p').last().locator('a[href="/abc"] strong')).toHaveText('art')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(content.locator('p').last()).toHaveText('Target')
})

for (const [name, trigger, selector] of [
  ['document', '\\', '.fo-popover'],
  ['formula', '$\\', '.fm-menu'],
]) {
  test(`${name} commands stay inside a compact editor`, async ({ page }) => {
    const content = await writeDocument(page, 'First\n\nLast')
    await page.addStyleTag({
      content: `
        .fo-editor { width: 340px; margin: auto; transform: translateZ(0); }
        .fo-bar { display: none; }
        .fo-content { min-height: 0; padding: 12px; text-align: right; }
        .fo-content p { margin: 0; }
        .fo-content p + p { margin-top: 100px; }
      `,
    })
    const editor = page.locator('.fo-editor')
    const menu = page.locator(selector)
    for (const first of [true, false]) {
      const paragraph = first ? content.locator('p').first() : content.locator('p').last()
      await paragraph.click()
      await page.keyboard.press('End')
      const before = await editor.evaluate((el) => el.scrollHeight)
      await page.keyboard.type(trigger)
      await expect(menu).toBeVisible()
      if (!first) {
        await editor.evaluate((el) => (el.style.width = '180px'))
        await expect.poll(async () => (await menu.boundingBox()).width).toBeLessThan(180)
      }
      const box = await editor.boundingBox()
      const popup = await menu.boundingBox()
      const anchor = await paragraph.boundingBox()
      expect(popup.x).toBeGreaterThanOrEqual(box.x)
      expect(popup.x + popup.width).toBeLessThanOrEqual(box.x + box.width)
      if (first) {
        expect(popup.y).toBeGreaterThanOrEqual(anchor.y + anchor.height)
        expect(popup.y + popup.height).toBeLessThanOrEqual(box.y + box.height)
      } else {
        expect(popup.y).toBeGreaterThanOrEqual(box.y)
        expect(popup.y + popup.height).toBeLessThanOrEqual(anchor.y)
      }
      expect(await editor.evaluate((el) => el.scrollHeight)).toEqual(before)
      expect(await editor.evaluate((el) => el.scrollWidth)).toEqual(box.width)
      expect(await menu.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(popup.width)
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown')
      const current = menu.locator('.fo-current, [aria-selected=true]')
      await expect(current).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
    }
  })
}

test('toolbar and typed commands toggle current and selected lines in place', async ({ page }) => {
  const content = await writeDocument(page, 'first\n\nsecond\n\nthird')
  await content.locator('p').nth(1).click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.locator('[data-command=bulletList]').click()
  await expect(content.locator('li')).toHaveText('second')
  await page.keyboard.type('\\bulletList')
  await page.keyboard.press('Enter')
  await page.keyboard.type('X')
  await expect(content.locator('p')).toHaveText(['first', 'sXecond', 'third'])
  await content.evaluate((el) => {
    const [a, b] = el.children
    getSelection().setBaseAndExtent(a.firstChild, 1, b.firstChild, 3)
  })
  await page.keyboard.type('\\quote')
  await page.keyboard.press('Enter')
  await expect(content.locator('blockquote p')).toHaveText(['first', 'sXecond'])
  await page.locator('[data-command=quote]').click()
  await expect(content.locator('blockquote')).toHaveCount(0)
  await expect(content.locator('p')).toHaveText(['first', 'sXecond', 'third'])
})

test('link popup anchors to text and dismisses without blocking the editor', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 680 })
  const content = await writeDocument(page, 'Read more\n\nOne\n\nTwo\n\nThree\n\nAfter')
  const text = content.locator('p').first()
  await text.evaluate((node) => getSelection().selectAllChildren(node))
  await page.locator('[data-command=link]').click()
  const popup = page.locator('.fo-link-popup')
  const input = popup.getByRole('textbox', { name: 'URL' })
  await expect(input).toBeFocused()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(popup).toBeInViewport({ ratio: 1 })
  const anchor = await text.boundingBox()
  const box = await popup.boundingBox()
  expect(Math.abs(box.y - anchor.y - anchor.height)).toBeLessThan(20)
  const urlWidth = (await input.boundingBox()).width
  expect(urlWidth).toBeGreaterThan(300)
  await input.fill('/details')
  await input.press('Enter')
  await expect(text.locator('a')).toHaveAttribute('href', '/details')
  await page.locator('[data-command=link]').click()
  await expect(input).toHaveValue('/details')
  await input.press('Escape')
  await text.locator('a').click()
  await expect(input).toHaveValue('/details')
  expect((await input.boundingBox()).width).toBe(urlWidth)
  await input.fill('/ignored')
  await content.locator('p').last().click()
  await expect(popup).toBeHidden()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await expect(content.locator('p').last()).toHaveText('After!')
  await expect(text.locator('a')).toHaveAttribute('href', '/details')
})

test('the link command edits a whole selected anchor without replacing adjacent text', async ({
  page,
}) => {
  const content = await writeDocument(page, 'See [details](/old) here')
  await content.locator('a').evaluate((link) => {
    const range = document.createRange()
    range.selectNode(link)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await page.keyboard.press('Control+k')
  const input = page.locator('.fo-link-popup [aria-label=URL]')
  await expect(input).toHaveValue('/old')
  await input.fill('notes://open/42')
  await input.press('Enter')
  await expect(content.locator('a')).toHaveAttribute('href', 'notes://open/42')
  await expect(content.locator('p')).toHaveText('See details here')
})

test('link popup gives a long URL the full field width on desktop', async ({ page }) => {
  const url = 'https://example.org/articles/normal-distribution/standardization'
  const content = await writeDocument(page, `[Read more](${url})`)
  await content.locator('a').click()
  const popup = page.getByRole('group', { name: 'Edit link' })
  const input = popup.getByRole('textbox', { name: 'URL' })
  await expect(input).toHaveValue(url)
  const text = popup.getByRole('textbox', { name: 'Text' })
  const width = (await input.boundingBox()).width
  expect(width).toBeGreaterThan(400)
  expect(width).toBe((await text.boundingBox()).width)
  await popup.getByRole('button', { name: 'Cancel' }).click()
  await expect(popup).toBeHidden()
})

test('create, edit and resize a table with keyboard commands', async ({ page }) => {
  const content = await writeDocument(page, 'Intro')
  await content.locator('p').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('\\table')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Name')
  await page.keyboard.press('Tab')
  await page.keyboard.type('Count')
  await page.keyboard.press('Enter')
  await page.keyboard.type('3')
  await expect(content.locator('th')).toHaveText(['Name', 'Count', ''])
  await expect(content.locator('td').nth(1)).toHaveText('3')
  await page.keyboard.type('\\table')
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: 'Add column right' }).click()
  await expect(content.locator('th')).toHaveCount(4)
  await page.keyboard.press('Control+z')
  await expect(content.locator('th')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.keyboard.type('After')
  await expect(content.locator('p').last()).toHaveText('After')
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await expect(page.locator('.fo-source')).toHaveValue(
    /Intro\n\n\| Name +\| Count .*\n\| -+ \| -+ .*\n\| +\| 3 .*\n.*\n\nAfter/,
  )
})

test('empty list items become editable paragraphs between their neighbors', async ({ page }) => {
  const content = await writeDocument(page, '3. first\n4. last')
  await content.locator('li').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Backspace')
  await expect(content.locator(':scope > p')).toHaveText('')
  await page.keyboard.type('middle')
  await expect(content.locator(':scope > p')).toHaveText('middle')
  await expect(content.locator('li')).toHaveText(['first', 'last'])
  await expect(content.locator('ol').last()).toHaveAttribute('start', '5')
})

test('type, revisit and continue after a display formula in a numbered item', async ({ page }) => {
  const content = await writeDocument(page, '8. before\n9. next')
  const item = content.locator('ol > li').first()
  await item.click()
  await page.keyboard.press('End')
  await page.keyboard.type('$$x')
  await expect(item.locator('div.fo-live .fm-keyboard')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('after')
  await expect(item.locator(':scope > p')).toHaveText(['before', 'after'])
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowLeft')
  await expectBlockCaret(item.locator('div.fo-math'))
  await page.keyboard.press('ArrowLeft')
  await expect(item.locator('.fm-keyboard')).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('y')
  await page.keyboard.press('Enter')
  await expect(item.locator('div.fo-math')).toHaveAttribute('data-latex', 'y')
  await page.keyboard.press('Control+z')
  await expect(item.locator('div.fo-math')).toHaveAttribute('data-latex', 'x')
  await expect(content.locator('li')).toHaveCount(2)
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await expect(page.locator('.fo-source')).toHaveValue(
    '8. before\n   $$\n   x\n   $$\n   after\n9. next',
  )
})

async function expectBlockCaret(block, side = 'after') {
  await expect(block).toHaveAttribute('data-fo-caret', side)
  await expect(block).toHaveCSS('box-shadow', /1px 0px 0px 0px/)
  await expect(block).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)')
  expect(
    await block.evaluate((el, side) => {
      const selection = getSelection()
      return (
        selection.isCollapsed &&
        selection.anchorNode === el.parentNode &&
        selection.anchorNode.childNodes[selection.anchorOffset - (side === 'after' ? 1 : 0)] === el
      )
    }, side),
  ).toBe(true)
}

test('Right Arrow exits only at the end of a code block and Left Arrow returns', async ({
  page,
}) => {
  const content = await writeDocument(page, 'Before\n\n```js\none\ntwo\n```\n\nAfter')
  const code = content.locator('pre')
  await code.click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('X')
  await expect(code).toHaveText('oXne\ntwo')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowRight')
  await expectBlockCaret(code)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('!')
  await expect(code).toHaveText('oXne\ntwo!')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Backspace')
  await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
  await page.keyboard.press('Control+z')
  await expectBlockCaret(code)
  await expect(code).toHaveAttribute('data-lang', 'js')
})

for (const [selector, source] of [
  ['div.fo-math', '$$\\frac{x}{y}$$'],
  ['pre', '```\nfirst\nsecond\n```'],
  ['table', '| A | B |\n| - | - |\n| 1 | 2 |'],
]) {
  test(`Enter at the end of ${selector} inserts before the following paragraph`, async ({
    page,
  }) => {
    const content = await writeDocument(page, 'Before\n\n' + source + '\n\n**After**')
    const block = content.locator(selector)
    await content.locator('strong').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(block)
    await page.keyboard.press('Enter')
    await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
    await page.keyboard.type('Middle')
    await expect(content.locator('p')).toHaveText(['Before', 'Middle', 'After'])
    await expect(content.locator('strong')).toHaveText('After')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await expectBlockCaret(block)
    await expect(content.locator('p')).toHaveText(['Before', 'After'])
  })

  test(`the left edge of ${selector} supports entry, exit and whole-block selection`, async ({
    page,
  }) => {
    const content = await writeDocument(page, 'Before\n\n' + source + '\n\nAfter')
    const block = content.locator(selector)
    await content.locator('p').first().click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowRight')
    await expectBlockCaret(block, 'before')
    await page.keyboard.press('Backspace')
    await expect(content.locator('p')).toHaveText(['Before', 'After'])
    await page.keyboard.press('ArrowRight')
    await expectBlockCaret(block, 'before')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(block, 'before')
    await page.keyboard.press('Enter')
    await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
    await page.keyboard.press('Delete')
    await expectBlockCaret(block, 'before')
    await page.keyboard.press('Shift+ArrowRight')
    expect(
      await block.evaluate((el) => {
        const range = getSelection().getRangeAt(0)
        return (
          range.startContainer === el.parentNode &&
          range.endContainer === el.parentNode &&
          range.endOffset === range.startOffset + 1 &&
          el.parentNode.childNodes[range.startOffset] === el
        )
      }),
    ).toBe(true)
    await page.keyboard.type('Replacement')
    await expect(block).toHaveCount(0)
    await expect(content.locator('p')).toHaveText(['Before', 'Replacement', 'After'])
    await page.keyboard.press('Control+z')
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(block, 'before')
    await page.keyboard.press('Delete')
    await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
    await expect(block).toHaveCount(0)
  })

  test(`Backspace removes an empty paragraph after ${selector} and returns to its edge`, async ({
    page,
  }) => {
    const content = await writeDocument(page, 'Before\n\n' + source)
    const block = content.locator(selector)
    await expectBlockCaret(block)
    await page.keyboard.press('Enter')
    await expect(content.locator('p')).toHaveText(['Before', ''])
    await page.keyboard.press('Backspace')
    await expectBlockCaret(block)
    await expect(content.locator('p')).toHaveText(['Before'])
    await page.keyboard.press('Control+z')
    await expect(content.locator('p')).toHaveText(['Before', ''])
    await expect(block).toHaveCount(1)
  })

  test(`Backspace at the start of a populated paragraph deletes only ${selector}`, async ({
    page,
  }) => {
    const content = await writeDocument(page, 'Before\n\n' + source + '\n\n**After**')
    const block = content.locator(selector)
    await content.locator('strong').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await expect(block).toHaveCount(0)
    await expect(content.locator('p')).toHaveText(['Before', 'After'])
    await expect(content.locator('strong')).toHaveText('After')
    await page.keyboard.type('X')
    await expect(content.locator('p').last()).toHaveText('XAfter')
  })

  test(`Left Arrow from the next paragraph stops at the right edge of ${selector}`, async ({
    page,
  }) => {
    const content = await writeDocument(page, 'Before\n\n' + source + '\n\n**After**')
    const block = content.locator(selector)
    await content.locator('strong').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(block)
    await page.keyboard.press('Delete')
    await expect(content.locator('p')).toHaveText(['Before', 'After'])
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(block)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(block)
    await page.keyboard.press('Backspace')
    await expect(block).toHaveCount(0)
    await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
  })

  test(`clicking beside ${selector} shows a blinking caret and Backspace replaces the block`, async ({
    page,
  }) => {
    const content = await writeDocument(page, 'Before\n\n' + source + '\n\nAfter')
    const block = content.locator(selector)
    const box = await block.boundingBox()
    await page.mouse.click(box.x + box.width + 4, box.y + box.height / 2)
    await expectBlockCaret(block)
    const blink = await block.evaluate((el) => {
      const animation = el.getAnimations().find((a) => a.animationName === 'fo-caret-blink')
      animation.pause()
      const { duration, iterations } = animation.effect.getTiming()
      const shadows = [0, 0.6, 1.1].map((t) => {
        animation.currentTime = t * duration
        return getComputedStyle(el).boxShadow
      })
      return { duration, repeats: iterations === Infinity, shadows }
    })
    expect(blink.duration).toBeCloseTo(1060)
    expect(blink.repeats).toBe(true)
    expect(blink.shadows[0]).toMatch(/1px 0px 0px 0px/)
    // Chromium represents an animated 'none' as a transparent shadow.
    expect(blink.shadows[1]).toMatch(/^(none|rgba\(0, 0, 0, 0\) 0px 0px 0px 0px)$/)
    expect(blink.shadows[2]).toBe(blink.shadows[0])
    await page.keyboard.press('Backspace')
    await expect(block).toHaveCount(0)
    await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
    await page.keyboard.type('replacement')
    await expect(content.locator('p')).toHaveText(['Before', 'replacement', 'After'])
  })
}

test('consecutive atoms share a caret without merging code and prose', async ({ page }) => {
  const content = await writeDocument(page, 'Before\n\n$$x$$\n\n```js\ncode\n```\n\nAfter')
  const math = content.locator('div.fo-math')
  const code = content.locator('pre')
  const box = await math.boundingBox()
  await page.mouse.click(box.x - 4, box.y + box.height / 2)
  await expectBlockCaret(math, 'before')
  await page.keyboard.press('End')
  await expectBlockCaret(math)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Backspace')
  await expectBlockCaret(math)
  await page.keyboard.press('End')
  await expectBlockCaret(code)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Delete')
  await expectBlockCaret(code)
  await page.keyboard.press('Home')
  await expectBlockCaret(math)
  await expect(content.locator('p')).toHaveText(['Before', 'After'])
  await page.keyboard.press('Enter')
  await page.keyboard.type('New')
  await expect(content.locator('div.fo-math + p')).toHaveText('New')
  await expect(code).toHaveText('code')
  await expect(code).toHaveAttribute('data-lang', 'js')
})

test('Enter can insert multiple paragraphs after a block in a list item', async ({ page }) => {
  const content = await writeDocument(page, '- Before\n  $$x$$\n  After\n- Next')
  const item = content.locator('li').first()
  const math = item.locator('div.fo-math')
  await item.locator('p').last().click()
  await page.keyboard.press('Home')
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('ArrowLeft')
    await expectBlockCaret(math)
    await page.keyboard.press('Enter')
  }
  await page.keyboard.type('X')
  await expect(item.locator('p')).toHaveText(['Before', 'X', '', 'After'])
  await page.keyboard.press('Backspace')
  await expect(item.locator('p')).toHaveText(['Before', '', '', 'After'])
  await page.keyboard.press('Backspace')
  await expectBlockCaret(math)
  await expect(item.locator('p')).toHaveText(['Before', '', 'After'])
  await expect(content.locator('li').last()).toHaveText('Next')
})

async function tableCaret(table) {
  return table.evaluate((el) => {
    const range = getSelection().getRangeAt(0).cloneRange()
    const cell = [...el.querySelectorAll('th,td')].find((c) => c.contains(range.startContainer))
    if (!cell || !range.collapsed) return null
    range.setStart(cell, 0)
    return [cell.parentElement.rowIndex, cell.cellIndex, range.toString().length]
  })
}

test('Left and Right traverse text, empty cells and row boundaries in reading order', async ({
  page,
}) => {
  const content = await writeDocument(page, '| A | B |\n| - | - |\n| | **cd** |')
  const table = content.locator('table')
  await table.locator('th').last().click()
  await page.keyboard.press('Home')
  for (const expected of [
    [0, 1, 1],
    [1, 0, 0],
    [1, 1, 0],
    [1, 1, 1],
  ]) {
    await page.keyboard.press('ArrowRight')
    expect(await tableCaret(table)).toEqual(expected)
  }
  await page.keyboard.press('Shift+ArrowLeft')
  expect(await page.evaluate(() => getSelection().toString())).toBe('c')
  for (const expected of [
    [1, 1, 0],
    [1, 0, 0],
    [0, 1, 1],
    [0, 1, 0],
    [0, 0, 1],
    [0, 0, 0],
  ]) {
    await page.keyboard.press('ArrowLeft')
    expect(await tableCaret(table)).toEqual(expected)
  }
  await page.keyboard.press('ArrowLeft')
  await expectBlockCaret(table, 'before')
})

test('Up and Down keep the column and restore the caret across empty cells and table edges', async ({
  page,
}) => {
  const content = await writeDocument(
    page,
    '| A | abcd | C |\n| - | - | - |\n| d | | f |\n| g | abcd | i |',
  )
  const table = content.locator('table')
  await table.locator('th').nth(1).click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowUp')
  await expectBlockCaret(table, 'before')
  for (const [row, offset] of [
    [0, 2],
    [1, 0],
    [2, 2],
  ]) {
    await page.keyboard.press('ArrowDown')
    expect(await tableCaret(table)).toEqual([row, 1, offset])
  }
  await page.keyboard.press('ArrowDown')
  await expectBlockCaret(table)
  await expect(table.locator('tr')).toHaveCount(3)
  for (const [row, offset] of [
    [2, 2],
    [1, 0],
    [0, 2],
  ]) {
    await page.keyboard.press('ArrowUp')
    expect(await tableCaret(table)).toEqual([row, 1, offset])
  }
})

test('vertical arrows traverse wrapped lines before changing rows', async ({ page }) => {
  const content = await writeDocument(
    page,
    '| A | B |\n| - | - |\n| x | one two three four five |\n| y | z |',
  )
  const table = content.locator('table')
  await table.evaluate((el) => {
    el.style.font = '16px/1.5 monospace'
    el.style.width = '32ch'
  })
  await table.locator('th').last().click()
  await page.keyboard.press('Home')
  expect(await tableCaret(table)).toEqual([0, 1, 0])
  await page.keyboard.press('ArrowDown')
  expect(await tableCaret(table)).toEqual([1, 1, 0])
  await page.keyboard.press('ArrowDown')
  const secondLine = await tableCaret(table)
  expect(secondLine).toEqual([1, 1, expect.any(Number)])
  expect(secondLine[2]).toBeGreaterThan(0)
  await page.keyboard.press('ArrowDown')
  expect(await tableCaret(table)).toEqual([2, 1, 0])
  await page.keyboard.press('ArrowUp')
  expect(await tableCaret(table)).toEqual(secondLine)
  await page.keyboard.press('ArrowUp')
  expect(await tableCaret(table)).toEqual([1, 1, 0])
})

test('the table caret supports re-entry, replacement, undo and typing', async ({ page }) => {
  const content = await writeDocument(page, 'Before\n\n| A | B |\n| - | - |\n| c | end |\n\nAfter')
  const table = content.locator('table')
  const last = table.locator('td').last()
  await last.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('X')
  await expect(last).toHaveText('eXnd')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowRight')
  await expectBlockCaret(table)
  await page.keyboard.press('ArrowLeft')
  await expect(table).toHaveCSS('box-shadow', 'none')
  await page.keyboard.type('!')
  await expect(last).toHaveText('eXnd!')
  await page.keyboard.press('Escape')
  await expectBlockCaret(table)
  await page.keyboard.press('Backspace')
  await expect(table).toHaveCount(0)
  await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
  await page.keyboard.press('Control+z')
  await expectBlockCaret(table)
  await page.keyboard.type('Start ')
  await expect(content.locator('p')).toHaveText(['Before', 'Start After'])
})

test('a table can end a nested list item without a trailing line', async ({ page }) => {
  const content = await writeDocument(
    page,
    '- Outer\n  - Inner\n    | A |\n    | - |\n    | x |\n  - Last',
  )
  const table = content.locator('li li > table:last-child')
  await table.locator('td').click()
  await page.keyboard.press('Alt+Enter')
  await expectBlockCaret(table)
  await page.keyboard.press('Shift+Enter')
  await expect(content.locator('li li > table + p')).toHaveText('')
  await page.keyboard.press('Backspace')
  await expectBlockCaret(table)
  await page.keyboard.press('Enter')
  await page.keyboard.type('Next')
  await expect(table).toHaveCount(1)
  await expect(content.locator('li li').nth(1)).toHaveText('Next')
  await expect(content.locator('li li').last()).toHaveText('Last')
})

test('a final document formula keeps the caret at its edge until writing resumes', async ({
  page,
}) => {
  const content = await writeDocument(page, 'Before\n\n$$x$$')
  const formula = content.locator(':scope > div.fo-math')
  const atEnd = async () => {
    await expect(content.locator(':scope > div.fo-math:last-child')).toHaveCount(1)
    expect(
      await content.evaluate((root) => {
        const selection = getSelection()
        return selection.anchorNode === root && selection.anchorOffset === root.childNodes.length
      }),
    ).toBe(true)
  }
  await atEnd()
  const initial = await formula.boundingBox()
  await page.keyboard.press('ArrowLeft')
  await expect(formula.locator('.fm-keyboard')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await atEnd()
  await page.keyboard.type('a')
  await expect(content.locator('p')).toHaveText(['Before', 'a'])
  expect((await formula.boundingBox()).y).toBeCloseTo(initial.y)
  await page.keyboard.press('Backspace')
  await atEnd()
  await page.keyboard.press('Enter')
  await page.keyboard.type('After')
  await expect(content.locator('p')).toHaveText(['Before', 'After'])
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await expect(page.locator('.fo-source')).toHaveValue('Before\n\n$$\nx\n$$\n\nAfter')
})

for (const [name, source, selector] of [
  ['document', 'Before\n\n$$x$$\n\nAfter', '.fo-content'],
  ['list item', '- Before\n  $$x$$\n  After\n- Next', '.fo-content li:first-child'],
]) {
  test(`Right Arrow then Backspace leaves a blank paragraph in the ${name}`, async ({ page }) => {
    await writeDocument(page, source)
    const parent = page.locator(selector)
    const formula = parent.locator('div.fo-math')
    await formula.click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowRight')
    await expect(formula.locator('.fm-keyboard')).toHaveCount(0)
    await expectBlockCaret(formula)
    await page.keyboard.press('Backspace')
    await expect(formula).toHaveCount(0)
    await expect(parent.locator('p')).toHaveText(['Before', '', 'After'])
    await page.keyboard.type('New')
    await expect(parent.locator('p')).toHaveText(['Before', 'New', 'After'])
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await expect(formula).toHaveAttribute('data-latex', 'x')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.type('Start ')
    await expect(parent.locator('p')).toHaveText(['Before', 'Start After'])
  })
}

test('Backspace after adjacent displays deletes just the final formula', async ({ page }) => {
  const content = await writeDocument(page, '$$x$$\n\n$$y$$')
  const formulas = content.locator('div.fo-math')
  await page.keyboard.press('Backspace')
  await expect(formulas).toHaveCount(1)
  await expect(formulas).toHaveAttribute('data-latex', 'x')
  await expect(content.locator('div.fo-math + p > br')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(formulas).toHaveCount(2)
})

test('a final display formula leaves no empty line before the next item', async ({ page }) => {
  const content = await writeDocument(page, '- first\n- last')
  const item = content.locator('li').first()
  await item.click()
  await page.keyboard.press('End')
  await page.keyboard.type('$$x')
  await page.keyboard.press('Enter')
  const formula = item.locator(':scope > div.fo-math:last-child')
  await expect(formula).toHaveCount(1)
  const gap = await formula.evaluate(
    (el) => el.parentElement.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
  )
  expect(Math.abs(gap)).toBeLessThan(1)
  await page.keyboard.type('a')
  await expect(item.locator('p')).toHaveText(['first', 'a'])
  await page.keyboard.press('Backspace')
  await expect(formula).toHaveCount(1)
  await page.keyboard.press('Enter')
  await page.keyboard.type('next')
  await expect(formula).toHaveCount(1)
  await expect(content.locator('li')).toHaveCount(3)
  await expect(content.locator('li').nth(1)).toHaveText('next')
  await expect(content.locator('li').last()).toHaveText('last')
})

test('a new list item can begin with a math container', async ({ page }) => {
  const content = await writeDocument(page, '- first\n- last')
  await content.locator('li').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('\\math-container')
  await page.keyboard.press('Enter')
  await page.keyboard.type('x')
  await page.keyboard.press('Enter')
  await page.keyboard.type('result')
  const item = content.locator('li').nth(1)
  await expect(item.locator(':scope > div.fo-math:first-child')).toHaveAttribute('data-latex', 'x')
  await expect(item.locator(':scope > p')).toHaveText('result')
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await expect(page.locator('.fo-source')).toHaveValue('- first\n- $$\n  x\n  $$\n  result\n- last')
})

test('table actions appear only in cell commands, with distinct icons and undo', async ({
  page,
}) => {
  const content = await writeDocument(page, 'Before\n\n| A | B |\n| - | - |\n| a | b |\n\nAfter')
  const table = content.locator('table')
  const toolbar = page.getByRole('toolbar')
  const command = async (name) => {
    await page.keyboard.type('\\' + name)
    await page.keyboard.press('Enter')
  }
  const tableButtons = toolbar.getByRole('button', {
    name: /table|row|column/i,
    includeHidden: true,
  })
  await expect(tableButtons).toHaveCount(0)
  await table.locator('th').first().click()
  await expect(tableButtons).toHaveCount(0)
  await page.keyboard.type('\\')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem').first()).toHaveText('Add row below')
  await expect(menu.getByRole('menuitem', { name: 'Delete row' })).toHaveCount(0)
  await page.keyboard.press('Enter')
  await page.keyboard.type('new')
  await expect(table.locator('tr')).toHaveText(['AB', 'new', 'ab'])
  await command('table')
  const icons = menu.locator('button svg')
  await expect(icons).toHaveCount(7)
  const shapes = await icons.evaluateAll((nodes) => nodes.map((node) => node.innerHTML))
  expect(new Set(shapes).size).toBe(7)
  await menu.getByRole('menuitem', { name: 'Delete row' }).click()
  await expect(table.locator('tr')).toHaveText(['AB', 'ab'])
  await command('addColumn')
  await page.keyboard.type('new')
  await expect(table.locator('td')).toHaveText(['a', 'new', 'b'])
  await command('deleteColumn')
  await expect(table.locator('td')).toHaveText(['a', 'b'])
  await command('deleteTable')
  await expect(table).toHaveCount(0)
  await expect(content.locator('p')).toHaveText(['Before', '', 'After'])
  await page.keyboard.press('Control+z')
  await expect(table.locator('tr')).toHaveText(['AB', 'ab'])
  await page.keyboard.press('Escape')
  await page.keyboard.type('\\')
  await expect(menu.getByRole('menuitem', { name: 'Delete table' })).toHaveCount(0)
})

test('contents and search follow the current document in both views', async ({ page }) => {
  const content = await writeDocument(page, '# Title\n\n## Notes\n\nA **bold** word.\n\n## End')
  const sections = page.locator('#sections button')
  await expect(sections).toHaveText(['(Top)', 'Notes', 'End'])
  const query = page.getByRole('searchbox')
  await query.fill('bold word')
  await query.press('Enter')
  expect(await page.evaluate(() => getSelection().toString())).toBe('bold word')
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  const source = page.locator('.fo-source')
  await source.fill('# Title\n\n## Details\n\n```\n## Code\n```')
  await expect(sections).toHaveText(['(Top)', 'Details'])
  await sections.last().click()
  expect(await source.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(
    '## Details',
  )
  await page.getByRole('button', { name: 'Write', exact: true }).click()
  await expect(content.locator('h2')).toHaveText('Details')
  await expect(sections).toHaveText(['(Top)', 'Details'])
})

test('appearance persists and both panels can be reopened on phones', async ({ page }) => {
  await page.goto(demo)
  const content = page.locator('.fo-content')
  const width = (await content.boundingBox()).width
  await page.getByLabel('Wide').check()
  expect((await content.boundingBox()).width).toBeGreaterThan(width)
  await page.getByLabel('Large').check()
  await page.getByLabel('Dark').check()
  await page.reload()
  await expect(content).toHaveCSS('font-size', '18px')
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await page.setViewportSize({ width: 390, height: 760 })
  await expect(page.locator('#appearance')).toBeHidden()
  await page.locator('#show-appearance').click()
  await expect(page.getByLabel('Large')).toBeChecked()
  await page.locator('#menu').click()
  await expect(page.locator('#appearance')).toBeHidden()
  await page.locator('#sections button').last().click()
  await expect(page.locator('#contents')).toBeHidden()
  await expect(content.locator('h2').last()).toBeInViewport()
})

// Substitute only the native dialogs. Chromium supplies real file handles and streams.
async function localFile(page, initial) {
  // Chromium requires an origin for its private file system.
  await page.route('https://folio.test/', (route) =>
    route.fulfill({ path: 'demo-dist/index.html' }),
  )
  await page.goto('https://folio.test/')
  await page.evaluate(async (text) => {
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle('Notes.md', { create: true })
    window.writeFile = async (value) => {
      const stream = await handle.createWritable()
      await stream.write(value)
      await stream.close()
    }
    await window.writeFile(text)
    window.showOpenFilePicker = async () => [handle]
    window.showSaveFilePicker = async () => handle
  }, initial)
  page.on('dialog', (dialog) => dialog.accept())
  return () =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle('Notes.md')
      return (await handle.getFile()).text()
    })
}

async function fileAction(page, name) {
  await page.locator('#file').click()
  await page.getByRole('menuitem', { name }).click()
}

test('sync opens a file, autosaves edits and picks up external changes', async ({ page }) => {
  const read = await localFile(page, '# First\n')
  await fileAction(page, 'Open and sync file')
  await expect(page.locator('#name')).toHaveText('Notes.md')
  await expect(page.locator('.fo-content h1')).toHaveText('First')
  await expect(page.locator('#saved')).toHaveText('Synced')
  await page.locator('.fo-content h1').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' draft')
  await expect.poll(read).toMatch(/^# First draft\s*$/)
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await page.evaluate(() => window.writeFile('# External\n\n## Section'))
  await expect(page.locator('.fo-source')).toHaveValue('# External\n\n## Section')
  await expect(page.locator('#sections')).toContainText('Section')
  await page.locator('.fo-source').fill('Last edit')
  await fileAction(page, 'Stop syncing')
  await expect(page.locator('#saved')).toHaveText('Saved locally')
  expect(await read()).toBe('Last edit')
  await page.locator('.fo-source').fill('Only in browser')
  await page.reload()
  await expect(page.locator('.fo-content')).toHaveText('Only in browser')
  expect(await read()).toBe('Last edit')
})

test('save and sync writes the draft and keeps both versions on conflict', async ({ page }) => {
  const read = await localFile(page, '')
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  const source = page.locator('.fo-source')
  await source.fill('Original')
  await fileAction(page, 'Save and sync as')
  await expect.poll(read).toBe('Original')
  await source.fill('Browser edit')
  await page.evaluate(() => window.writeFile('External edit'))
  await expect(page.locator('#saved')).toHaveText('File conflict')
  await expect(source).toHaveValue('Browser edit')
  expect(await read()).toBe('External edit')
})

test('a failed write keeps the draft when switching documents', async ({ page }) => {
  const read = await localFile(page, 'Original')
  await fileAction(page, 'Open and sync file')
  await expect(page.locator('#saved')).toHaveText('Synced')
  await page.evaluate(async () => {
    const [handle] = await window.showOpenFilePicker()
    handle.createWritable = async () => {
      throw new DOMException('Access revoked', 'NotAllowedError')
    }
  })
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await page.locator('.fo-source').fill('Unsaved')
  await fileAction(page, 'New document')
  await expect(page.locator('#saved')).toHaveText('Sync failed')
  await expect(page.locator('.fo-source')).toHaveValue('Unsaved')
  expect(await read()).toBe('Original')
})

test('without file pickers the demo can still import a copy', async ({ page }) => {
  await page.addInitScript(() => {
    window.showOpenFilePicker = window.showSaveFilePicker = undefined
  })
  await page.goto(demo)
  await page.locator('#file').click()
  await expect(page.getByRole('menuitem', { name: /sync/i })).toHaveCount(0)
  page.on('dialog', (dialog) => dialog.accept())
  await page.locator('#upload').setInputFiles({
    name: 'Import.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Imported'),
  })
  await expect(page.locator('.fo-content h1')).toHaveText('Imported')
})
