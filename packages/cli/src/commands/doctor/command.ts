import { annotate, useCase } from '@mt/core'
import { parseDoctorArgs, printHelp, printUsage } from './args.js'
import { collectDoctor } from './collect.js'
import { renderDoctor } from './render.js'

export async function doctorCommand(args: string[]): Promise<void> {
  let parsed: ReturnType<typeof parseDoctorArgs>
  try {
    parsed = parseDoctorArgs(args)
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
    printUsage()
    process.exit(1)
    return
  }

  if (parsed.help) {
    printHelp()
    return
  }

  const document = await collectDoctor(process.cwd(), parsed.options)
  if (parsed.options.json) {
    console.log(JSON.stringify(document, null, 2))
  } else {
    console.log(renderDoctor(document))
  }
  if (document.counts.fail > 0) process.exit(1)
}

annotate(
  doctorCommand,
  useCase('UC088', {
    name: 'Preflight a project',
    description: 'Check config, backend, vault refs and pipeline stages before a run.',
  }),
)
