import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildNative, compile, root } from '../scripts/build-native.js';

const executable = buildNative(), inspection = path.join(root, 'build', 'MediaInputInspection.exe');
compile(path.join(root, 'tests', 'MediaInputInspection.cs'), inspection);
const result = spawnSync(inspection, [executable], { encoding: 'utf8', windowsHide: true });
if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'Windows 媒体输入检查未完成。');
console.log(result.stdout.trim());
