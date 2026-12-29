import type { TreeNode } from '../domain/types';
import { buildChildrenMap } from '../domain/tree';

/**
 * Indented move-tree display for the builder. Clicking a node jumps the
 * board to that position; the × button deletes that branch (subtree only).
 */
export function TreeView({
  nodes,
  currentPath,
  onJump,
  onDeleteNode,
}: {
  nodes: TreeNode[];
  currentPath: string[]; // ucis
  onJump: (ucis: string[]) => void;
  onDeleteNode: (nodeId: string, san: string) => void;
}) {
  const children = buildChildrenMap(nodes);
  if (nodes.length === 0) {
    return <div className="treeview empty">This repertoire is empty. Play moves on the board to build it.</div>;
  }

  const rows: { node: TreeNode; depth: number; path: string[]; isCurrent: boolean }[] = [];
  const walk = (parentId: string | null, depth: number, prefix: string[]) => {
    for (const n of children.get(parentId) ?? []) {
      const path = [...prefix, n.uci];
      const isCurrent =
        path.length === currentPath.length && path.every((u, i) => u === currentPath[i]);
      rows.push({ node: n, depth, path, isCurrent });
      walk(n.id, depth + 1, path);
    }
  };
  walk(null, 0, []);

  return (
    <div className="treeview">
      {rows.map(({ node, depth, path, isCurrent }) => {
        const num = Math.floor((node.ply - 1) / 2) + 1;
        const label = node.ply % 2 === 1 ? `${num}. ${node.san}` : `${num}… ${node.san}`;
        return (
          <div
            key={node.id}
            className={`tree-row${isCurrent ? ' current' : ''}`}
            style={{ paddingLeft: 8 + depth * 18 }}
            onClick={() => onJump(path)}
            title="Jump to this position"
          >
            <span className="tree-san">{label}</span>
            <button
              className="tree-del"
              title={`Delete branch starting at ${node.san} (and everything after it)`}
              onClick={(e) => {
                e.stopPropagation();
                onDeleteNode(node.id, label);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
