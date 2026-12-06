import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'android/app/src/main/res/drawable/ic_launcher.xml'), 'utf8');
const attribute = (text, name) => new RegExp(`android:${name}="([^"]+)"`).exec(text)?.[1];
const width = Number(attribute(source, 'viewportWidth'));
const height = Number(attribute(source, 'viewportHeight'));
if (!(width > 0 && height > 0)) throw new Error('客户端图标缺少有效尺寸。');
const paths = [...source.matchAll(/<path\b[^>]*\/>/g)].map(([element]) => {
  const data = attribute(element, 'pathData');
  if (!data) throw new Error('客户端图标缺少路径。');
  const attributes = [`d="${data}"`, `fill="${attribute(element, 'fillColor') || 'none'}"`];
  for (const [android, svg] of [['strokeColor', 'stroke'], ['strokeWidth', 'stroke-width']]) {
    const value = attribute(element, android);
    if (value) attributes.push(`${svg}="${value}"`);
  }
  return `  <path ${attributes.join(' ')}/>`;
});
if (!paths.length) throw new Error('客户端图标没有可用路径。');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n${paths.join('\n')}\n</svg>\n`;
const output = path.join(root, 'public');
fs.writeFileSync(path.join(output, 'icon.svg'), svg);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const sizes = [16, 32, 48, 64, 128, 256];
  const frames = [];
  for (const size of [...sizes, 512]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;width:100%;height:100%}svg{display:block;width:100%;height:100%}</style>${svg}`);
    const png = await page.screenshot({ type: 'png', animations: 'disabled' });
    if (size === 512) fs.writeFileSync(path.join(output, 'icon.png'), png);
    else frames.push({ size, png });
  }
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  for (const [index, { size, png }] of frames.entries()) {
    const entry = 6 + index * 16;
    header[entry] = size === 256 ? 0 : size; header[entry + 1] = header[entry];
    header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8); header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  fs.writeFileSync(path.join(output, 'favicon.ico'), Buffer.concat([header, ...frames.map(frame => frame.png)]));
  console.log('已从 Android 客户端图标生成 SVG、PNG 和 Windows 多尺寸图标。');
} finally { await browser.close(); }
