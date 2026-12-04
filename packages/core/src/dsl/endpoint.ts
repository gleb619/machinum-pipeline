import type { Source, Target } from '../types.js'
import { registry } from '../uri.js'

/**
 * Resolve a Source/Target given as an instance or a URI string into a step config.
 * Shared by `.from()` and `.to()` — only the step type and the registry lookup differ.
 */
export function resolveEndpoint<T>(
  endpoint: Source<T> | Target<T> | string,
  resolve: (uri: string) => { uri: string },
): { uri: string; instance?: Source<T> | Target<T> } {
  if (typeof endpoint === 'string' && endpoint.startsWith('slot://')) {
    // Slot hole — filled at definition time by `applyTemplate`; no waypoint is registered.
    return { uri: endpoint }
  }
  if (typeof endpoint === 'string' && registry.isAliasCandidate(endpoint)) {
    // Named URI alias — needs mt.json settings, so the Runner resolves it at run time
    return { uri: endpoint }
  }
  if (typeof endpoint !== 'string') {
    // Keep the instance: the Runner uses it instead of re-resolving the URI from the registry
    // (this is what lets `defineWaypoint` wrappers and custom Sources/Targets reach the actual run).
    return { uri: endpoint.uri, instance: endpoint }
  }
  return { uri: resolve(endpoint).uri }
}
