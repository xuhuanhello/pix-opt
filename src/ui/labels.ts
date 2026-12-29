import type { Node, View } from '../graph'

export type NodeLabel = { title: string; caption: string }

// Use graph order, never screen position or the left/right order of a comparison.
export function nodeLabels(nodes: Node[], views: Record<string, View>) {
  const groups = new Map<string, Node[]>()
  for (const node of nodes) {
    if (node.kind === 'compare' || (node.kind === 'model' && !views[node.id]?.image)) continue
    const name =
      node.kind === 'tidy'
        ? node.settings.name
        : node.kind === 'pixelize'
          ? node.params?.model?.replace(/^gemini-nano-banana-/, 'Nano Banana ') || node.provider || '本地'
          : views[node.id]?.name
    if (!name) continue
    const group = groups.get(name)
    if (group) group.push(node)
    else groups.set(name, [node])
  }
  const labels = new Map<string, NodeLabel>()
  for (const [name, group] of groups) {
    group.forEach((node, i) => {
      // Put the distinguishing number first so it survives clipping on small cards.
      const title = group.length > 1 ? `#${i + 1} ${name}` : name
      const source = node.kind === 'tidy' && views[node.id]?.name
      labels.set(node.id, { title, caption: source ? `${title} · ${source}` : title })
    })
  }
  return labels
}
