import { pathToFileURL } from 'node:url'
import { setPipelineModuleLoader } from '@mt/core'
import { tsImport } from 'tsx/esm/api'

/**
 * Nitro dev runs the admin API in its own module graph, so Node's `--import tsx` hooks do not
 * cover the dynamic `import()` calls the graph/explain routes make at request time. Install a
 * pipeline-module loader backed by `tsImport`: sample pipelines use `.js` specifiers for
 * sibling `.ts` files, which plain Node rejects.
 *
 * Dev-only: production `mt serve` loads pipelines through the binary/npm loader.
 */
export default function tsxLoader(): void {
  if (process.env.NODE_ENV === 'production') return

  setPipelineModuleLoader(async (filePath, options) => {
    const url = pathToFileURL(filePath)
    if (options?.cacheBust !== undefined) url.searchParams.set('mt', options.cacheBust)
    return (await tsImport(url.href, import.meta.url)) as Record<string, unknown>
  })
}
