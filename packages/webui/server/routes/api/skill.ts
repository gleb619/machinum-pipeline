import { defineEventHandler } from 'h3'
import { buildSkillSurface } from '../../utils/skill-catalogue.js'

/**
 * `GET /api/skill` — the rendered agent skill, install targets and drift status (T380).
 *
 * The canonical document is `docs/SKILL.md`; the response also carries the copy bundled into the
 * CLI and whether the two still match. No project file is read: the screen describes the tool,
 * not the served project.
 */
export default defineEventHandler(() => buildSkillSurface())
