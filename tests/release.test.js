import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLIENT_VERSION } from '../public/release.js';
import { fixture } from './helpers.js';

test('服务、页面和 Android 版本信息一致，下载地址包含版本号', async t => {
  const packageInfo = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const gradle = fs.readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
  const activity = fs.readFileSync(new URL('../android/app/src/main/java/cn/lantouchpad/app/MainActivity.java', import.meta.url), 'utf8');
  assert.equal(packageInfo.version, CLIENT_VERSION); assert.ok(gradle.includes(`versionName '${CLIENT_VERSION}'`));
  assert.ok(activity.includes('settings.setCacheMode(WebSettings.LOAD_NO_CACHE)'));
  assert.ok(activity.includes('getPackageManager().getPackageInfo(getPackageName(),0)'));
  const f = await fixture(); t.after(() => f.service.close());
  const info = await f.api('/api/info');
  assert.equal(info.body.version, CLIENT_VERSION);
  assert.deepEqual(info.body.androidDownload, { version: CLIENT_VERSION, url: `/downloads/lan-touchpad-android-v${CLIENT_VERSION}.apk` });
  const resource = await fetch(`${f.base}/release.js`); assert.equal(resource.status, 200); assert.ok((await resource.text()).includes(CLIENT_VERSION));
});
