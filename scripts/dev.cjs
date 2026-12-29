// Dev launcher: start Vite, wait for it, then launch Electron.
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const electronCmd = path.join(root, 'node_modules', '.bin', isWin ? 'electron.cmd' : 'electron');

let viteProc = null;
let electronProc = null;

function killAll(code) {
  for (const p of [electronProc, viteProc]) {
    if (p && !p.killed) {
      try { p.kill('SIGTERM'); } catch { /* ignore */ }
    }
  }
  process.exit(code ?? 0);
}

process.on('SIGINT', () => killAll(0));
process.on('SIGTERM', () => killAll(0));

// Pick a free port: a stale Vite server from an earlier session must never
// silently serve old modules to this Electron window.
const net = require('net');
function findFreePort(start) {
  return new Promise((resolve) => {
    const tryPort = (port) => {
      const srv = net.createServer();
      srv.once('error', () => tryPort(port + 1));
      srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(port)));
    };
    tryPort(start);
  });
}

async function waitForVite(port, retries = 60) {
  const http = require('http');
  for (let i = 0; i < retries; i++) {
    const ok = await new Promise((resolve) => {
      const req = http.get(`http://localhost:${port}/`, (res) => {
        res.resume();
        resolve(res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(1500, () => { req.destroy(); resolve(false); });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

(async () => {
  const port = await findFreePort(5173);
  viteProc = spawn(npmCmd, ['run', 'dev:web', '--', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: 'inherit', shell: isWin,
    env: { ...process.env },
  });
  const ready = await waitForVite(port);
  if (!ready) {
    console.error('Vite did not start in time.');
    killAll(1);
    return;
  }
  electronProc = spawn(electronCmd, ['.'], {
    cwd: root, stdio: 'inherit', shell: isWin,
    env: { ...process.env, PAWN_DEV_PORT: String(port) },
  });
  electronProc.on('exit', (code) => killAll(code ?? 0));
})();
