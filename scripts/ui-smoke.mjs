/**
 * Local UI smoke test for the picture-in-picture window.
 *
 * The GUI requires the token URL `dsh web` prints, which a fresh browser never
 * has. This script mints the equivalent session cookie from the browser-session
 * secret the host already stores in `~/.dsh/.credentials.yaml`, opens the GUI in
 * a throwaway headless Chrome, and drives the window with real mouse events.
 *
 * Local only: it reads a local credential file and prints no secret. Run it while
 * the plugin is installed and its browser is running:
 *
 *   node scripts/ui-smoke.mjs
 *
 * Exits non-zero on the first failed assertion and saves a screenshot next to
 * the demo media when the run succeeds.
 */

import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const GUI = process.env.DSH_WEB_URL ?? 'http://127.0.0.1:4413';
const PORT = new URL(GUI).port;
const AUTHORITY = `127.0.0.1:${PORT}`;
const SHOT = path.join('docs', 'media', 'ui-smoke.png');

const b64 = (value) => Buffer.from(value).toString('base64url');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function ok(message) {
  console.log('ok   ' + message);
}

/** Mint the browser-session cookie the host would issue for ?token=. */
function mintCookie() {
  const lines = fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8').split(/\r?\n/);
  let inRecord = false;
  let secretB64 = null;
  for (const line of lines) {
    if (/^\s{2}client-connection\/browser-session:/.test(line)) inRecord = true;
    else if (inRecord && /^\s+secret:/.test(line)) {
      secretB64 = line.split('secret:')[1].trim();
      break;
    }
  }
  if (secretB64 === null) fail('browser-session secret not found in ~/.dsh/.credentials.yaml');
  const secret = Buffer.from(secretB64, 'base64url');
  const now = Date.now();
  const payload = { version: 1, authority: AUTHORITY, issuedAt: now, expiresAt: now + 3600_000 };
  const body = b64(JSON.stringify(payload));
  const value = `v1.${body}.${b64(createHmac('sha256', secret).update(body).digest())}`;
  const name = 'dsh-auth-' + b64(createHash('sha256').update(AUTHORITY).digest());
  return { name, value };
}

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function jsonWhenReady(url) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('browser did not expose its debugging port');
}

class Client {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    /** WebSocket frames the page sent, used to prove takeover input left the client. */
    this.sent = [];
    socket.on('message', (raw) => {
      const message = JSON.parse(String(raw));
      if (message.method === 'Network.webSocketFrameSent' && message.params?.response?.payloadData !== undefined) {
        this.sent.push(String(message.params.response.payloadData));
        return;
      }
      if (message.id !== undefined && this.pending.has(message.id)) {
        this.pending.get(message.id)(message);
        this.pending.delete(message.id);
      }
    });
  }

  async ready() {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise((resolve) => this.socket.on('open', resolve));
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const response = await this.send('Runtime.evaluate', { expression, returnByValue: true });
    return response.result?.result?.value;
  }

  async rect(selector) {
    return this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
  }

  async click(selector) {
    const box = await this.rect(selector);
    if (box === null) return false;
    const x = Math.round(box.x);
    const y = Math.round(box.y);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    return true;
  }
}

async function main() {
  const cookie = mintCookie();
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pip-ui-smoke-'));
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const child = spawn(chrome, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1440,900',
    '--hide-scrollbars',
    '--mute-audio',
    'about:blank',
  ], { stdio: 'ignore' });
  try {
    const list = await jsonWhenReady(`http://127.0.0.1:${port}/json/list`);
    const target = list.find((entry) => entry.type === 'page');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const client = new Client(socket);
    await client.ready();
    await client.send('Network.enable');
    await client.send('Network.setCookie', { name: cookie.name, value: cookie.value, url: `${GUI}/`, path: '/', httpOnly: true, sameSite: 'Strict' });
    await client.send('Page.navigate', { url: GUI });
    await sleep(7000);

    const state = await (await fetch(`${GUI.replace(/\/$/, '')}/api/ai-work-pip-browser/state`)).json();
    const tabs = state?.state?.tabs ?? [];
    if (tabs.length < 2) fail('the owned browser needs at least two tabs to exercise ×N; open one with browser_navigate(new_tab)');
    ok(`host reports ${tabs.length} tabs`);

    const window = await client.eval(`(() => { const el = document.querySelector('[data-dsh-part="pip-window"]'); return el === null ? null : { page: (document.querySelector('.dshPip-page') || {}).textContent, tabs: document.querySelector('[data-pip-tabs]') ? document.querySelector('[data-pip-tabs]').textContent : null, controls: [...document.querySelectorAll('[data-pip-control]')].map((node) => node.getAttribute('title')) }; })()`);
    if (window === null) fail('the pip window did not render');
    ok('pip window rendered');
    if (window.tabs !== '×' + tabs.length) fail(`tab badge is ${String(window.tabs)}, expected ×${tabs.length}`);
    ok(`tab badge shows ×${tabs.length}`);
    if (window.controls.includes('在右栏打开浏览器视图')) fail('sidebar control should be hidden when the picture comes from the owned browser');
    ok('sidebar control hidden in owned-browser mode');
    if (!window.controls.includes('重启自带浏览器')) fail('restart control missing');
    ok('restart control present');

    const itemsBefore = await client.eval('document.querySelectorAll(\'.dshPip-tabItem\').length');
    if (itemsBefore !== 0) fail('tab menu should start closed');
    await client.click('[data-pip-tabs]');
    await sleep(400);
    const menu = await client.eval(`(() => ({ items: document.querySelectorAll('.dshPip-tabItem').length, active: document.querySelector('.dshPip-tabItem[data-active="true"]') ? document.querySelector('.dshPip-tabItem[data-active="true"]').textContent : null }))()`);
    if (menu.items !== tabs.length) fail(`tab menu shows ${menu.items} rows, expected ${tabs.length}`);
    ok(`tab menu lists ${menu.items} rows`);
    if (menu.active === null) fail('tab menu marks no active row');
    ok('tab menu marks the active row');

    // switch to a non-active row and confirm the header follows
    const inactiveIndex = await client.eval(`(() => { const rows = [...document.querySelectorAll('.dshPip-tabItem')]; return rows.findIndex((row) => row.getAttribute('data-active') !== 'true'); })()`);
    if (inactiveIndex >= 0) {
      const before = window.page;
      await client.eval(`[...document.querySelectorAll('.dshPip-tabItem')][${inactiveIndex}].click()`);
      await sleep(1200);
      const after = await client.eval('(document.querySelector(".dshPip-page") || {}).textContent');
      if (after === before) fail('switching a tab did not change the header title');
      ok(`tab switch followed the page title (${after})`);
    }

    // close one tab through the menu
    await client.click('[data-pip-tabs]');
    await sleep(300);
    const closed = await client.eval(`(() => { const row = document.querySelector('.dshPip-tabRow'); if (row === null) return false; const btn = row.querySelector('.dshPip-tabClose'); if (btn === null) return false; btn.click(); return true; })()`);
    if (!closed) fail('no close control inside the tab menu');
    await sleep(1200);
    const afterClose = await (await fetch(`${GUI.replace(/\/$/, '')}/api/ai-work-pip-browser/state`)).json();
    if ((afterClose?.state?.tabs ?? []).length !== tabs.length - 1) fail('closing a tab did not reach the host');
    ok('tab close reached the host');

    // restart control
    await client.click('[data-pip-control][title="重启自带浏览器"]');
    await sleep(6000);
    const afterRestart = await (await fetch(`${GUI.replace(/\/$/, '')}/api/ai-work-pip-browser/state`)).json();
    if (afterRestart?.state?.running !== true) fail('restart did not bring the browser back');
    ok('restart control brought the browser back');

    // fullscreen takeover: double-click the picture, then leave with Escape
    const stage = await client.rect('[data-dsh-part="pip-stage"]');
    if (stage === null) fail('stage missing');
    const sx = Math.round(stage.x);
    const sy = Math.round(stage.y);
    for (let i = 0; i < 2; i += 1) {
      await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: i + 1 });
      await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx, y: sy, button: 'left', buttons: 0, clickCount: i + 1 });
      await sleep(90);
    }
    await sleep(600);
    const fullState = await client.eval("JSON.stringify({ root: !!document.querySelector('[data-pip-fullscreen=\"true\"]'), takeover: !!document.querySelector('[data-pip-takeover]') })");
    const full = JSON.parse(fullState || '{}');
    if (full.root !== true) fail('double-click did not enter fullscreen');
    if (full.takeover !== true) fail('fullscreen has no takeover layer');
    ok('double-click entered fullscreen takeover');
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx, y: sy, button: 'left', buttons: 0, clickCount: 1 });
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, text: 'a' });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
    await sleep(600);
    if (!client.sent.some((frame) => frame.includes('"kind":"pointer"'))) fail('fullscreen click was not forwarded');
    if (!client.sent.some((frame) => frame.includes('"kind":"key"'))) fail('fullscreen key was not forwarded');
    ok('takeover click and key left the client');
    const fullShot = await client.send('Page.captureScreenshot', { format: 'png' });
    if (fullShot.result?.data) fs.writeFileSync('docs/media/ui-takeover.png', Buffer.from(fullShot.result.data, 'base64'));
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(500);
    if ((await client.eval("!!document.querySelector('[data-pip-fullscreen=\"true\"]')")) !== false) fail('Escape did not leave fullscreen');
    ok('Escape left fullscreen');

    const shot = await client.send('Page.captureScreenshot', { format: 'png' });
    if (shot.result?.data) {
      fs.writeFileSync(SHOT, Buffer.from(shot.result.data, 'base64'));
      ok('screenshot written to ' + SHOT);
    }
    socket.close();
    console.log('PASS ui smoke');
  } finally {
    child.kill();
    await sleep(400);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {
      /* a locked profile is fine */
    }
  }
}

await main();
