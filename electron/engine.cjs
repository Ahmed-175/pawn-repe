/**
 * Stockfish UCI client (main process).
 * One long-lived process; analyze() sends `position fen ...` + MultiPV=5 +
 * `go depth N`, collects `info ... multipv k` lines, resolves on `bestmove`.
 * A new request while searching sends `stop` first and resolves the previous
 * request with whatever it had (partial results).
 */
const { spawn } = require('child_process');
const readline = require('readline');

function parseInfoLine(line) {
  // info depth 20 multipv 1 score cp 32 nodes ... pv e2e4 e7e5 ...
  const multipvMatch = line.match(/multipv\s+(\d+)/);
  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  if (!multipvMatch || !depthMatch) return null;
  const pvIdx = line.indexOf(' pv ');
  if (pvIdx === -1) return null;
  const pvUci = line.slice(pvIdx + 4).trim().split(/\s+/).filter(Boolean);
  let scoreCp = null;
  let mate = null;
  const cpMatch = line.match(/score\s+cp\s+(-?\d+)/);
  const mateMatch = line.match(/score\s+mate\s+(-?\d+)/);
  if (mateMatch) mate = parseInt(mateMatch[1], 10);
  else if (cpMatch) scoreCp = parseInt(cpMatch[1], 10);
  else return null;
  return {
    multipv: parseInt(multipvMatch[1], 10),
    depth: parseInt(depthMatch[1], 10),
    scoreCp, mate, pvUci,
  };
}

class StockfishEngine {
  constructor(exePath) {
    this.exePath = exePath;
    this.proc = null;
    this.pending = null; // { resolve, lines: Map<multipv,parsed>, timer }
    this.ready = false;
  }

  status() {
    return { available: !!this.proc && !this.proc.killed, path: this.exePath, ready: this.ready };
  }

  start() {
    if (this.proc) return;
    try {
      this.proc = spawn(this.exePath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      this.proc = null;
      return;
    }
    this.proc.on('error', () => { this.proc = null; this.ready = false; });
    this.proc.on('exit', () => { this.proc = null; this.ready = false; });
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => this.onLine(line));
    this.send('uci');
    this.send('isready');
  }

  send(cmd) {
    if (this.proc && this.proc.stdin.writable) {
      this.proc.stdin.write(cmd + '\n');
    }
  }

  onLine(line) {
    if (line.startsWith('readyok')) { this.ready = true; return; }
    if (!this.pending) return;
    if (line.startsWith('info depth')) {
      const parsed = parseInfoLine(line);
      if (parsed) this.pending.lines.set(parsed.multipv, parsed);
      return;
    }
    if (line.startsWith('bestmove')) {
      this.finishPending();
    }
  }

  finishPending() {
    if (!this.pending) return;
    const p = this.pending;
    this.pending = null;
    clearTimeout(p.timer);
    const lines = [...p.lines.values()].sort((a, b) => a.multipv - b.multipv);
    p.resolve(lines);
  }

  analyze(fen, depth = 18) {
    if (!this.proc) {
      return Promise.reject(new Error('Stockfish is not running.'));
    }
    if (this.pending) {
      // Supersede previous search: stop it; its promise resolves with partials.
      this.send('stop');
      this.finishPending();
    }
    return new Promise((resolve) => {
      this.pending = { resolve, lines: new Map(), timer: null };
      this.pending.timer = setTimeout(() => this.finishPending(), 20000);
      this.send(`position fen ${fen}`);
      this.send('setoption name MultiPV value 5');
      this.send(`go depth ${depth}`);
    });
  }

  shutdown() {
    if (this.pending) { clearTimeout(this.pending.timer); this.pending = null; }
    if (this.proc) {
      try { this.send('quit'); } catch { /* ignore */ }
      try { this.proc.kill(); } catch { /* ignore */ }
      this.proc = null;
    }
  }
}

module.exports = { StockfishEngine, parseInfoLine };
