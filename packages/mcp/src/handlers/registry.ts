import { agentPrompt, initAgent } from './agent.js'
import { invokeTool } from './invoke.js'
import { listPipelines, runPipeline } from './pipelines.js'
import { readBook, readChapter } from './resources.js'
import { inspectRun, listRuns } from './runs.js'
import type { ToolEntry } from './types.js'

/**
 * The MCP tool surface. Only the tools listed here are exposed —
 * `tools/list` and `tools/call` share this single registry.
 */
export const TOOLS: Record<string, ToolEntry> = {
  'pipelines.list': {
    definition: {
      name: 'pipelines.list',
      description: 'List the pipelines declared in the project mt.json.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
    handler: listPipelines,
  },
  'pipelines.run': {
    definition: {
      name: 'pipelines.run',
      description: 'Start a pipeline run in the background and return its run id.',
      inputSchema: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: 'Pipeline file path, relative to the project root',
          },
          args: {
            type: 'object',
            description: 'Optional arguments handed to a pipeline factory export',
            additionalProperties: true,
          },
        },
        required: ['file'],
        additionalProperties: false,
      },
    },
    handler: runPipeline,
  },
  'runs.list': {
    definition: {
      name: 'runs.list',
      description: 'List the runs recorded under .mt/runs with their status.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
    handler: listRuns,
  },
  'runs.inspect': {
    definition: {
      name: 'runs.inspect',
      description: 'Return the full checkpoint tree and metadata of a run.',
      inputSchema: {
        type: 'object',
        properties: {
          runId: {
            type: 'string',
            description: 'Id of the run to inspect',
          },
        },
        required: ['runId'],
        additionalProperties: false,
      },
    },
    handler: inspectRun,
  },
  'tools.invoke': {
    definition: {
      name: 'tools.invoke',
      description: 'Invoke a processing tool directly with a partial Exchange envelope.',
      inputSchema: {
        type: 'object',
        properties: {
          toolName: {
            type: 'string',
            description: 'Name of the tool to invoke',
          },
          envelope: {
            type: 'object',
            description: 'Partial Exchange — item is required; id, meta and variables are optional',
            additionalProperties: true,
          },
        },
        required: ['toolName', 'envelope'],
        additionalProperties: false,
      },
    },
    handler: invokeTool,
  },
  'book.read': {
    definition: {
      name: 'book.read',
      description:
        'Read an assembled book (frontmatter + chapter index) from the project, optionally with its markdown.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Book directory (or book.md) relative to the project root',
          },
          content: {
            type: 'boolean',
            description: 'Include the assembled book markdown in the response',
          },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
    handler: readBook,
  },
  'chapter.read': {
    definition: {
      name: 'chapter.read',
      description: 'Read one chapter ({ num, title, body }) of a project book.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Book directory (or book.md) relative to the project root',
          },
          num: {
            type: 'number',
            description: 'Chapter number to read',
          },
          lang: {
            type: 'string',
            description: 'Language folder to disambiguate a repeated chapter number',
          },
        },
        required: ['path', 'num'],
        additionalProperties: false,
      },
    },
    handler: readChapter,
  },
  agent_init: {
    definition: {
      name: 'agent_init',
      description:
        'Initialize the mt agent session for this project (book mode by default) and return its status.',
      inputSchema: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            description: "Agent mode: 'book' (default, mt tools only) or 'assist'",
          },
          model: {
            type: 'string',
            description: 'Model override (default: the vault entry model)',
          },
        },
        additionalProperties: false,
      },
    },
    handler: initAgent,
  },
  agent_prompt: {
    definition: {
      name: 'agent_prompt',
      description:
        'Run one agent turn over the project and return the assistant text plus the tool-call trace.',
      inputSchema: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Prompt text for the turn',
          },
        },
        required: ['prompt'],
        additionalProperties: false,
      },
    },
    handler: agentPrompt,
  },
}
