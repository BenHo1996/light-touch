import { normalizeAddress } from './connection.js';

export function parsePairing(value) {
  let payload;
  try {
    const url = new URL(value);
    const encoded = new URLSearchParams(url.hash.slice(1)).get('pair');
    if (!encoded || encoded.length > 3000) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    payload = JSON.parse(new TextDecoder().decode(bytes));
    if (payload.v !== 1 || typeof payload.id !== 'string' || typeof payload.name !== 'string' || !/^[A-F0-9]{12}$/i.test(payload.code) || typeof payload.expiresAt !== 'number') throw new Error();
    payload.address = normalizeAddress(payload.address);
  } catch (error) { throw new Error('未识别到有效的触控板配对二维码。请在电脑端刷新二维码，或手动输入地址和配对码。'); }
  if (payload.expiresAt <= Date.now()) throw new Error('二维码已过期，请在电脑端刷新后重新扫描。');
  return payload;
}
function decode(source, width, height) {
  const ratio = Math.min(1, 1800 / Math.max(width, height));
  const canvas = document.createElement('canvas'); canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const code = globalThis.jsQR(image.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
  if (!code) return null;
  return parsePairing(code.data);
}
export async function decodeFile(file) {
  if (!file || !file.type.startsWith('image/') || file.size > 12 * 1024 * 1024) throw new Error('请选择不超过 12 MB 的二维码图片。');
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = objectUrl; await image.decode();
    if (image.naturalWidth > 16000 || image.naturalHeight > 16000) throw new Error('图片尺寸过大，请先裁剪二维码区域。');
    const code = decode(image, image.naturalWidth, image.naturalHeight);
    if (!code) throw new Error('未找到二维码。请拍摄清晰、完整的二维码，或使用手动输入。');
    return code;
  } finally { URL.revokeObjectURL(objectUrl); }
}
export class CameraScanner {
  constructor(video, result, failure) { this.video = video; this.result = result; this.failure = failure; this.running = false; }
  async start() {
    if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('当前 HTTP 页面无法实时使用摄像头。请点击“拍照识别”或“选择图片”；也可以配置受信任的 HTTPS。');
    this.running = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (!this.running) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream; this.video.srcObject = stream; this.video.hidden = false; await this.video.play(); this.tick();
    } catch { this.stop(); throw new Error('摄像头无法启动。请检查摄像头权限，或使用拍照、图片识别和手动输入。'); }
  }
  tick() {
    if (!this.running) return;
    try {
      if (this.video.readyState >= 2) {
        const code = decode(this.video, this.video.videoWidth, this.video.videoHeight);
        if (code) { this.stop(); this.result(code); return; }
      }
      this.timer = setTimeout(() => this.tick(), 180);
    } catch (error) { this.stop(); this.failure(error.message); }
  }
  stop() { this.running = false; clearTimeout(this.timer); this.stream?.getTracks().forEach(track => track.stop()); this.stream = null; this.video.srcObject = null; this.video.hidden = true; }
}
