import type { XYPosition } from '@xyflow/react';

import {
  AUTO_REQUEST_ASPECT_RATIO,
  CANVAS_NODE_TYPES,
  DEFAULT_ASPECT_RATIO,
  type CanvasNode,
  type CanvasNodeData,
  type CanvasNodeType,
} from '../domain/canvasNodes';
import { resolveMediaCardDisplaySize } from './imageNodeSizing';
import type { IdGenerator, NodeCatalog, NodeFactory } from './ports';

function resolveDefaultMediaNodeAspectRatio(type: CanvasNodeType, data: CanvasNodeData): string | null {
  if (
    type !== CANVAS_NODE_TYPES.imageEdit
    && type !== CANVAS_NODE_TYPES.videoGen
    && type !== CANVAS_NODE_TYPES.upload
    && type !== CANVAS_NODE_TYPES.exportImage
  ) {
    return null;
  }
  const mediaData = data as { requestAspectRatio?: unknown; aspectRatio?: unknown };
  const requestAspectRatio = typeof mediaData.requestAspectRatio === 'string'
    ? mediaData.requestAspectRatio.trim()
    : '';
  if (requestAspectRatio && requestAspectRatio !== AUTO_REQUEST_ASPECT_RATIO) {
    return requestAspectRatio;
  }
  const aspectRatio = typeof mediaData.aspectRatio === 'string' ? mediaData.aspectRatio.trim() : '';
  return aspectRatio || DEFAULT_ASPECT_RATIO;
}

export class CanvasNodeFactory implements NodeFactory {
  constructor(
    private readonly idGenerator: IdGenerator,
    private readonly nodeCatalog: NodeCatalog
  ) {}

  createNode(
    type: CanvasNodeType,
    position: XYPosition,
    data: Partial<CanvasNodeData> = {}
  ): CanvasNode {
    const definition = this.nodeCatalog.getDefinition(type);
    const nodeData = {
      ...definition.createDefaultData(),
      ...data,
    } as CanvasNodeData;

    const node: CanvasNode = {
      id: this.idGenerator.next(),
      type,
      position,
      data: nodeData,
    };
    if (type === CANVAS_NODE_TYPES.directorDesk) {
      node.width = 500;
      node.height = 500;
      node.style = {
        ...(node.style ?? {}),
        width: 500,
        height: 500,
      };
      return node;
    }

    const mediaAspectRatio = resolveDefaultMediaNodeAspectRatio(type, nodeData);
    if (mediaAspectRatio) {
      const size = resolveMediaCardDisplaySize(mediaAspectRatio);
      node.width = size.width;
      node.height = size.height;
      node.style = {
        ...(node.style ?? {}),
        width: size.width,
        height: size.height,
      };
    }
    return node;
  }
}
