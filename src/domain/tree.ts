import type { TreeNode } from './types';

/** In-memory trie node used for training, tree display and PGN export. */
export interface TrieNode {
  uci: string;
  san: string;
  from: string;
  to: string;
  promotion: string | null;
  fen: string;
  color: 'w' | 'b';
  ply: number;
  /** DB node ids contributing to this trie node (one per repertoire). */
  sourceNodeIds: string[];
  sourceRepertoireIds: string[];
  children: TrieNode[];
}

export function emptyTrieRoot(): TrieNode {
  return {
    uci: '', san: '', from: '', to: '', promotion: null,
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    color: 'b', ply: 0, sourceNodeIds: [], sourceRepertoireIds: [], children: [],
  };
}

/**
 * Children grouped by parent, preserving the order nodes are given in.
 * Callers supply nodes in insertion order (storage orders by ply, rowid),
 * so the first child of a position is the first move played there — the
 * main line. (buildTrie re-sorts alphabetically for training/PGN output.)
 */
export function buildChildrenMap(nodes: TreeNode[]): Map<string | null, TreeNode[]> {
  const map = new Map<string | null, TreeNode[]>();
  for (const n of nodes) {
    const arr = map.get(n.parentId) ?? [];
    arr.push(n);
    map.set(n.parentId, arr);
  }
  return map;
}

export function childrenOf(nodes: TreeNode[], parentId: string | null): TreeNode[] {
  return nodes.filter((n) => n.parentId === parentId);
}

/** Ancestor chain root->node inclusive. */
export function ancestorsOf(nodes: TreeNode[], nodeId: string): TreeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const chain: TreeNode[] = [];
  let cur: TreeNode | undefined = byId.get(nodeId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return chain;
}

/** Resolve a UCI path to the node at its end (or null). */
export function nodeAtUciPath(nodes: TreeNode[], ucis: string[]): TreeNode | null {
  let parentId: string | null = null;
  let found: TreeNode | null = null;
  for (const uci of ucis) {
    found = nodes.find((n) => n.parentId === parentId && n.uci === uci) ?? null;
    if (!found) return null;
    parentId = found.id;
  }
  return found;
}

/** All root-to-leaf lines of one repertoire's nodes, as UCI paths. */
export function enumerateLineUcis(nodes: TreeNode[]): string[][] {
  const children = buildChildrenMap(nodes);
  const lines: string[][] = [];
  const walk = (parentId: string | null, prefix: string[]) => {
    const kids = children.get(parentId) ?? [];
    if (kids.length === 0) {
      if (prefix.length > 0) lines.push(prefix);
      return;
    }
    for (const k of kids) walk(k.id, [...prefix, k.uci]);
  };
  walk(null, []);
  return lines;
}

/** Count nodes that are leaves (end of at least one complete saved line). */
export function leafNodeIds(nodes: TreeNode[]): Set<string> {
  const parents = new Set(nodes.map((n) => n.parentId).filter((x): x is string => x !== null));
  return new Set(nodes.filter((n) => !parents.has(n.id)).map((n) => n.id));
}

/**
 * Build a merged trie from one or more repertoires' node arrays.
 * Identical UCI paths from different repertoires collapse into shared nodes,
 * which is what makes union training across repertoires well-defined.
 */
export function buildTrie(nodeArrays: TreeNode[][]): TrieNode {
  const root = emptyTrieRoot();
  for (const nodes of nodeArrays) {
    const children = buildChildrenMap(nodes);
    const walk = (parentId: string | null, trieParent: TrieNode) => {
      for (const n of children.get(parentId) ?? []) {
        let child = trieParent.children.find((c) => c.uci === n.uci);
        if (!child) {
          child = {
            uci: n.uci, san: n.san, from: n.from, to: n.to, promotion: n.promotion,
            fen: n.fen, color: n.ply % 2 === 1 ? 'w' : 'b', ply: n.ply,
            sourceNodeIds: [], sourceRepertoireIds: [], children: [],
          };
          trieParent.children.push(child);
        }
        child.sourceNodeIds.push(n.id);
        if (!child.sourceRepertoireIds.includes(n.repertoireId)) {
          child.sourceRepertoireIds.push(n.repertoireId);
        }
        walk(n.id, child);
      }
    };
    walk(null, root);
  }
  const sortDeep = (t: TrieNode) => {
    t.children.sort((a, b) => a.san.localeCompare(b.san));
    t.children.forEach(sortDeep);
  };
  sortDeep(root);
  return root;
}

/** Trie node at end of UCI path, or null. Empty path returns root. */
export function trieNodeAtPath(root: TrieNode, ucis: string[]): TrieNode | null {
  let cur = root;
  for (const uci of ucis) {
    const next = cur.children.find((c) => c.uci === uci);
    if (!next) return null;
    cur = next;
  }
  return cur;
}

/** All root-to-leaf UCI paths in a trie. */
export function enumerateTrieLines(root: TrieNode): string[][] {
  const lines: string[][] = [];
  const walk = (node: TrieNode, prefix: string[]) => {
    if (node.children.length === 0) {
      if (prefix.length > 0) lines.push(prefix);
      return;
    }
    for (const c of node.children) walk(c, [...prefix, c.uci]);
  };
  walk(root, []);
  return lines;
}

/** Uniformly random leaf path (root->leaf) from a list of lines. */
export function pickRandomLine(lines: string[][], rng: () => number = Math.random): string[] | null {
  if (lines.length === 0) return null;
  const idx = Math.min(lines.length - 1, Math.floor(rng() * lines.length));
  return lines[idx];
}

/** Longest prefix of `ucis` that exists in the trie. */
export function longestTriePrefix(root: TrieNode, ucis: string[]): string[] {
  const out: string[] = [];
  let cur = root;
  for (const uci of ucis) {
    const next = cur.children.find((c) => c.uci === uci);
    if (!next) break;
    out.push(uci);
    cur = next;
  }
  return out;
}
