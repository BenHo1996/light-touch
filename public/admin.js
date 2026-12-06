const $ = id => document.getElementById(id);
const supplied = location.hash.slice(1);
if (supplied) { sessionStorage.setItem('lan-touchpad.admin', supplied); history.replaceState(null, '', location.pathname); }
const token = sessionStorage.getItem('lan-touchpad.admin');
let info, expiresAt = 0, busy = false, requestSignature = '', clientSignature = '';
let startupBusy = false, startupDirty = false, startupError = '';
function showError(message) { $('admin-error').textContent = message; $('admin-error').hidden = !message; }
async function api(route, data) {
  let response;
  try { response = await fetch(`/api/admin/${route}`, { method: data === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token || ''}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }), signal: AbortSignal.timeout(8000) }); }
  catch { throw new Error('无法连接本地服务。请确认服务仍在运行，然后重新打开管理入口。'); }
  const result = await response.json(); if (!response.ok) throw new Error(result.error); return result;
}
function element(tag, text, cls) { const node = document.createElement(tag); node.textContent = text; if (cls) node.className = cls; return node; }
async function action(route, data) { try { await api(route, data); showError(''); await update(); } catch (error) { showError(error.message); } }
async function update() {
  if (busy) return; busy = true;
  try {
    info = await api('status'); showError('');
    $('server-version').textContent = `电脑服务 v${info.version || '未提供'}`;
    if (info.androidDownload) { $('android-download').href = info.androidDownload.url; $('android-download').textContent = `下载安卓 v${info.androidDownload.version}`; }
    $('admin-name').textContent = info.name; $('allow-state').textContent = info.simulated ? (info.allowed ? '模拟模式 · 输入已允许' : '模拟模式 · 输入已暂停') : info.allowed ? '允许远程输入' : '远程输入已暂停';
    $('allow-state').classList.toggle('paused', !info.allowed);
    $('toggle-allow').textContent = info.allowed ? '暂停远程输入' : '允许远程输入'; $('toggle-allow').disabled = false;
    $('security-info').textContent = info.secure ? 'HTTPS 已启用。请让每台手机或平板信任此证书，并为所有被控电脑配置 HTTPS。' : 'HTTP 开发模式：凭据与输入内容未经传输加密，仅用于可信、隔离的局域网。正式部署建议配置受信任的 HTTPS。';
    const previousAddress = $('address-select').value;
    const addressesChanged = JSON.stringify([...$('address-select').options].map(option => option.value)) !== JSON.stringify(info.addresses);
    if (addressesChanged) {
      const initial = !$('address-select').options.length;
      $('address-select').replaceChildren();
      for (const address of info.addresses) { const option = element('option', address); option.value = address; $('address-select').append(option); }
      if (info.addresses.includes(previousAddress)) $('address-select').value = previousAddress;
      $('admin-addresses').replaceChildren(...info.addresses.map(address => element('p', address)));
      if (initial) $('device-name').value = info.name;
    }
    if (addressesChanged || !info.ticket || info.ticket.used || expiresAt <= Date.now()) await ticket();
    if (document.activeElement !== $('listen-port')) $('listen-port').value = info.configuredPort;
    $('port-status').textContent = info.configuredPort === info.port ? `当前监听端口：${info.port}` : `当前端口：${info.port}。重启后使用端口 ${info.configuredPort}。`;
    if (!startupBusy) {
      const startup = info.startup;
      $('startup-status').textContent = startupError || startup?.message || '此服务暂不支持开机自启设置。';
      const available = startup?.supported && (startup.available || startup.enabled);
      $('startup-enabled').disabled = !available;
      $('startup-save').disabled = !available;
      if (!startupDirty) $('startup-enabled').checked = Boolean(startup?.enabled);
    }
    const requestsKey = JSON.stringify(info.requests);
    if (requestsKey !== requestSignature) {
      requestSignature = requestsKey; const list = $('pair-requests'); list.replaceChildren();
      if (!info.requests.length) list.append(element('p', '暂时没有等待确认的请求', 'admin-empty'));
      for (const request of info.requests) {
        const row = element('article', '', 'admin-row'); row.append(element('h3', request.name), element('p', `页面来源：${request.origin}`, 'small muted'));
        const buttons = element('div', '', 'row-actions');
        for (const [label, approve] of [['允许配对', true], ['拒绝', false]]) { const button = element('button', label, approve ? 'primary' : ''); button.onclick = () => action('decision', { id: request.id, approve }); buttons.append(button); }
        row.append(buttons); list.append(row);
      }
    }
    const clientsKey = JSON.stringify(info.clients);
    if (clientsKey !== clientSignature) {
      clientSignature = clientsKey; const list = $('paired-clients'); list.replaceChildren();
      if (!info.clients.length) list.append(element('p', '还没有已配对的客户端', 'admin-empty'));
      for (const client of info.clients) {
        const row = element('article', '', 'admin-row'); row.append(element('h3', `${client.name} · ${client.connected ? `在线（${client.connected} 个连接）` : '离线'}`), element('p', `授权来源：${client.origin}`, 'small muted'));
        const buttons = element('div', '', 'row-actions');
        for (const [label, route] of [['断开连接', 'disconnect'], ['撤销授权', 'revoke']]) { const button = element('button', label, route === 'revoke' ? 'danger' : ''); button.onclick = () => { if (route !== 'revoke' || confirm(`撤销 ${client.name} 的控制权限？`)) action(route, { id: client.id }); }; buttons.append(button); }
        row.append(buttons); list.append(row);
      }
    }
    if (info.lastError) showError(info.lastError);
  } catch (error) { showError(error.message); $('toggle-allow').disabled = true; $('startup-enabled').disabled = true; $('startup-save').disabled = true; }
  finally { busy = false; }
}
async function ticket() {
  $('refresh-ticket').disabled = true;
  try { const result = await api('ticket', { address: $('address-select').value }); $('pair-qr').src = result.qr; $('pair-qr').hidden = false; $('admin-code').textContent = result.code.match(/.{1,4}/g).join(' '); expiresAt = result.expiresAt; showError(''); }
  catch (error) { showError(error.message); }
  finally { $('refresh-ticket').disabled = false; }
}
$('refresh-ticket').onclick = ticket; $('address-select').onchange = ticket;
$('toggle-allow').onclick = () => action('allow', { allowed: !info.allowed });
$('name-form').onsubmit = event => { event.preventDefault(); action('name', { name: $('device-name').value }); };
$('port-form').onsubmit = event => { event.preventDefault(); action('port', { port: Number($('listen-port').value) }); };
$('startup-enabled').onchange = () => { startupDirty = true; };
$('startup-form').onsubmit = async event => {
  event.preventDefault();
  if (startupBusy) return;
  startupBusy = true; $('startup-enabled').disabled = true; $('startup-save').disabled = true;
  $('startup-status').textContent = '正在保存启动设置…';
  try {
    const result = await api('startup', { enabled: $('startup-enabled').checked });
    info.startup = result; startupDirty = false; startupError = ''; showError('');
    $('startup-status').textContent = result.message;
  } catch (error) { startupError = error.message; $('startup-status').textContent = startupError; showError(startupError); }
  finally { startupBusy = false; await update(); }
};
setInterval(() => { if (expiresAt) { const seconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)); $('ticket-time').textContent = seconds ? `剩余 ${seconds} 秒 · 单次使用` : '二维码已过期，请刷新'; } }, 500);
setInterval(() => { if (!document.hidden) update(); }, 1200);
async function showDiagnostics() {
  try {
    const result = await api('diagnostics');
    $('diagnostics-output').textContent = result.entries.map(entry => JSON.stringify(entry)).join('\n');
    $('diagnostics-output').hidden = false;
    $('diagnostics-status').textContent = result.failed ? '日志写入失败，请检查配置目录是否可写。' : `显示最近 ${result.entries.length} 条记录。`;
  } catch (error) { $('diagnostics-status').textContent = error.message; }
}
$('diagnostics-read').onclick = showDiagnostics;
$('diagnostics-clear').onclick = async () => {
  if (!confirm('清除本机音频诊断日志？')) return;
  try { await api('diagnostics/clear', {}); await showDiagnostics(); }
  catch (error) { $('diagnostics-status').textContent = error.message; }
};
update();
