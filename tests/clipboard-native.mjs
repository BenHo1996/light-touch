import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { root, buildNative, compile } from '../scripts/build-native.js';
import { NativeBridge } from '../server/native.js';
const output = path.join(root, 'test-results'); fs.mkdirSync(output, { recursive: true });
const executable = path.join(output, 'ClipboardIsolationTest.exe');
compile(path.join(root, 'tests', 'ClipboardIsolationTest.cs'), executable, ['System.Windows.Forms.dll', 'System.Web.Extensions.dll']);
const run = spawnSync(executable, [buildNative()], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
assert.ok([0, 77].includes(run.status), run.stderr);
const result = JSON.parse(run.stdout); result.passed ||= [];
if (run.status === 77) {
  const bridge = new NativeBridge(buildNative());
  try {
    await bridge.ready;
    const revision = await bridge.send({ op: 'clipboardWatch', enabled: false });
    assert.match(revision.revision, /^\d{1,10}$/);
    result.passed.push('原生 STA 剪贴板线程初始化与停用状态查询，不读取剪贴板内容');
  } finally { await bridge.close(); }
}
fs.writeFileSync(path.join(output, 'clipboard-native-results.json'), JSON.stringify(result, null, 2));
for (const name of result.passed) console.log(`通过：${name}`);
for (const name of result.skipped || []) console.log(`未执行：${name}`);
