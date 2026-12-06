import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture } from './helpers.js';

function startupStub() {
  const calls = [];
  const state = {
    supported: true,
    available: true,
    enabled: false,
    currentInstallation: false,
    message: '未启用。服务仅在手动启动后运行。'
  };
  return {
    calls,
    async status() {
      return { ...state };
    },
    async setEnabled(enabled) {
      calls.push(enabled);
      state.enabled = enabled;
      state.currentInstallation = enabled;
      state.message = enabled ? '已启用。' : '未启用。';
      return { ...state };
    }
  };
}

test('启动设置接口读取状态并保存启用状态', async t => {
  const startup = startupStub();
  const f = await fixture({ startup });
  t.after(() => f.service.close());

  const initial = await f.api('/api/admin/status');
  assert.equal(initial.status, 200);
  assert.equal(initial.body.startup.enabled, false);
  assert.equal(initial.body.startup.available, true);

  const saved = await f.api('/api/admin/startup', { enabled: true });
  assert.equal(saved.status, 200);
  assert.deepEqual(startup.calls, [true]);
  assert.equal(saved.body.enabled, true);
  assert.equal(saved.body.currentInstallation, true);
  assert.equal(saved.body.message, '已启用。');

  const refreshed = await f.api('/api/admin/status');
  assert.equal(refreshed.body.startup.enabled, true);
  assert.equal(refreshed.body.startup.currentInstallation, true);
  const disabled = await f.api('/api/admin/startup', { enabled: false });
  assert.equal(disabled.body.enabled, false);
  assert.deepEqual(startup.calls, [true, false]);
  assert.equal((await f.api('/api/admin/status')).body.startup.enabled, false);
});

test('启动设置接口拒绝无效参数并映射启动实现错误', async t => {
  const startup = startupStub();
  startup.setEnabled = async () => { throw new Error('启动项写入失败。'); };
  const f = await fixture({ startup });
  t.after(() => f.service.close());

  assert.equal((await f.api('/api/admin/status', undefined, { admin: false })).status, 403);
  assert.equal((await f.api('/api/admin/status', undefined, { origin: 'https://evil.example' })).status, 403);

  for (const data of [{}, { enabled: 1 }, { enabled: true, extra: false }, { enabled: true, command: 'arbitrary' }, { enabled: true, path: 'arbitrary' }]) {
    const response = await f.api('/api/admin/startup', data);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, '请选择是否启用开机自启。');
  }
  assert.deepEqual(startup.calls, []);

  const failed = await f.api('/api/admin/startup', { enabled: true });
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, '启动项写入失败。');

  const preserved = await f.api('/api/admin/status');
  assert.equal(preserved.status, 200);
  assert.equal(preserved.body.startup.enabled, false);
  assert.equal(preserved.body.startup.currentInstallation, false);
  assert.equal((await f.api('/api/info', undefined, { admin: false })).status, 200);
});

test('启动设置修改要求本机管理授权和来源', async t => {
  const startup = startupStub();
  const f = await fixture({ startup }); t.after(() => f.service.close());
  assert.equal((await f.api('/api/admin/startup', { enabled: true }, { admin: false })).status, 403);
  for (const origin of ['http://192.168.1.2:8765', 'https://appassets.androidplatform.net', 'https://evil.example']) {
    assert.equal((await f.api('/api/admin/startup', { enabled: true }, { origin })).status, 403);
  }
  assert.deepEqual(startup.calls, []);
});

test('启动设置读取失败不影响服务和其他管理信息', async t => {
  const startup = startupStub(); startup.status = async () => { throw new Error('test'); };
  const f = await fixture({ startup }); t.after(() => f.service.close());
  const status = await f.api('/api/admin/status');
  assert.equal(status.status, 200); assert.equal(status.body.startup.available, false);
  assert.match(status.body.startup.message, /无法读取/); assert.ok(Array.isArray(status.body.clients));
  assert.equal((await f.api('/api/admin/allow', { allowed: true })).body.allowed, true);
});

test('启动设置修改具有独立频率限制', async t => {
  const startup = startupStub();
  const f = await fixture({ startup }); t.after(() => f.service.close());
  for (let index = 0; index < 12; index++) assert.equal((await f.api('/api/admin/startup', { enabled: index % 2 === 0 })).status, 200);
  assert.equal((await f.api('/api/admin/startup', { enabled: true })).status, 429);
  assert.equal(startup.calls.length, 12);
});

test('服务启动后更新网络地址且继续拒绝未知 Host', async t => {
  const addresses = ['127.0.0.1'];
  const f = await fixture({ addresses }); t.after(() => f.service.close());
  const request = host => new Promise((resolve, reject) => {
    const call = http.get(`${f.base}/api/info`, { headers: { Host: `${host}:${f.info.port}` } }, response => {
      let value = ''; response.setEncoding('utf8'); response.on('data', chunk => { value += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(value) }));
    });
    call.on('error', reject);
  });
  assert.equal((await request('192.168.1.45')).status, 403);
  addresses.push('192.168.1.45');
  const response = await request('192.168.1.45');
  assert.equal(response.status, 200); assert.ok(response.body.addresses.includes(`http://192.168.1.45:${f.info.port}`));
  assert.equal((await request('evil.example')).status, 403);
  addresses.pop();
  assert.equal((await request('192.168.1.45')).status, 403);
});

test('未提供启动实现时返回不支持状态并拒绝保存', async t => {
  const f = await fixture();
  t.after(() => f.service.close());

  const status = await f.api('/api/admin/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.startup.supported, false);
  assert.equal(status.body.startup.available, false);
  assert.equal(status.body.startup.enabled, false);

  const response = await f.api('/api/admin/startup', { enabled: true });
  assert.equal(response.status, 409);
  assert.match(response.body.error, /未提供 Windows 开机自启设置/);
});
