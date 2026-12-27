const statusPill = document.getElementById('status-pill');
const lockStateText = document.getElementById('lock-state-text');
const ruleCountText = document.getElementById('rule-count-text');
const incognitoWarn = document.getElementById('incognito-warn');
const errorBox = document.getElementById('error-box');
const tokenInput = document.getElementById('token-input');
const tokenForm = document.getElementById('token-form');
const refreshBtn = document.getElementById('refresh-btn');

const MODE_LABELS = {
  off: '未锁定',
  offscreen: '离屏锁屏中',
  'work-focus': '工作防分心锁定中',
};

const renderStatus = (status) => {
  if (!status) return;
  statusPill.classList.remove('is-connected', 'is-error');

  if (status.state === 'connected' && status.connected) {
    statusPill.textContent = status.port ? `已连接 · :${status.port}` : '已连接';
    statusPill.classList.add('is-connected');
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

  if (status.lastError) {
    errorBox.textContent = status.lastError;
    errorBox.hidden = false;
  } else {
    errorBox.hidden = true;
  }
};

const hydrate = async () => {
  const stored = await chrome.storage.local.get(['pairingToken', 'guardStatus']);
  if (typeof stored.pairingToken === 'string' && stored.pairingToken) {
    tokenInput.value = stored.pairingToken;
  }
  renderStatus(stored.guardStatus);
  chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, (resp) => {
    if (resp && resp.guardStatus) {
      renderStatus(resp.guardStatus);
    }
  });
};

tokenForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const token = tokenInput.value.trim();
  chrome.runtime.sendMessage({ type: 'SAVE_TOKEN', token }, (resp) => {
    if (resp && resp.guardStatus) {
      renderStatus(resp.guardStatus);
    }
  });
});

refreshBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, (resp) => {
    if (resp && resp.guardStatus) {
      renderStatus(resp.guardStatus);
    }
  });
});

void hydrate();
