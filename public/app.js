import { ConnectionHub, pairRequest, normalizeAddress } from './connection.js';
import { GestureMachine, defaultSettings, normalizeEdgeRangePercent, normalizeGestureSettings, normalizeTapDelayMs } from './gestures.js';
import { CameraScanner, decodeFile, parsePairing } from './qr.js';
import { isAndroidApp, nativeCall } from './native-bridge.js';
import { createClientStore } from './storage.js';
import { SharedClipboard } from './clipboard.js';
import { CLIENT_VERSION } from './release.js';
import { PressRepeat } from './repeat.js';

async function startClient() {
const $ = id => document.getElementById(id);
const deviceKey = 'lan-touchpad.devices.v1', settingsKey = 'lan-touchpad.settings.v1';
let store;
try { store = await createClientStore(); }
catch (error) { $('pad-hint').textContent = error.message; $('pad-title').textContent = '无法读取本地设备配置'; throw error; }
const read = (key, fallback) => store.read(key, fallback);
let storageWarning = false;
async function write(key, value) {
  try { await store.write(key, value); return true; }
  catch { if (!storageWarning) { storageWarning = true; toast(isAndroidApp ? '手机无法保存配对凭据。请检查应用存储空间后重试。' : '浏览器未允许保存数据。当前连接可以使用，刷新后需重新配对。'); } return false; }
}
function toast(message) { if (!message) return; $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('toast').hidden = true; }, 6500); }
const settings = normalizeGestureSettings(read(settingsKey, {}));
settings.edgeRangePercent = normalizeEdgeRangePercent(settings.edgeRangePercent);
if (!['doubleTap', 'twoFinger', 'both'].includes(settings.verticalScroll)) settings.verticalScroll = defaultSettings.verticalScroll;
let stored = read(deviceKey, []);
if (!Array.isArray(stored)) stored = [];
stored = stored.filter(device => device && ['id', 'name', 'address', 'clientId', 'token'].every(key => typeof device[key] === 'string')).slice(0, 64);
const hub = new ConnectionHub(stored);
let installedVersion = CLIENT_VERSION;
let nativeLandscape = null;
let mediaSending = false, mediaFeedback = '', mediaContext = '';
let videoFeedback = '', videoOperation = null;
let audioRequestedContext = '', windowSending = false;
let repeatRate = Number(read('lan-touchpad.seek-rate.v1', 1));
if (![0.5, 1, 2].includes(repeatRate)) repeatRate = 1;
const videoRepeat = new PressRepeat(operation => videoControl(operation), { interval: () => 1000 / repeatRate });
function stopVideoRepeat() {
  videoRepeat.stop();
  const operation = videoOperation; videoOperation = null;
  if (operation) { operation.cancelled = true; operation.connection.cancelVideo(); }
}
let orientationMode = read('lan-touchpad.orientation.v1', 'auto');
if (!['auto', 'landscape', 'portrait'].includes(orientationMode)) orientationMode = 'auto';
function showClipboardStatus(message) { $('clipboard-status').textContent = message; $('clipboard-keyboard-status').textContent = message; }
const sharedClipboard = isAndroidApp ? new SharedClipboard(hub, {
  watch: (enabled, context) => nativeCall('clipboardWatch', { enabled, context }),
  write: (text, context, revision) => nativeCall('clipboardWrite', { text, context, revision })
}, showClipboardStatus) : null;
const clipboardEnabled = isAndroidApp && read('lan-touchpad.clipboard.v1', false) === true;
$('clipboard-enabled').checked = clipboardEnabled;
$('clipboard-enabled').disabled = !isAndroidApp;
sharedClipboard?.configure(clipboardEnabled);
$('clipboard-enabled').onchange = () => { const enabled = $('clipboard-enabled').checked; sharedClipboard?.configure(enabled); write('lan-touchpad.clipboard.v1', enabled); render(); };
window.addEventListener('phoneclipboard', event => sharedClipboard?.local(event.detail));
const drafts = new Map(); const modifiers = new Set();
const saveDevices = () => write(deviceKey, [...hub.connections.values()].map(c => c.device));
function touchFeedback() {
  if (isAndroidApp) nativeCall('scrollHaptic').catch(() => {});
  else { try { navigator.vibrate?.(10); } catch {} }
}
const gestures = new GestureMachine(command => {
  const connection = hub.current;
  if (!connection?.active) return;
  connection.command(command);
  if (command.op === 'click') touchFeedback();
}, settings);
const pad = $('touchpad');
gestures.onEdgeState = state => {
  const previous = pad.dataset.edgeState;
  pad.dataset.edgeState = state; pad.classList.toggle('edge-active', state === 'active');
  const feedback = $('edge-feedback');
  feedback.hidden = state === 'idle';
  const scrolling = gestures.mode === 'scrollX' || gestures.mode === 'scrollY';
  feedback.textContent = state === 'active' ? scrolling ? '边缘持续滚动 · 抬手或向内回移停止' : '沿边滑动可转向 · 抬手或向内回移停止' : state === 'waiting' ? scrolling ? '保持触摸以持续滚动' : '保持触摸以持续移动' : state === 'limited' ? '已停止 · 退回内侧后可继续' : '';
  if (previous === 'active') hub.current?.clearMotion();
  if (state === 'active') touchFeedback();
};
gestures.onScrollStart = touchFeedback;
let composing = false, sending = false, textTimer, pairJob = 0, expectedDeviceId;
let editingDeviceId;
let keyboardContextSignature = '';
const statusText = { online: '在线', connecting: '连接中', offline: '离线', invalid: '授权失效' };
const label = connection => connection.status === 'online' && !connection.allowed ? '已连接 · 已暂停' : connection.active ? '正在控制' : statusText[connection.status];

function clearModifiers() {
  modifiers.clear();
  document.querySelectorAll('[data-modifier]').forEach(button => button.setAttribute('aria-pressed', 'false'));
}
function cancelGesture() { gestures.cancel(); hub.current?.clearMotion(); pad.classList.remove('touched'); }
function resetInput(reselect = true) {
  stopVideoRepeat();
  cancelGesture(); clearTimeout(textTimer); clearModifiers();
  hub.current?.release();
  if (reselect && !document.hidden) hub.current?.activate();
}
function saveDraft() { if (hub.selectedId) drafts.set(hub.selectedId, $('text-input').value); }
function selectDevice(id) {
  if (id === hub.selectedId) return;
  saveDraft(); clearTimeout(textTimer); stopVideoRepeat(); cancelGesture(); clearModifiers();
  hub.select(id); write('lan-touchpad.selected.v1', id); $('text-input').value = drafts.get(id) || ''; render();
}
function render() {
  const current = hub.current; const name = current ? current.device.alias || current.device.name : '添加一台电脑';
  $('current-name').textContent = name; $('keyboard-target').textContent = name;
  $('media-target').textContent = name;
  const nextMediaContext = `${hub.selectedId}:${current?.epoch}:${current?.active}:${current?.mediaSupported}`;
  if (mediaContext !== nextMediaContext) { stopVideoRepeat(); mediaContext = nextMediaContext; mediaFeedback = ''; videoFeedback = ''; }
  document.querySelectorAll('[data-media]').forEach(button => { button.disabled = mediaSending || !current?.active || !current?.mediaSupported; });
  const audio = current?.audioState;
  $('mute-label').textContent = audio?.available ? audio.muted ? '恢复声音' : '静音' : '静音 / 恢复';
  $('mute-toggle').setAttribute('aria-pressed', String(Boolean(audio?.available && audio.muted)));
  $('mute-toggle').disabled = mediaSending || !current?.active || !current?.desktopControls || !audio?.available;
  $('window-next').disabled = windowSending || !current?.active || !current?.desktopControls;
  document.querySelectorAll('[data-video-key]').forEach(button => { button.disabled = mediaSending || !current?.active || !current?.desktopControls; });
  $('video-status').textContent = !current?.active ? '请先连接并允许输入。' : !current.desktopControls ? '视频控制需要电脑服务 v1.5.0 或以上。' : videoFeedback || '操作时自动确认当前窗口，请让播放器处于前台。';
  $('media-status').textContent = !current || current.status !== 'online' ? '请先连接并选择电脑。' : !current.desktopControls ? '请更新电脑服务至 v1.5.0。' : !current.active ? '已暂停或正在准备控制。' : mediaFeedback || (audio?.available ? `系统音量 ${audio.volume}% · ${audio.muted ? '已静音' : '声音开启'}` : audio ? '没有可用音频输出设备' : '已连接');
  if ($('media-dialog').open && current?.active && current.desktopControls && audioRequestedContext !== mediaContext) {
    audioRequestedContext = mediaContext; refreshAudio(current, current.epoch);
  }
  $('connection-status').textContent = current ? label(current) : '未连接';
  $('connection-status').className = `badge ${current?.status || ''}${current?.status === 'online' && !current.allowed ? ' paused' : ''}`;
  $('connection-status').title = current ? label(current) : '未连接';
  $('client-version').textContent = `${isAndroidApp ? '安卓应用' : '网页客户端'} v${installedVersion}`;
  $('target-version').textContent = current?.status === 'online' ? current.serverVersion ? `当前电脑服务 v${current.serverVersion}` : '当前电脑未提供服务版本，请确认已更新被控端。' : '连接电脑后显示服务版本。';
  const incompatible = sharedClipboard?.enabled && current?.status === 'online' && !current.clipboardSupported;
  $('compatibility-warning').hidden = !incompatible;
  $('compatibility-warning').textContent = incompatible ? '当前电脑服务不支持共享剪贴板，请更新 Windows 被控端并重新启动。' : '';
  const secure = current ? current.device.address.startsWith('https:') : !isAndroidApp && location.protocol === 'https:';
  $('transport-warning').textContent = secure ? 'HTTPS 加密连接' : 'HTTP 未加密，仅用于可信局域网。';
  $('transport-warning').classList.toggle('secure', secure);
  $('pad-title').textContent = current?.active ? name : current?.status === 'online' ? (current.allowed ? '正在准备控制' : '这台电脑已暂停输入') : current ? '等待连接电脑' : '把电脑，放在指尖';
  $('pad-hint').textContent = current?.active ? '' : current?.status === 'online' && !current.allowed ? `请在 ${name} 的管理界面允许远程输入` : current?.problem || '打开菜单，添加或重新连接电脑';
  pad.classList.toggle('ready', Boolean(current?.active));
  if (!current?.active) { cancelGesture(); clearModifiers(); clearTimeout(textTimer); }
  $('send-text').disabled = sending || !current?.active;
  syncKeyboardContext();
  const list = $('device-list'); list.replaceChildren();
  if (!hub.connections.size) {
    const empty = document.createElement('p'); empty.className = 'admin-empty'; empty.textContent = '在电脑上启动服务并打开管理界面，再点击下方按钮添加设备。'; list.append(empty);
  }
  for (const [id, connection] of hub.connections) {
    const card = document.createElement('article'); card.className = `device-card${id === hub.selectedId ? ' selected' : ''}`;
    const select = document.createElement('button'); select.className = 'device-select'; select.setAttribute('aria-pressed', String(id === hub.selectedId));
    const info = document.createElement('span'); info.className = 'device-info';
    const title = document.createElement('strong'); title.textContent = connection.device.alias || connection.device.name;
    const address = document.createElement('small'); address.textContent = connection.device.address;
    info.append(title, address);
    const status = document.createElement('span'); status.className = `badge ${connection.status}`; status.textContent = label(connection); select.append(info, status);
    select.onclick = () => { selectDevice(id); $('devices-dialog').close(); };
    const actions = document.createElement('div'); actions.className = 'device-actions';
    for (const [label, action] of [
      ['重新连接', () => hub.reconnect(id)],
      ['编辑名称与地址', () => { editingDeviceId = id; $('edit-device-name').value = connection.device.alias || connection.device.name; $('edit-device-address').value = connection.device.address; $('edit-device-status').textContent = ''; $('devices-dialog').close(); $('edit-device-dialog').showModal(); }],
      ...(connection.status === 'invalid' ? [['重新配对', () => { $('devices-dialog').close(); $('pair-address').value = connection.device.address; $('pair-code').value = ''; expectedDeviceId = connection.device.id; $('pair-target').textContent = `目标电脑：${connection.device.name}`; $('pair-target').hidden = false; $('pair-status').textContent = '请扫描电脑当前显示的二维码，或输入新的配对码。'; $('pair-dialog').showModal(); }]] : []),
      ['断开', () => connection.disconnect()],
      ['移除', () => { if (confirm('从此客户端移除此电脑？电脑端的授权可在管理界面撤销。')) { saveDraft(); cancelGesture(); hub.remove(id); drafts.delete(id); saveDevices(); $('text-input').value = drafts.get(hub.selectedId) || ''; render(); } }]
    ]) { const button = document.createElement('button'); button.textContent = label; button.onclick = action; actions.append(button); }
    card.append(select, actions); list.append(card);
  }
}
hub.addEventListener('change', event => { render(); saveDevices(); if (event.detail.id === hub.selectedId) toast(event.detail.error); });
hub.addEventListener('selectionchange', () => { cancelGesture(); clearModifiers(); render(); });
$('edit-device-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const connection = hub.connections.get(editingDeviceId); if (!connection) throw new Error('此电脑已移除。');
    const address = normalizeAddress($('edit-device-address').value), changed = address !== connection.device.address;
    if (changed) { if (hub.selectedId === editingDeviceId) resetInput(false); connection.disconnect(); connection.device.address = address; }
    connection.device.alias = $('edit-device-name').value.trim().slice(0, 60);
    if (!await saveDevices()) throw new Error('无法保存设备设置，请检查应用存储空间。');
    if (changed || connection.status === 'offline') hub.reconnect(editingDeviceId);
    $('edit-device-dialog').close(); render();
  } catch (error) { $('edit-device-status').textContent = error.message; }
};

for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
  pad.addEventListener(type, event => {
    event.preventDefault();
    if (type === 'pointercancel') { resetInput(); return; }
    if (type === 'pointerdown') {
      if (!hub.current?.active) { toast('请先连接电脑，并在电脑管理界面允许远程输入。'); return; }
      if (!gestures.points.size) { hub.current?.clearMotion(); gestures.setBounds(pad.getBoundingClientRect()); }
      pad.setPointerCapture(event.pointerId); gestures.down(event.pointerId, event.clientX, event.clientY, event.timeStamp); pad.classList.add('touched');
    } else if (type === 'pointermove') gestures.move(event.pointerId, event.clientX, event.clientY, event.timeStamp);
    else {
      gestures.up(event.pointerId, event.clientX, event.clientY, event.timeStamp);
      if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId);
      if (!gestures.points.size) { hub.current?.flush(); hub.current?.clearMotion(); pad.classList.remove('touched'); }
    }
  }, { passive: false });
}
pad.addEventListener('lostpointercapture', event => { if (gestures.points.has(event.pointerId)) resetInput(); });
pad.addEventListener('contextmenu', event => event.preventDefault());
async function control(command) {
  try {
    const connection = hub.current, epoch = connection?.epoch;
    if (!connection) throw new Error('请先添加并选择电脑。');
    if (sharedClipboard?.enabled && command.op === 'shortcut' && ['copy', 'cut', 'paste'].includes(command.name)) await sharedClipboard.serial;
    if (connection !== hub.current || epoch !== connection.epoch) throw new Error('控制对象已变化，请在当前电脑重新操作。');
    await connection.command(command, true);
  }
  catch (error) { toast(error.message); }
}
$('host-next').onclick = () => {
  const id = hub.nextControllable();
  if (!id) { toast(hub.current?.active ? '当前仅有一台可控主机。' : '没有其他在线且允许控制的主机。'); return; }
  selectDevice(id); toast(`已切换至 ${hub.current.device.alias || hub.current.device.name}`);
};
$('window-next').onclick = async () => {
  if (windowSending) return;
  stopVideoRepeat(); cancelGesture(); clearModifiers(); clearTimeout(textTimer);
  windowSending = true; render();
  try { const result = await hub.current.command({ op: 'window', previous: false }, true); if (!result?.switched) toast('当前虚拟桌面只有一个可切换窗口。'); }
  catch (error) { toast(error.message); }
  finally { windowSending = false; render(); }
};
async function refreshAudio(connection, epoch) {
  try {
    const result = await connection.command({ op: 'audioState' }, true);
    if (hub.current === connection && connection.epoch === epoch && connection.active) { connection.audioState = result; render(); }
  } catch (error) { if (hub.current === connection && connection.epoch === epoch) { mediaFeedback = error.message; render(); } }
}
$('media-open').onclick = () => { resetInput(); videoFeedback = ''; audioRequestedContext = ''; $('media-dialog').showModal(); render(); };
document.querySelectorAll('[data-media]').forEach(button => {
  button.onclick = async () => {
    const connection = hub.current, epoch = connection?.epoch, action = button.dataset.media;
    if (mediaSending || !connection?.active || !connection.mediaSupported) return;
    mediaSending = true; mediaFeedback = '正在发送媒体操作…'; render();
    try {
      const result = await connection.command(action === 'mute' ? { op: 'audioMute', muted: !connection.audioState.muted, revision: connection.audioState.revision } : { op: 'media', action }, true);
      if (connection === hub.current && epoch === connection.epoch) {
        if (action === 'mute') { connection.audioState = result; mediaFeedback = result.applied ? result.muted ? '电脑已静音' : '电脑声音已恢复' : '音频状态已变化，请重新点击。'; }
        else { mediaFeedback = '已发送'; refreshAudio(connection, epoch); }
      }
    } catch (error) {
      if (connection === hub.current) { mediaFeedback = error.message; toast(error.message); }
    } finally { mediaSending = false; render(); }
  };
});
function beginVideoOperation(key, pointerId = null) {
  const connection = hub.current;
  if (mediaSending || videoOperation?.pending || !connection?.active || !connection.desktopControls || !$('media-dialog').open || document.hidden) return null;
  stopVideoRepeat();
  const operation = { key, pointerId, connection, epoch: connection.epoch, generation: ++connection.videoGeneration, started: false, pending: false, initialPending: false, released: false, cancelled: false };
  videoOperation = operation;
  return operation;
}
async function videoControl(operation) {
  const { connection, epoch, generation, key } = operation;
  if (operation.cancelled || operation.released || operation.pending || connection !== hub.current || epoch !== connection.epoch || !connection.active || !$('media-dialog').open || document.hidden) return;
  const initial = !operation.started;
  operation.started = true; operation.pending = true; operation.initialPending = initial;
  videoFeedback = '正在发送视频操作…'; render();
  try {
    const confirmation = initial ? connection.command({ op: 'videoConfirm', generation, click: false }, true) : Promise.resolve(null);
    const action = connection.command({ op: 'video', generation, key }, true);
    const [confirmed, result] = await Promise.all([confirmation, action]);
    if (videoOperation === operation && !operation.cancelled && connection === hub.current && epoch === connection.epoch) {
      if (confirmed?.cancelled || result?.cancelled) { stopVideoRepeat(); videoFeedback = confirmed?.error || result?.error || '操作已取消，请重新点击。'; return; }
      videoFeedback = '快捷键已发送';
    }
  } catch (error) {
    if (videoOperation === operation) { stopVideoRepeat(); videoFeedback = error.message; toast(error.message); }
  } finally {
    operation.pending = false; operation.initialPending = false;
    if (videoOperation === operation && operation.released) stopVideoRepeat();
    render();
  }
}
function clickVideo(key) {
  const operation = beginVideoOperation(key);
  if (operation) { void videoControl(operation); operation.released = true; }
}
document.querySelectorAll('[data-video-key]').forEach(button => {
  const key = button.dataset.videoKey, repeatable = ['ArrowLeft', 'ArrowRight'].includes(key);
  if (!repeatable) { button.onclick = () => clickVideo(key); return; }
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || button.disabled) return;
    event.preventDefault();
    const operation = beginVideoOperation(key, event.pointerId);
    if (operation) { button.setPointerCapture(event.pointerId); videoRepeat.start(operation); }
  });
  button.addEventListener('pointerup', event => {
    if (videoOperation?.pointerId !== event.pointerId) return;
    videoRepeat.finish();
    if (videoOperation.initialPending) videoOperation.released = true;
    else stopVideoRepeat();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) button.addEventListener(type, event => {
    if (videoOperation?.pointerId === event.pointerId && !videoOperation.released) stopVideoRepeat();
  });
  button.addEventListener('contextmenu', event => event.preventDefault());
  button.addEventListener('pointermove', event => {
    const bounds = button.getBoundingClientRect();
    if (videoOperation?.pointerId === event.pointerId && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) stopVideoRepeat();
  });
  button.onclick = event => { event.preventDefault(); if (event.detail === 0 && !event.pointerType) clickVideo(key); };
});
window.addEventListener('blur', stopVideoRepeat);
const repeatSelect = $('seek-rate'); repeatSelect.value = String(repeatRate);
repeatSelect.onchange = () => { stopVideoRepeat(); repeatRate = Number(repeatSelect.value); write('lan-touchpad.seek-rate.v1', repeatRate); };
$('keyboard-release').onclick = () => resetInput();
$('menu').onclick = () => { resetInput(); $('devices-dialog').showModal(); };
$('settings-open').onclick = () => { resetInput(); $('settings-dialog').showModal(); };
$('help-open').onclick = () => { resetInput(); $('settings-dialog').close(); $('help-dialog').showModal(); $('help-dialog').scrollTop = 0; };
$('screen-orientation').value = orientationMode;
$('screen-orientation').onchange = async () => {
  const input = $('screen-orientation'), mode = input.value;
  resetInput(); input.disabled = true;
  try { await nativeCall('setOrientation', { mode }); orientationMode = mode; await write('lan-touchpad.orientation.v1', mode); }
  catch (error) { input.value = orientationMode; toast(error.message); }
  finally { input.disabled = false; }
};
$('add-device').onclick = () => { $('devices-dialog').close(); $('pair-dialog').showModal(); };
function showPairSecurity() {
  const secure = /^https:\/\//i.test($('pair-address').value.trim());
  $('pair-security').textContent = secure ? 'HTTPS 配对，请确认信任此电脑。' : 'HTTP 未加密，仅用于可信局域网。';
}
$('pair-address').addEventListener('input', showPairSecurity);
$('keyboard-open').onclick = () => { cancelGesture(); $('keyboard-dialog').showModal(); $('text-input').focus({ preventScroll: true }); syncKeyboardContext(); };
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => button.closest('dialog').close());
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('close', () => {
  if (dialog.id === 'pair-dialog') { scanner.stop(); pairJob++; $('pair-submit').disabled = false; }
  if (dialog.id === 'keyboard-dialog') { saveDraft(); composing = false; }
  resetInput();
  if (dialog.id === 'help-dialog' && !document.querySelector('dialog[open]')) $('settings-dialog').showModal();
}));

const settingsForm = $('settings-form');
const settingLabel = (key, value) => key === 'edgeRangePercent' ? `${value}%` : `${Number(value).toFixed(1)}×`;
for (const [key, value] of Object.entries(settings)) {
  const input = settingsForm.elements.namedItem(key); if (!input) continue;
  if (input.type === 'checkbox') input.checked = value; else input.value = value;
  if ($(`${key}-value`)) $(`${key}-value`).value = settingLabel(key, value);
}
settingsForm.addEventListener('input', () => {
  cancelGesture();
  for (const key of Object.keys(defaultSettings)) {
    const input = settingsForm.elements.namedItem(key);
    settings[key] = input.type === 'checkbox' ? input.checked : (input.type === 'range' || key === 'tapDelayMs') ? Number(input.value) : input.value;
    if (key === 'edgeRangePercent') { settings[key] = normalizeEdgeRangePercent(settings[key]); input.value = settings[key]; }
    if (key === 'tapDelayMs') { settings[key] = normalizeTapDelayMs(settings[key]); input.value = String(settings[key]); }
    if ($(`${key}-value`)) $(`${key}-value`).value = settingLabel(key, settings[key]);
  }
  gestures.settings = { ...settings }; write(settingsKey, settings);
});

function textMessage(message, error = false) { $('text-status').textContent = message; $('text-status').classList.toggle('error', error); }
function queueText() { clearTimeout(textTimer); syncKeyboardContext(); if ($('continuous').checked && !composing && !sending && hub.current?.active) textTimer = setTimeout(sendText, 500); }
function canDeleteRemote() { return $('keyboard-dialog').open && document.activeElement === $('text-input') && $('continuous').checked && !composing && !sending && !$('text-input').value && !document.hidden && hub.current?.active; }
function syncKeyboardContext() {
  if (!isAndroidApp) return;
  const context = { enabled: Boolean(canDeleteRemote()), deviceId: hub.selectedId || '', epoch: hub.current?.epoch || 0 };
  const signature = JSON.stringify(context); if (signature === keyboardContextSignature) return;
  keyboardContextSignature = signature; nativeCall('keyboardContext', context).catch(() => {});
}
async function sendText() {
  clearTimeout(textTimer);
  if (composing) { textMessage('请先完成输入法选字。'); return; }
  const connection = hub.current, deviceId = hub.selectedId, text = $('text-input').value;
  if (!text || sending) return;
  if (modifiers.size) { textMessage('请先释放 Ctrl、Alt 和 Shift，再发送文字。', true); return; }
  if (!connection?.active) { textMessage('设备离线或已暂停控制，文字草稿已保留。', true); return; }
  saveDraft(); sending = true; render(); textMessage('正在发送…');
  try {
    await connection.command({ op: 'text', text }, true);
    const latest = deviceId === hub.selectedId ? $('text-input').value : drafts.get(deviceId) || '';
    if (latest.startsWith(text)) {
      const remaining = latest.slice(text.length); drafts.set(deviceId, remaining);
      if (deviceId === hub.selectedId) $('text-input').value = remaining;
    }
    if (deviceId === hub.selectedId) textMessage('文字已提交到当前电脑。');
  } catch (error) {
    $('continuous').checked = false; textMessage(error.message, true);
  } finally { sending = false; render(); if (deviceId === hub.selectedId && $('text-input').value) queueText(); }
}
$('send-text').onclick = sendText;
$('text-input').addEventListener('compositionstart', () => { composing = true; clearTimeout(textTimer); syncKeyboardContext(); });
$('text-input').addEventListener('compositionend', () => { composing = false; saveDraft(); queueText(); });
$('text-input').addEventListener('input', event => { saveDraft(); if (!composing && !event.isComposing) queueText(); });
$('continuous').onchange = queueText;
$('text-input').addEventListener('focus', syncKeyboardContext);
$('text-input').addEventListener('blur', syncKeyboardContext);
$('text-input').addEventListener('keydown', event => {
  if (['Backspace', 'Delete'].includes(event.key) && !event.isComposing && canDeleteRemote()) { event.preventDefault(); control({ op: 'key', key: event.key }); }
});
$('text-input').addEventListener('beforeinput', event => {
  if (!event.isComposing && canDeleteRemote() && ['deleteContentBackward', 'deleteContentForward'].includes(event.inputType)) { event.preventDefault(); control({ op: 'key', key: event.inputType === 'deleteContentForward' ? 'Delete' : 'Backspace' }); }
});
window.addEventListener('remotekey', event => {
  const value = event.detail;
  if (canDeleteRemote() && value.deviceId === hub.selectedId && value.epoch === hub.current.epoch && ['Backspace', 'Delete'].includes(value.key)) control({ op: 'key', key: value.key });
});
document.querySelectorAll('[data-key],[data-shortcut],[data-modifier]').forEach(button => {
  button.addEventListener('pointerdown', event => event.preventDefault());
  button.onclick = async () => {
    if (button.dataset.modifier) {
      const key = button.dataset.modifier, down = !modifiers.has(key), id = hub.selectedId;
      if (!hub.current?.active) { toast('请先连接电脑并启用远程输入。'); return; }
      try {
        await hub.current.command({ op: 'modifier', key, down }, true);
        if (id === hub.selectedId) { if (down) modifiers.add(key); else modifiers.delete(key); button.setAttribute('aria-pressed', String(down)); }
      } catch (error) { clearModifiers(); toast(error.message); }
    } else control(button.dataset.key ? { op: 'key', key: button.dataset.key } : { op: 'shortcut', name: button.dataset.shortcut });
  };
});

function acceptQR(payload) {
  scanner.stop(); $('pair-address').value = payload.address; $('pair-code').value = payload.code; expectedDeviceId = payload.id;
  showPairSecurity();
  $('pair-target').textContent = `目标电脑：${payload.name}`; $('pair-target').hidden = false; $('pair-status').textContent = '请检查目标电脑后，点击请求配对。';
}
const scanner = new CameraScanner($('camera'), acceptQR, toast);
$('scan-camera').onclick = async () => { try { if (isAndroidApp) acceptQR(parsePairing(await nativeCall('scanQr', {}, 180000))); else await scanner.start(); } catch (error) { toast(error.message); } };
for (const id of ['scan-photo', 'scan-file']) $(id).onchange = async event => {
  try { acceptQR(await decodeFile(event.target.files[0])); } catch (error) { toast(error.message); } finally { event.target.value = ''; }
};
$('pair-address').oninput = () => { expectedDeviceId = null; $('pair-target').hidden = true; };
$('pair-form').onsubmit = async event => {
  showPairSecurity();
  event.preventDefault(); scanner.stop(); const job = ++pairJob;
  const submit = $('pair-submit'); submit.disabled = true; $('pair-status').classList.remove('error');
  try {
    const address = normalizeAddress($('pair-address').value);
    const request = await pairRequest(address, '/api/pair/request', { code: $('pair-code').value.replace(/[\s-]/g, '').toUpperCase(), name: $('pair-name').value.trim() });
    if (job !== pairJob) return;
    if (expectedDeviceId && expectedDeviceId !== request.deviceId) throw new Error('接入地址的设备身份与二维码不一致，请检查电脑地址。');
    $('pair-status').textContent = `目标电脑：${request.name}。请在电脑管理界面确认此配对请求。`;
    while (job === pairJob) {
      await new Promise(resolve => setTimeout(resolve, 900));
      if (job !== pairJob) return;
      const result = await pairRequest(address, '/api/pair/poll', { id: request.id, pollToken: request.pollToken });
      if (job !== pairJob) return;
      if (result.status === 'approved') {
        const previous = hub.connections.get(result.deviceId)?.device;
        hub.add({ id: result.deviceId, name: result.name, address, clientId: result.clientId, token: result.token, alias: previous?.alias });
        saveDraft(); cancelGesture(); clearModifiers(); hub.select(result.deviceId); $('text-input').value = drafts.get(result.deviceId) || '';
        if (!await saveDevices()) throw new Error('配对已确认，但手机未能保存凭据。请检查存储空间后再次配对。');
        await write('lan-touchpad.selected.v1', result.deviceId);
        $('pair-dialog').close(); toast(`已添加 ${result.name}。请在电脑端允许远程输入。`); return;
      }
      if (result.status !== 'pending') throw new Error(result.status === 'rejected' ? '电脑拒绝了配对。请在电脑端刷新二维码后重试。' : '配对已过期或已结束。请刷新二维码后重试。');
    }
  } catch (error) { if (job === pairJob) { $('pair-status').textContent = error.message; $('pair-status').classList.add('error'); } }
  finally { if (job === pairJob) submit.disabled = false; }
};

function suspend() { sharedClipboard?.suspend(); saveDraft(); scanner.stop(); resetInput(false); }
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else { sharedClipboard?.resume(); hub.current?.activate(); } });
window.addEventListener('blur', suspend);
window.addEventListener('focus', () => { if (!document.hidden) { sharedClipboard?.resume(); hub.current?.activate(); } });
window.addEventListener('pagehide', () => { suspend(); for (const connection of hub.connections.values()) connection.deselect(); });
window.addEventListener('pageshow', () => { sharedClipboard?.resume(); hub.current?.activate(); });
window.addEventListener('online', () => { for (const connection of hub.connections.values()) if (connection.status === 'offline' && !connection.manual) connection.connect(); });
window.addEventListener('appbackground', () => { suspend(); hub.suspend(); });
window.addEventListener('appforeground', () => { sharedClipboard?.resume(); hub.resume(); if (!document.hidden) hub.current?.activate(); });
const resize = () => {
  const landscape = nativeLandscape ?? window.innerWidth > window.innerHeight;
  if (document.body.classList.contains('landscape') !== landscape) resetInput();
  document.body.classList.toggle('landscape', landscape);
  document.documentElement.style.setProperty('--viewport-height', `${window.visualViewport?.height || window.innerHeight}px`);
  cancelGesture(); gestures.setBounds(pad.getBoundingClientRect());
};
window.visualViewport?.addEventListener('resize', resize); window.addEventListener('resize', resize); resize();
window.addEventListener('apporientation', event => { nativeLandscape = event.detail.landscape; resize(); });
$('client-origin').textContent = isAndroidApp ? '安卓应用本地存储 · 凭据使用 Android Keystore 加密' : location.origin;
if (isAndroidApp) {
  nativeCall('appInfo').then(async info => {
    installedVersion = info.version;
    if (info.screenOrientation === true) {
      nativeLandscape = typeof info.landscape === 'boolean' ? info.landscape : null;
      $('orientation-settings').hidden = false; resize();
      try { await nativeCall('setOrientation', { mode: orientationMode }); } catch (error) { toast(error.message); }
    }
    render();
  }).catch(() => { $('client-version').textContent = `页面资源 v${CLIENT_VERSION}，未读取到已安装版本。`; });
  $('scan-camera').textContent = '扫描二维码'; $('scan-photo').closest('label').hidden = true;
} else {
  showClipboardStatus('自动同步需使用安卓应用。');
}
if (hub.connections.size) { const selected = read('lan-touchpad.selected.v1', null); hub.select(hub.connections.has(selected) ? selected : hub.connections.keys().next().value); }
render();
if (location.hash.startsWith('#pair=')) {
  const value = location.href; history.replaceState(null, '', location.pathname);
  $('pair-dialog').showModal();
  try { acceptQR(parsePairing(value)); } catch (error) { $('pair-status').textContent = error.message; }
}
}
startClient().catch(error => {
  document.getElementById('pad-title').textContent = '客户端未能启动';
  document.getElementById('pad-hint').textContent = error.message || '请重新打开应用，并检查本地存储和 Android System WebView。';
});
