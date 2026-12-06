import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';
import { CLIENT_VERSION } from '../public/release.js';

const output = path.resolve('test-results');
fs.mkdirSync(output, { recursive: true });
const computer = await fixture({ name: '边缘设置测试电脑' });
const results = [];
const errors = [];
let browser;

async function check(name, run) {
  await run();
  results.push(name);
  console.log(`通过：${name}`);
}

async function closeSettings(page) {
  await page.locator('#settings-dialog [data-close]').click();
  await page.waitForFunction(() => !document.querySelector('#settings-dialog').open);
}

async function setRange(page, value) {
  await page.locator('[name=edgeRangePercent]').evaluate((input, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await page.waitForFunction(expected => {
    const stored = JSON.parse(localStorage.getItem('lan-touchpad.settings.v1'));
    return stored?.edgeRangePercent === expected;
  }, value);
}

try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(computer.base);
  await page.waitForSelector('#settings-open');

  await check('设置页显示边缘移动关闭和默认 10%', async () => {
    await page.click('#settings-open');
    await page.waitForSelector('#settings-dialog[open]');
    assert.equal(await page.isChecked('[name=edgeMove]'), false);
    assert.equal(await page.inputValue('[name=edgeRangePercent]'), '10');
    assert.equal(await page.locator('#edgeRangePercent-value').evaluate(outputElement => outputElement.value), '10%');
    assert.match(await page.textContent('#edge-range-help'), /5%[–-]30%/);
  });

  await check('鼠标移动加速默认开启，关闭后刷新仍保留设置', async () => {
    assert.equal(await page.isChecked('[name=pointerAcceleration]'), true);
    await page.uncheck('[name=pointerAcceleration]');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).pointerAcceleration === false);
    await closeSettings(page); await page.reload(); await page.click('#settings-open');
    assert.equal(await page.isChecked('[name=pointerAcceleration]'), false);
  });

  await check('边缘范围六档即时显示百分比并保存', async () => {
    assert.deepEqual(await page.locator('[name=edgeRangePercent]').evaluate(input => [input.min, input.max, input.step]), ['5', '30', '5']);
    for (const value of [5, 10, 15, 20, 25, 30]) {
      await setRange(page, value);
      assert.equal(await page.inputValue('[name=edgeRangePercent]'), String(value));
      assert.equal(await page.locator('#edgeRangePercent-value').evaluate(outputElement => outputElement.value), `${value}%`);
    }
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).edgeMove), false);
  });

  await check('开启边缘移动后关闭设置页仍保留本地设置', async () => {
    await page.check('[name=edgeMove]');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).edgeMove === true);
    await closeSettings(page);
    await page.click('#settings-open');
    assert.equal(await page.isChecked('[name=edgeMove]'), true);
    assert.equal(await page.inputValue('[name=edgeRangePercent]'), '30');
    assert.equal(await page.locator('#edgeRangePercent-value').evaluate(outputElement => outputElement.value), '30%');
  });

  await check('页面刷新后恢复边缘移动和范围设置', async () => {
    await closeSettings(page);
    await page.reload();
    await page.waitForSelector('#settings-open');
    await page.click('#settings-open');
    assert.equal(await page.isChecked('[name=edgeMove]'), true);
    assert.equal(await page.inputValue('[name=edgeRangePercent]'), '30');
    assert.equal(await page.locator('#edgeRangePercent-value').evaluate(outputElement => outputElement.value), '30%');
    assert.deepEqual(await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('lan-touchpad.settings.v1'));
      return { edgeMove: stored.edgeMove, edgeRangePercent: stored.edgeRangePercent };
    }), { edgeMove: true, edgeRangePercent: 30 });
  });

  await check('旧设置缺少范围时保留原设置，异常范围值按有效档位读取', async () => {
    for (const [value, expected] of [[undefined, 10], [17, 15], [99, 30], [-1, 5], ['20', 10]]) {
      await page.evaluate(value => localStorage.setItem('lan-touchpad.settings.v1', JSON.stringify({ edgeMove: true, sensitivity: 2, ...(value === undefined ? {} : { edgeRangePercent: value }) })), value);
      await page.reload(); await page.click('#settings-open');
      assert.equal(await page.isChecked('[name=edgeMove]'), true);
      assert.equal(await page.inputValue('[name=sensitivity]'), '2');
      assert.equal(await page.inputValue('[name=edgeRangePercent]'), String(expected));
      assert.equal(await page.locator('#edgeRangePercent-value').evaluate(outputElement => outputElement.value), `${expected}%`);
    }
  });

  await check('Android 存储协议保存边缘范围和鼠标移动加速设置', async () => {
    let state = { 'lan-touchpad.settings.v1': { sensitivity: 1.8, edgeMove: true } };
    const phone = await context.newPage(); phone.on('pageerror', error => errors.push(error.message));
    await phone.exposeBinding('edgeTestNative', async (_source, raw) => {
      const request = JSON.parse(raw); let result;
      if (request.method === 'loadState') result = structuredClone(state);
      else if (request.method === 'saveState') { state = structuredClone(request.params.state); result = true; }
      else if (request.method === 'appInfo') result = { version: CLIENT_VERSION, packageName: 'cn.lantouchpad.app' };
      else if (request.method === 'keyboardContext') result = true;
      else if (request.method === 'clipboardWatch') result = { available: false };
      else throw new Error(`Unexpected test method: ${request.method}`);
      await phone.evaluate(response => globalThis.RemotePad.onmessage({ data: JSON.stringify(response) }), { id: request.id, ok: true, result });
    });
    await phone.addInitScript(() => { globalThis.RemotePad = { postMessage(raw) { void globalThis.edgeTestNative(raw); } }; });
    await phone.goto(computer.base); await phone.click('#settings-open');
    assert.equal(await phone.inputValue('[name=edgeRangePercent]'), '10');
    assert.equal(await phone.isChecked('[name=pointerAcceleration]'), true);
    await phone.uncheck('[name=pointerAcceleration]');
    await phone.locator('[name=edgeRangePercent]').evaluate(input => { input.value = '25'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await phone.waitForFunction(() => document.querySelector('#edgeRangePercent-value').value === '25%');
    for (let index = 0; index < 40 && state['lan-touchpad.settings.v1'].edgeRangePercent !== 25; index++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(state['lan-touchpad.settings.v1'].edgeRangePercent, 25);
    await phone.reload(); await phone.click('#settings-open');
    assert.equal(await phone.inputValue('[name=edgeRangePercent]'), '25');
    assert.equal(await phone.isChecked('[name=edgeMove]'), true);
    assert.equal(await phone.isChecked('[name=pointerAcceleration]'), false);
    await phone.close();
  });

  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'edge-settings-browser-results.json'), JSON.stringify({ passed: results }, null, 2));
  console.log(`边缘设置浏览器测试通过，共 ${results.length} 项。`);
} finally {
  await browser?.close();
  await computer.service.close();
}
