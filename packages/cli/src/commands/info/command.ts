import { annotate, useCase } from '@mt/core'
import { parseInfoArgs, printHelp, printUsage } from './args.js'
import { collectInfo } from './collect.js'
import { renderInfo } from './render.js'
import { errorMessage } from './util.js'

export async function infoCommand(args: string[]): Promise<void> {
  let parsed: ReturnType<typeof parseInfoArgs>
  try {
    parsed = parseInfoArgs(args)
  } catch (error) {
    console.error(`Error: ${errorMessage(error)}`)
    printUsage()
    process.exit(1)
    return
  }

  if (parsed.help) {
    printHelp()
    return
  }

  try {
    const collected = await collectInfo(process.cwd(), parsed.options.runs)
    for (const warning of collected.warnings) console.error(`Warning: ${warning}`)
    if (parsed.options.json) {
      console.log(JSON.stringify(collected.info, null, 2))
    } else {
      console.log(renderInfo(collected))
    }
  } catch (error) {
    console.error(`Error: ${errorMessage(error)}`)
    process.exit(1)
  }
}

annotate(
  infoCommand,
  useCase('UC081', {
    name: 'Show project info',
    description: 'Show effective mt.json (secrets masked) and .mt state/runs.',
  }),
)
