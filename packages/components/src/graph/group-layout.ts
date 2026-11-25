import type { XYPosition } from '@vue-flow/core'
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from './layout'

/** Box input: a laid-out child node with optional measured size. */
export interface GroupBoxNode {
  readonly position: XYPosition
  readonly width?: number
  readonly height?: number
}

export interface GroupBounds {
  /** Top-left of the padded box, including the label header. */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface GroupBoundsOptions {
  /** Padding around the children on every side. */
  readonly padding?: number
  /** Extra space reserved above the children for the group label. */
  readonly header?: number
}

/**
 * Bounding box of a container's laid-out children plus padding and a label header. Returns
 * `null` for an empty container so the pane can fall back to the plain step node.
 */
export function groupBounds(
  nodes: readonly GroupBoxNode[],
  options: GroupBoundsOptions = {},
): GroupBounds | null {
  if (nodes.length === 0) return null
  const padding = options.padding ?? 16
  const header = options.header ?? 32
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    const width = node.width ?? DEFAULT_NODE_WIDTH
    const height = node.height ?? DEFAULT_NODE_HEIGHT
    minX = Math.min(minX, node.position.x)
    minY = Math.min(minY, node.position.y)
    maxX = Math.max(maxX, node.position.x + width)
    maxY = Math.max(maxY, node.position.y + height)
  }
  return {
    x: minX - padding,
    y: minY - padding - header,
    width: maxX - minX + padding * 2,
    height: maxY - minY + padding * 2 + header,
  }
}

/** Child position relative to the group origin (Vue Flow `parentId` coordinates). */
export function relativePosition(position: XYPosition, origin: XYPosition): XYPosition {
  return { x: position.x - origin.x, y: position.y - origin.y }
}

/** Group label: `<pipelineId> · <mode>[ size N]`. */
export function containerLabel(
  pipelineId: string,
  mode: 'subflow' | 'batch',
  size?: number,
): string {
  return `${pipelineId} · ${mode}${size === undefined ? '' : ` size ${size}`}`
}
