/**
 * `mt doctor [--json] [--probe]` — preflight config, backend, vault refs and stages.
 *
 * Implementation lives in `./doctor/`; this module keeps the command import path.
 */
export { parseDoctorArgs } from './doctor/args.js'
export { collectDoctor } from './doctor/collect.js'
export { doctorCommand } from './doctor/command.js'
export { renderDoctor } from './doctor/render.js'
export type {
  DoctorBackend,
  DoctorCandidate,
  DoctorCheck,
  DoctorCounts,
  DoctorDocument,
  DoctorOptions,
  DoctorProbe,
  DoctorStage,
  DoctorStatus,
} from './doctor/types.js'
