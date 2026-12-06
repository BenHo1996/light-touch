import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createService } from '../server/service.js';
import { SimulatedBridge } from '../server/native.js';

export async function fixture(options = {}) {
  const bridge = options.bridge || new SimulatedBridge();
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'lan-touchpad-test-'));
  const service = createService({ bridge, dataDir, port: 0, host: '127.0.0.1', addresses: ['127.0.0.1'], ...options });
  const info = await service.start();
  const base = info.adminOrigin;
  async function api(route, data, { origin = base, admin = route.startsWith('/api/admin'), headers = {} } = {}) {
    const response = await fetch(`${base}${route}`, { method: data === undefined ? 'GET' : 'POST', headers: { Origin: origin, ...(admin ? { Authorization: `Bearer ${service.adminToken}` } : { 'X-Trackpad-Client': '1' }), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  async function pair(origin = base, approve = true) {
    const ticket = await api('/api/admin/ticket', {});
    assert.equal(ticket.status, 200);
    const request = await api('/api/pair/request', { code: ticket.body.code, name: '测试客户端' }, { origin });
    assert.equal(request.status, 200);
    const decision = await api('/api/admin/decision', { id: request.body.id, approve }); assert.equal(decision.status, 200);
    const result = await api('/api/pair/poll', { id: request.body.id, pollToken: request.body.pollToken }, { origin });
    return { ...result.body, request: request.body, ticket: ticket.body, origin };
  }
  return { service, bridge, dataDir, base, info, api, pair };
}

export async function socket(base, origin = base) {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/control`, 'lan-touchpad.v1', { origin });
  const queue = [], waiters = [];
  ws.on('message', raw => {
    const message = JSON.parse(raw.toString());
    const index = waiters.findIndex(w => w.match(message));
    if (index >= 0) { const [waiter] = waiters.splice(index, 1); clearTimeout(waiter.timer); waiter.resolve(message); }
    else queue.push(message);
  });
  const closed = new Promise(resolve => ws.on('close', code => resolve(code)));
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  function next(match = () => true) {
    const index = queue.findIndex(match);
    if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve, timer: setTimeout(() => { const i = waiters.indexOf(waiter); if (i >= 0) waiters.splice(i, 1); reject(new Error('等待测试消息超时')); }, 5000) };
      waiters.push(waiter);
    });
  }
  return { ws, next, closed, send: message => ws.send(JSON.stringify(message)), async auth(credentials) { this.send({ type: 'auth', clientId: credentials.clientId, token: credentials.token }); return this.next(m => m.type === 'ready'); }, async select(epoch = 1) { this.send({ type: 'select', epoch }); return this.next(m => m.type === 'selected' && m.epoch === epoch); }, async input(command, seq, epoch = 1) { this.send({ type: 'input', command, seq, epoch }); return this.next(m => m.seq === seq); } };
}
