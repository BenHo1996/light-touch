import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';

const output = path.resolve('test-results');
fs.mkdirSync(output, { recursive: true });

function startupStub({ fail = false } = {}) {
  const state = {
    supported: true,
    available: true,
    enabled: false,
    currentInstallation: false,
    message: '未启用'
  };
  const calls = [];
  return {
    calls,
    async status() {
      return { ...state };
    },
    async setEnabled(enabled) {
      calls.push(enabled);
      if (fail) throw new Error('启动项写入失败。');
      state.enabled = enabled;
      state.currentInstallation = enabled;
      state.message = enabled ? '已启用' : '未启用';
      return { ...state };
    }
  };
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(condition, message = '浏览器测试等待条件超时') {
  for (let index = 0; index < 80; index++) {
    if (await condition()) return;
    await pause(50);
  }
  throw new Error(message);
}

const results = [];
async function check(name, run) {
  await run();
  results.push(name);
  console.log(`通过：${name}`);
}

const startup = startupStub();
const failureStartup = startupStub({ fail: true });
const supported = await fixture({ startup, name: '启动设置测试电脑' });
const failure = await fixture({ startup: failureStartup, name: '启动设置失败电脑' });
const unsupported = await fixture({ name: '不支持启动设置电脑' });
let browser;
const pages = [];
try {
  const status = await supported.api('/api/admin/status');
  assert.deepEqual(status.body.startup, {
    supported: true,
    available: true,
    enabled: false,
    currentInstallation: false,
    message: '未启用'
  });
  assert.equal(status.status, 200);

  browser = await chromium.launch({ channel: 'msedge', headless: true });

  async function openAdmin(fixtureValue) {
    const page = await browser.newPage();
    pages.push(page);
    await page.goto(`${fixtureValue.base}/admin#${fixtureValue.service.adminToken}`);
    await page.waitForFunction(() => {
      const status = document.querySelector('#startup-status');
      return status && status.textContent !== '正在读取启动设置…';
    });
    return page;
  }

  const page = await openAdmin(supported);
  await check('启用开机自启后保存并刷新保持启用状态', async () => {
    await page.check('#startup-enabled');
    await page.click('#startup-save');
    await page.waitForFunction(() => document.querySelector('#startup-status')?.textContent === '已启用');
    assert.equal(await page.isChecked('#startup-enabled'), true);
    assert.deepEqual(startup.calls, [true]);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#startup-status')?.textContent === '已启用');
    assert.equal(await page.isChecked('#startup-enabled'), true);
  });

  await check('取消开机自启后保存并刷新保持关闭状态', async () => {
    await page.uncheck('#startup-enabled');
    await page.click('#startup-save');
    await page.waitForFunction(() => document.querySelector('#startup-status')?.textContent === '未启用');
    assert.equal(await page.isChecked('#startup-enabled'), false);
    assert.deepEqual(startup.calls, [true, false]);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#startup-status')?.textContent === '未启用');
    assert.equal(await page.isChecked('#startup-enabled'), false);
  });

  await check('未保存的勾选在自动轮询后保持不变', async () => {
    await page.check('#startup-enabled');
    await pause(1500);
    assert.equal(await page.isChecked('#startup-enabled'), true);
    assert.deepEqual(startup.calls, [true, false]);
    await page.uncheck('#startup-enabled');
  });

  const unsupportedPage = await openAdmin(unsupported);
  await check('不支持开机自启时禁用复选框和保存按钮', async () => {
    const status = await unsupported.api('/api/admin/status');
    assert.equal(status.body.startup.supported, false);
    assert.equal(await unsupportedPage.isDisabled('#startup-enabled'), true);
    assert.equal(await unsupportedPage.isDisabled('#startup-save'), true);
    assert.match(await unsupportedPage.textContent('#startup-status'), /未提供 Windows 开机自启设置/);
  });

  const failurePage = await openAdmin(failure);
  await check('保存失败后持续显示启动设置错误', async () => {
    await failurePage.check('#startup-enabled');
    await failurePage.click('#startup-save');
    await failurePage.waitForFunction(() => document.querySelector('#startup-status')?.textContent === '启动项写入失败。');
    await pause(1500);
    assert.equal(await failurePage.textContent('#startup-status'), '启动项写入失败。');
    assert.deepEqual(failureStartup.calls, [true]);
  });

  fs.writeFileSync(path.join(output, 'startup-browser-results.json'), JSON.stringify({ browser: await browser.version(), passed: results }, null, 2));
  console.log(`启动设置浏览器测试全部通过，共 ${results.length} 项。`);
} finally {
  await Promise.all(pages.map(page => page.close().catch(() => {})));
  await browser?.close();
  await supported.service.close();
  await failure.service.close();
  await unsupported.service.close();
}
