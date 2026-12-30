import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

const formaFonts = 'node_modules/forma-input/src/fonts'

// Keep the licenses with the offline HTML, including its embedded fonts.
function notices() {
  const packages = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
  const files = [
    join(formaFonts, 'README-New-Computer-Modern.txt'),
    join(formaFonts, 'GUST-FONT-LICENSE.txt'),
  ]
  for (const [path, pkg] of Object.entries(packages)) {
    if (
      !path.startsWith('node_modules/') ||
      pkg.link ||
      (pkg.dev && !path.includes('@fontsource-variable/'))
    )
      continue
    const file = readdirSync(path).find((f) => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
    if (file) files.push(join(path, file))
  }
  return files.map((path) => path + '\n' + readFileSync(path, 'utf8')).join('\n\n')
}
export default defineConfig({
  // The linked Forma stylesheet resolves its fonts outside Vite's project root.
  server: {
    fs: { allow: ['.', realpathSync(formaFonts)] },
  },
  plugins: [
    viteSingleFile(),
    {
      name: 'offline-notices',
      apply: 'build',
      transformIndexHtml() {
        return [
          {
            tag: 'script',
            attrs: { type: 'text/plain', id: 'notices' },
            children: notices().replaceAll('</script', '<\\/script'),
            injectTo: 'body',
          },
        ]
      },
    },
  ],
  build: { outDir: 'demo-dist', chunkSizeWarningLimit: 2000 },
})
