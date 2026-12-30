import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServer, isFileServingAllowed } from 'vite'

test('the dev server can serve all fonts referenced by Forma’s CSS', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const css = await server.transformRequest('/src/style.css?direct')
  const fonts = Array.from(css.code.matchAll(/url\(['"]?([^'")]+\.otf)['"]?\)/g), (m) => m[1])
  // Forma's Book faces use two fallback fonts in addition to the script faces.
  const faces = existsSync('node_modules/forma-input/src/fonts/NewCMMath-Book.otf')
    ? ['NewCMMath-Book.otf', 'NewCM10-Book.otf', 'FormaMathFallback.otf', 'FormaTextFallback.otf']
    : ['FormaText.otf', 'NewCMMath-Regular.otf']
  assert.deepEqual(
    fonts.map((url) => url.split('/').pop()).sort(),
    [...faces, 'FormaScript.otf', 'FormaScriptScript.otf'].sort(),
  )
  for (const url of fonts) {
    const file = join(server.config.root, url)
    assert.ok(existsSync(file), `Missing font at ${url}`)
    assert.ok(isFileServingAllowed(server.config, file), `Vite blocked ${url}`)
  }
})
