import { cp, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const source = join(packageRoot, '..', 'components', 'dist-webview')
const target = join(packageRoot, 'media')

await mkdir(target, { recursive: true })
for (const file of ['webview.js', 'webview.css']) {
  await cp(join(source, file), join(target, file))
}
