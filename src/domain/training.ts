import type { TrieNode } from './tree';
import { enumerateTrieLines, pickRandomLine, trieNodeAtPath } from './tree';

/**
 * Training rules.
 *
 * A session picks one target line uniformly at random from the complete
 * root-to-leaf lines of the session trie (single repertoire or merged union).
 *
 * At each player turn, ANY move present in the trie at the current position
 * is acceptable — not only the target line's next move. This matters when
 * several saved variations share a position: following a different saved
 * branch is repertoire-correct, and the target line simply switches to a
 * uniformly random leaf through the branch the player chose.
 *
 * A legal chess move that is absent from the trie is incorrect.
 */

export interface TrainingSession {
  trie: TrieNode;
  playerColor: 'w' | 'b';
  targetPath: string[]; // full target line (UCI)
  playedPath: string[]; // UCI moves played so far (both sides)
}

export function acceptableUcis(trie: TrieNode, playedPath: string[]): string[] {
  const node = trieNodeAtPath(trie, playedPath);
  return node ? node.children.map((c) => c.uci) : [];
}

export function acceptableNodes(trie: TrieNode, playedPath: string[]): TrieNode[] {
  const node = trieNodeAtPath(trie, playedPath);
  return node ? node.children : [];
}

/** Is it the player's turn at this ply? ply index = playedPath.length (0-based). */
export function isPlayerTurn(playerColor: 'w' | 'b', playedPath: string[]): boolean {
  const sideToMove: 'w' | 'b' = playedPath.length % 2 === 0 ? 'w' : 'b';
  return sideToMove === playerColor;
}

/** Uniformly random complete line of the trie. */
export function randomTargetLine(trie: TrieNode, rng: () => number = Math.random): string[] | null {
  return pickRandomLine(enumerateTrieLines(trie), rng);
}

/**
 * After the player deviates onto a different saved branch, pick a new target:
 * keep the played prefix, then extend uniformly among leaves of that subtree.
 */
export function retargetAfterDeviation(
  trie: TrieNode,
  playedPath: string[],
  rng: () => number = Math.random,
): string[] | null {
  const node = trieNodeAtPath(trie, playedPath);
  if (!node) return null;
  if (node.children.length === 0) return [...playedPath];
  // Enumerate leaf extensions of this subtree.
  const extensions: string[][] = [];
  const walk = (n: TrieNode, prefix: string[]) => {
    if (n.children.length === 0) {
      extensions.push(prefix);
      return;
    }
    for (const c of n.children) walk(c, [...prefix, c.uci]);
  };
  walk(node, []);
  const chosen = pickRandomLine(extensions, rng);
  return chosen ? [...playedPath, ...chosen] : [...playedPath];
}

/** Next opponent move along the target line after `playedPath`, or null if line finished. */
export function nextOpponentMove(session: TrainingSession): string | null {
  const next = session.targetPath[session.playedPath.length];
  return next ?? null;
}

export function isLineComplete(session: TrainingSession): boolean {
  return session.playedPath.length >= session.targetPath.length;
}

/** Expected player move on the target line at the current position (for Reveal). */
export function expectedPlayerMove(session: TrainingSession): string | null {
  return session.targetPath[session.playedPath.length] ?? null;
}
