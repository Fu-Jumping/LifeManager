const statusPill = document.getElementById('status-pill');
const lockStateText = document.getElementById('lock-state-text');
const ruleCountText = document.getElementById('rule-count-text');
const incognitoWarn = document.getElementById('incognito-warn');
const errorBox = document.getElementById('error-box');
const tokenInput = document.getElementById('token-input');
const customPortInput = document.getElementById('custom-port-input');
const tokenForm = document.getElementById('token-form');
const saveBtn = document.getElementById('save-btn');
const refreshBtn = document.getElementById('refresh-btn');

const MODE_LABELS = {
  off: '未锁定',
  offscreen: '离屏锁屏中',
  'work-focus': '工作防分心锁定中',
};

const showError = (message) => {
  if (!errorBox) return;
  if (message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  } else {
    errorBox.hidden = true;
  }
};

const setBusy = (busy) => {
  if (saveBtn) saveBtn.disabled = busy;
  if (refreshBtn) refreshBtn.disabled = busy;
};

const renderStatus = (status) => {
  if (!status) return;
  statusPill.classList.remove('is-connected', 'is-warn', 'is-error');

  if (status.state === 'connected' && status.connected) {
    statusPill.textContent = status.port ? `已连接 · :${status.port}` : '已连接';
    statusPill.classList.add('is-connected');
  } else if (status.state === 'retrying') {
    statusPill.textContent = '失联重试中';
    statusPill.classList.add('is-warn');
  } else if (status.state === 'invalid_token') {
    statusPill.textContent = '配对码无效';
    statusPill.classList.add('is-error');
  } else if (status.state === 'unpaired') {
    statusPill.textContent = '未配对';
  } else {
    statusPill.textContent = '未连接主软件';
  }

  if (status.enforcing) {
    lockStateText.textContent = MODE_LABELS[status.mode] || '锁定中';
  } else if (status.phase === 'break-paused') {
    lockStateText.textContent = '番茄休息暂解';
  } else {
    lockStateText.textContent = '未锁定';
  }

  ruleCountText.textContent = `${Number(status.activeRuleCount || 0)} 条`;
  incognitoWarn.hidden = status.incognitoAllowed !== false;
  showError(status.lastError || '');
};

const sendBackgroundMessage = (payload) =>
  new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (resp) => {
      const runtimeError = chrome.runtime?.lastError;
      if (runtimeError) {
        resolve({ ok: false, error: runtimeError.message || '后台通信失败，请重试。' });
        return;
      }
      resolve(resp || { ok: false, error: '后台未返回状态，请稍后重试。' });
    });
  });

const handleResponse = (resp) => {
  if (!resp || resp.ok === false) {
    showError(resp?.error || '同步状态失败，请重试。');
    return;
  }
  if (resp.guardStatus) {
    renderStatus(resp.guardStatus);
  }
};

const hydrate = async () => {
  const stored = await chrome.storage.local.get(['pairingToken', 'customPort', 'guardStatus']);
  if (typeof stored.pairingToken === 'string' && stored.pairingToken) {
    tokenInput.value = stored.pairingToken;
  }
  if (customPortInput && typeof stored.customPort === 'number' && stored.customPort > 0) {
    customPortInput.value = String(stored.customPort);
  }
  renderStatus(stored.guardStatus);
  const resp = await sendBackgroundMessage({ type: 'SYNC_NOW' });
  handleResponse(resp);
};

chrome.storage.onChanged?.addListener?.((changes, areaName) => {
  if (areaName === 'local' && changes.guardStatus?.newValue) {
    renderStatus(changes.guardStatus.newValue);
  }
});

tokenForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const token = tokenInput.value.trim();
  const rawPort = customPortInput ? customPortInput.value.trim() : '';
  let customPort = null;

  if (token !== '' && !/^[!-~]+$/.test(token)) {
    showError('配对码格式无效，请仅粘贴 LifeManager 生成的英文/数字配对码。');
    return;
  }

  if (rawPort !== '') {
    if (!/^\d{1,5}$/.test(rawPort)) {
      showError('自定义本地端口必须为 1–65535 之间的整数。');
      return;
    }
    const parsedPort = Number(rawPort);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      showError('自定义本地端口必须为 1–65535 之间的整数。');
      return;
    }
    customPort = parsedPort;
  }

  setBusy(true);
  try {
    const resp = await sendBackgroundMessage({ type: 'SAVE_TOKEN', token, customPort });
    handleResponse(resp);
  } finally {
    setBusy(false);
  }
});

refreshBtn.addEventListener('click', async () => {
  setBusy(true);
  try {
    const resp = await sendBackgroundMessage({ type: 'SYNC_NOW' });
    handleResponse(resp);
  } finally {
    setBusy(false);
  }
});

void hydrate();
