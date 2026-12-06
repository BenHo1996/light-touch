import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const bytes = file => fs.readFileSync(path.join(root, file));
const attribute = (element, name) => new RegExp(`(?:^|\\s)${name}="([^"]+)"`).exec(element)?.[1];
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

test('网页图标沿用 Android 客户端的路径、颜色和尺寸', () => {
  const android = read('android/app/src/main/res/drawable/ic_launcher.xml');
  const svg = read('public/icon.svg');
  assert.equal(attribute(svg, 'viewBox'), `0 0 ${attribute(android, 'android:viewportWidth')} ${attribute(android, 'android:viewportHeight')}`);
  const androidPaths = [...android.matchAll(/<path\b[^>]*\/>/g)].map(([value]) => value);
  const svgPaths = [...svg.matchAll(/<path\b[^>]*\/>/g)].map(([value]) => value);
  assert.equal(svgPaths.length, androidPaths.length);
  for (const [index, source] of androidPaths.entries()) {
    assert.equal(attribute(svgPaths[index], 'd'), attribute(source, 'android:pathData'));
    assert.equal(attribute(svgPaths[index], 'fill'), attribute(source, 'android:fillColor') || 'none');
    assert.equal(attribute(svgPaths[index], 'stroke'), attribute(source, 'android:strokeColor'));
    assert.equal(attribute(svgPaths[index], 'stroke-width'), attribute(source, 'android:strokeWidth'));
  }
});

test('PNG 为 512 像素图标，Windows 图标包含六个可读取尺寸', () => {
  const png = bytes('public/icon.png');
  assert.deepEqual(png.subarray(0, 8), pngSignature);
  assert.equal(png.readUInt32BE(16), 512); assert.equal(png.readUInt32BE(20), 512);
  const ico = bytes('public/favicon.ico');
  assert.equal(ico.readUInt16LE(0), 0); assert.equal(ico.readUInt16LE(2), 1); assert.equal(ico.readUInt16LE(4), 6);
  let expectedOffset = 6 + 6 * 16;
  for (const [index, size] of [16, 32, 48, 64, 128, 256].entries()) {
    const entry = 6 + 16 * index;
    const length = ico.readUInt32LE(entry + 8), offset = ico.readUInt32LE(entry + 12);
    assert.equal(ico[entry] || 256, size); assert.equal(ico[entry + 1] || 256, size);
    assert.equal(offset, expectedOffset); assert.ok(offset + length <= ico.length);
    const frame = ico.subarray(offset, offset + length);
    assert.deepEqual(frame.subarray(0, 8), pngSignature);
    assert.equal(frame.readUInt32BE(16), size); assert.equal(frame.readUInt32BE(20), size);
    expectedOffset += length;
  }
  assert.equal(expectedOffset, ico.length);
});

test('客户端、电脑管理页和 HTTP 图标资源使用同一套图标', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  for (const [file, mime] of [['icon.svg', 'image/svg+xml'], ['icon.png', 'image/png'], ['favicon.ico', 'image/x-icon']]) {
    const response = await fetch(`${f.base}/${file}`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('Content-Type').startsWith(mime));
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes(`public/${file}`));
  }
  for (const route of ['/', '/admin']) {
    const response = await fetch(f.base + route); const html = await response.text();
    for (const file of ['icon.svg', 'icon.png', 'favicon.ico']) assert.ok(html.includes(`href="/${file}"`));
    assert.ok(html.includes('src="/icon.svg"'));
  }
  assert.ok(read('scripts/package.js').includes("icon: path.join(root, 'public', 'favicon.ico')"));
  assert.ok(read('native/Launcher.cs').includes('Icon.ExtractAssociatedIcon(Application.ExecutablePath)'));
  assert.ok(read('native/Launcher.cs').includes('new NotifyIcon { Icon=Icon'));
});

test('非商用许可及声明随 Windows 和 Android 程序包分发', () => {
  const metadata = JSON.parse(read('package.json'));
  assert.equal(metadata.license, 'PolyForm-Noncommercial-1.0.0');
  assert.ok(read('LICENSE.md').includes('# PolyForm Noncommercial License 1.0.0'));
  assert.ok(read('LICENSE.md').includes('## Noncommercial Purposes'));
  assert.match(read('NOTICE'), /^Required Notice: Copyright \(c\) 2026 BenHo1996/m);
  for (const file of ['LICENSE.md', 'NOTICE']) {
    assert.ok(read('scripts/build-android.ps1').includes(`'${file}'`));
    assert.ok(read('scripts/package-copy.ps1').includes(`'${file}'`));
  }
  for (const file of ['icon.svg', 'icon.png', 'favicon.ico']) assert.ok(read('scripts/build-android.ps1').includes(`'${file}'`));
});

test('README 保持简洁，图片和本地文档链接存在', () => {
  const readme = read('README.md');
  assert.ok(readme.split('\n').length <= 100);
  assert.ok(!readme.includes('D:\\Project') && !readme.includes('C:\\Users'));
  const links = [...readme.matchAll(/(?:\]\(([^)]+)\)|src="([^"]+)")/g)].map(match => match[1] || match[2]);
  for (const link of links.filter(link => !/^(https?:|#)/.test(link))) {
    assert.ok(fs.existsSync(path.join(root, link.split('#')[0])), `README 本地链接应可读取：${link}`);
  }
  for (const name of ['phone-touchpad.png', 'phone-keyboard.png', 'phone-media.png', 'touchpad-landscape.png']) {
    const png = bytes(`docs/images/${name}`);
    assert.deepEqual(png.subarray(0, 8), pngSignature);
    const expected = name.includes('landscape') ? [844, 390] : [390, 844];
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], expected);
  }
});

test('源码目录包含用途说明且本地文档链接可读取', () => {
  for (const directory of ['android', 'docs', 'native', 'public', 'scripts', 'server', 'tests']) {
    const readme = read(`${directory}/README.md`);
    assert.match(readme, /^# .+\r?\n/);
    assert.ok(readme.includes('../README.md') || readme.includes('../docs/'), `${directory} 应提供项目文档入口`);
    assert.ok(!readme.includes('D:\\Project') && !readme.includes('C:\\Users'));
    const links = [...readme.matchAll(/\]\(([^)]+)\)/g)].map(match => match[1]);
    for (const link of links.filter(link => !/^(https?:|#)/.test(link))) {
      assert.ok(fs.existsSync(path.resolve(root, directory, link.split('#')[0])), `${directory} 本地链接应可读取：${link}`);
    }
  }
});
