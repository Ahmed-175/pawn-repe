/**
 * Board geometry: square <-> display coordinates, for both orientations.
 * These two mappings must be exact inverses for every square; the tests
 * assert that for all 64 squares in both orientations.
 */
export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
export const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1']; // display row 0 = rank 8 (White orientation)

export function squareCoords(square: string, orientation: 'w' | 'b'): { x: number; y: number } {
  const file = FILES.indexOf(square[0]);
  const rank = RANKS.indexOf(square[1]);
  if (orientation === 'w') return { x: file, y: rank };
  return { x: 7 - file, y: 7 - rank };
}

export function coordsToSquare(x: number, y: number, orientation: 'w' | 'b'): string {
  if (x < 0 || x > 7 || y < 0 || y > 7) return '';
  const file = orientation === 'w' ? x : 7 - x;
  const rank = orientation === 'w' ? y : 7 - y;
  return FILES[file] + RANKS[rank];
}

/**
 * Square under a pixel point inside the board, or '' when the point is
 * outside the board (e.g. a drag released beyond an edge cancels the move).
 */
export function squareFromPixel(
  px: number,
  py: number,
  width: number,
  height: number,
  orientation: 'w' | 'b',
): string {
  if (width <= 0 || height <= 0) return '';
  if (px < 0 || py < 0 || px >= width || py >= height) return '';
  return coordsToSquare(Math.floor((px / width) * 8), Math.floor((py / height) * 8), orientation);
}

export function squareIsLight(square: string): boolean {
  const file = FILES.indexOf(square[0]); // a=0
  const rankIdx = 8 - parseInt(square[1], 10); // rank8=0
  return (file + rankIdx) % 2 === 0;
}

/**
 * CSS transform positioning a piece (12.5% x 12.5% of the board) on a square.
 * Idle pieces use percentages of their own size (100% = one square).
 */
export function pieceTransform(square: string, orientation: 'w' | 'b'): string {
  const { x, y } = squareCoords(square, orientation);
  return `translate(${x * 100}%, ${y * 100}%)`;
}

/**
 * CSS transform for the piece being dragged, in plain pixels: its home
 * square's top-left corner plus the pointer's movement since grab. Always a
 * concrete translate() — never `none`, never calc() — so on release the
 * browser tweens directly from the cursor position to the destination
 * square with no intermediate corner/origin state.
 */
export function dragTransform(
  square: string,
  orientation: 'w' | 'b',
  boardSize: number,
  dx: number,
  dy: number,
): string {
  const { x, y } = squareCoords(square, orientation);
  const sq = boardSize / 8;
  return `translate(${Math.round(x * sq + dx)}px, ${Math.round(y * sq + dy)}px)`;
}
