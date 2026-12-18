// Screenshot + optional JS evaluation against a running Electron/Chrome page.
// Usage: node scripts/cdp-shot.mjs --port 9333 --out screenshots/foo.png [--eval "expr"] [--wait 800]
import { writeFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const port = getArg('port', '9333');
const out = getArg('out', '');
const evalFile = getArg('eval-file', '');
const evalExpr = evalFile ? readFileSync(evalFile, 'utf8') : getArg('eval', '');
const waitMs = Number(getArg('wait', '700'));
const fullPage = args.includes('--full');

async function main() {
  let targets = [];
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      targets = await res.json();
      if (targets.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) break;
    } catch (_) {}
    await sleep(200);
  }
  const target = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!target) throw new Error('No CDP page target on port ' + port);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send('Runtime.enable').catch(() => {});
  await sleep(waitMs);
  if (evalExpr) {
    const res = await send('Runtime.evaluate', { expression: evalExpr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (res.exceptionDetails) {
      console.error('EVAL EXCEPTION:', JSON.stringify(res.exceptionDetails).slice(0, 1200));
    }
    console.log('EVAL:', JSON.stringify(res.result && res.result.value !== undefined ? res.result.value : res.result).slice(0, 4000));
    await sleep(400);
  }
  if (out) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
    writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('SHOT:', out);
  }
  ws.close();
}
main().catch((err) => { console.error('CDP ERROR:', err.message); process.exit(1); });
