import { isScriptInputNode, type CanvasNode, type CanvasEdge, type CanvasNodeData, type ScriptInputNodeData } from '../domain/canvasNodes';

export interface CanvasFragment {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export function collectCanvasFragment(graph: CanvasFragment, ids: string[], external = false): CanvasFragment {
  const included = new Set(ids);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  for (const node of graph.nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node.id);
    children.set(node.parentId, list);
  }
  for (const id of included) {
    for (const child of children.get(id) ?? []) included.add(child);
  }
  return {
    nodes: graph.nodes.filter((node) => included.has(node.id)).map((node) => {
      if (!node.parentId || included.has(node.parentId)) return node;
      // A child copied without its group needs canvas coordinates.
      const position = { ...node.position };
      const visited = new Set<string>();
      let parent = byId.get(node.parentId);
      while (parent && !visited.has(parent.id)) {
        visited.add(parent.id);
        position.x += parent.position.x;
        position.y += parent.position.y;
        parent = parent.parentId ? byId.get(parent.parentId) : undefined;
      }
      return { ...node, position, parentId: undefined, extent: undefined };
    }),
    edges: graph.edges.filter(({ source, target }) => external
      ? included.has(source) || included.has(target)
      : included.has(source) && included.has(target)),
  };
}

export function duplicateCanvasFragment(
  fragment: CanvasFragment,
  offset: { x: number; y: number },
  prepareData: (node: CanvasNode) => CanvasNodeData,
) {
  const idMap = new Map<string, string>(fragment.nodes.map((node) => [node.id, crypto.randomUUID()]));
  const remap = (id: string) => idMap.get(id) ?? id;
  const nodes = fragment.nodes.map((node): CanvasNode => {
    const data = prepareData(node);
    if (typeof data.sourceSegmentNodeId === 'string') data.sourceSegmentNodeId = remap(data.sourceSegmentNodeId);
    if (typeof data.sourceStoryboardNodeId === 'string') data.sourceStoryboardNodeId = remap(data.sourceStoryboardNodeId);
    const workflow = isScriptInputNode(node) ? (data as ScriptInputNodeData).dramaWorkflow : undefined;
    if (workflow?.nodeIds) {
      const { episodes, assets, storyboard } = workflow.nodeIds;
      workflow.nodeIds = { episodes: remap(episodes), assets: remap(assets), storyboard: remap(storyboard) };
    }
    const parentId = node.parentId && idMap.get(node.parentId);
    return {
      ...node, id: remap(node.id), data, parentId, selected: false, dragging: false,
      position: parentId ? { ...node.position } : { x: node.position.x + offset.x, y: node.position.y + offset.y },
    };
  });
  const edges = fragment.edges.map((edge) => ({
    ...edge, id: crypto.randomUUID(), source: remap(edge.source), target: remap(edge.target), selected: false,
  }));
  return { nodes, edges, idMap, firstNodeId: nodes[0]?.id ?? null };
}
