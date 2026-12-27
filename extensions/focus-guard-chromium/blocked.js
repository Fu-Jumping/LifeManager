const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') || 'blacklist';
const rule = params.get('rule') || '';
const label = params.get('label') || '专注进行中';

const focusLabelEl = document.getElementById('focus-label');
const reasonTextEl = document.getElementById('reason-text');
const ruleRowEl = document.getElementById('rule-row');
const ruleValueEl = document.getElementById('rule-value');

if (focusLabelEl) {
  focusLabelEl.textContent = label;
}

if (mode === 'whitelist') {
  if (reasonTextEl) {
    reasonTextEl.textContent = '当前已开启「网站白名单模式」，仅允许访问白名单与学习例外中的网站。';
  }
  if (ruleValueEl) {
    ruleValueEl.textContent = '不在白名单内';
  }
} else if (rule) {
  if (ruleValueEl) {
    ruleValueEl.textContent = rule;
  }
} else if (ruleRowEl) {
  ruleRowEl.style.display = 'none';
}

document.getElementById('btn-back')?.addEventListener('click', () => {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    window.close();
  }
});

document.getElementById('btn-close')?.addEventListener('click', () => {
  window.close();
});
