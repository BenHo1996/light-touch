import { isAndroidApp, nativeCall } from './native-bridge.js';

export async function createClientStore() {
  if (!isAndroidApp) return {
    read(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    async write(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
  };
  const values = await nativeCall('loadState');
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('无法读取手机本地保存的设备凭据，请重新打开应用。');
  let queue = Promise.resolve();
  return {
    read(key, fallback) { return values[key] ?? fallback; },
    write(key, value) {
      values[key] = structuredClone(value);
      const snapshot = structuredClone(values);
      const operation = queue.catch(() => {}).then(() => nativeCall('saveState', { state: snapshot }));
      queue = operation; return operation;
    }
  };
}
