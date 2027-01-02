// LifeManager 评测本机环境变量安全加载器（只从进程环境或已被 Git 忽略的 .env.eval.local 读取，严禁打印/写入明文密钥）
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '../..');

export const DEFAULT_LOCAL_ENV_FILENAME = '.env.eval.local';
export const DEFAULT_LIVE_PROVIDER = 'siliconflow';
export const DEFAULT_LIVE_BASE_URL = 'https://api.siliconflow.cn/v1';
export const DEFAULT_LIVE_MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash';

export const parseDotEnvText = (text) => {
  const parsed = {};
  for (const rawLine of String(text ?? '').split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (key) {
      parsed[key] = value;
    }
  }
  return parsed;
};

const normalizeEnvRecord = (source) => {
  const out = {};
  for (const [key, val] of Object.entries(source ?? {})) {
    if (typeof val === 'string' && val.trim().length > 0) {
      out[key] = val.trim();
    }
  }
  return out;
};

const readLocalEnvVars = (envFilePath) => {
  const loadedFromLocalFile = existsSync(envFilePath);
  const fileVars = loadedFromLocalFile
    ? parseDotEnvText(readFileSync(envFilePath, 'utf8'))
    : {};
  return { fileVars, loadedFromLocalFile };
};

export const loadEvalEnv = ({
  repoRoot = defaultRepoRoot,
  envFilePath = path.join(repoRoot, DEFAULT_LOCAL_ENV_FILENAME),
  baseEnv = process.env,
} = {}) => {
  const { fileVars, loadedFromLocalFile } = readLocalEnvVars(envFilePath);
  const merged = { ...fileVars, ...normalizeEnvRecord(baseEnv) };
  return {
    env: merged,
    envFilePath,
    loadedFromLocalFile,
  };
};

export const resolveLiveEvalConfig = ({
  providerOverride = null,
  baseUrlOverride = null,
  modelOverride = null,
  repoRoot = defaultRepoRoot,
  envFilePath = path.join(repoRoot, DEFAULT_LOCAL_ENV_FILENAME),
  baseEnv = process.env,
} = {}) => {
  const { fileVars, loadedFromLocalFile } = readLocalEnvVars(envFilePath);
  const fileEnv = normalizeEnvRecord(fileVars);
  const procEnv = normalizeEnvRecord(baseEnv);

  const providerPreset =
    (typeof providerOverride === 'string' && providerOverride.trim())
    || procEnv.LM_EVAL_PROVIDER
    || fileEnv.LM_EVAL_PROVIDER
    || DEFAULT_LIVE_PROVIDER;

  const normalizedProvider = String(providerPreset).trim().toLowerCase();
  const isOfficialDeepSeek = normalizedProvider === 'deepseek';
  const isSiliconFlow = normalizedProvider === 'siliconflow';

  const baseUrl =
    (typeof baseUrlOverride === 'string' && baseUrlOverride.trim())
    || (isOfficialDeepSeek
      ? (procEnv.LM_EVAL_DEEPSEEK_BASE_URL || procEnv.LM_EVAL_BASE_URL || fileEnv.LM_EVAL_DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1')
      : (procEnv.LM_EVAL_BASE_URL || fileEnv.LM_EVAL_BASE_URL))
    || DEFAULT_LIVE_BASE_URL;

  const model =
    (typeof modelOverride === 'string' && modelOverride.trim())
    || (isOfficialDeepSeek
      ? (procEnv.LM_EVAL_DEEPSEEK_MODEL || procEnv.LM_EVAL_MODEL || fileEnv.LM_EVAL_DEEPSEEK_MODEL || 'deepseek-chat')
      : (procEnv.LM_EVAL_MODEL || fileEnv.LM_EVAL_MODEL))
    || DEFAULT_LIVE_MODEL;

  const normalizeBaseUrl = (value) => String(value ?? '').trim().replace(/\/+$/, '').toLowerCase();
  const fileProvider = String(fileEnv.LM_EVAL_PROVIDER || DEFAULT_LIVE_PROVIDER).trim().toLowerCase();
  const fileBaseUrl = fileProvider === 'deepseek'
    ? (fileEnv.LM_EVAL_DEEPSEEK_BASE_URL || fileEnv.LM_EVAL_BASE_URL || 'https://api.deepseek.com/v1')
    : fileProvider === 'siliconflow'
      ? (fileEnv.LM_EVAL_BASE_URL || DEFAULT_LIVE_BASE_URL)
      : (fileEnv.LM_EVAL_BASE_URL || '');
  const effectiveOverrideBaseUrl =
    (typeof baseUrlOverride === 'string' && baseUrlOverride.trim())
    || (isOfficialDeepSeek ? (procEnv.LM_EVAL_DEEPSEEK_BASE_URL || procEnv.LM_EVAL_BASE_URL) : procEnv.LM_EVAL_BASE_URL)
    || '';
  const isBaseUrlRewritten =
    effectiveOverrideBaseUrl.length > 0
    && (
      !fileBaseUrl
      || normalizeBaseUrl(effectiveOverrideBaseUrl) !== normalizeBaseUrl(fileBaseUrl)
    );
  const fileGenericApiKey =
    fileProvider === normalizedProvider && !isBaseUrlRewritten
      ? (fileEnv.LM_EVAL_API_KEY || '')
      : '';
  const fileDeepSeekBaseUrl =
    fileEnv.LM_EVAL_DEEPSEEK_BASE_URL || fileEnv.LM_EVAL_BASE_URL || 'https://api.deepseek.com/v1';
  const fileSiliconFlowBaseUrl = fileEnv.LM_EVAL_BASE_URL || DEFAULT_LIVE_BASE_URL;
  const isDeepSeekBaseUrlRewritten =
    effectiveOverrideBaseUrl.length > 0
    && normalizeBaseUrl(effectiveOverrideBaseUrl) !== normalizeBaseUrl(fileDeepSeekBaseUrl);
  const isSiliconFlowBaseUrlRewritten =
    effectiveOverrideBaseUrl.length > 0
    && normalizeBaseUrl(effectiveOverrideBaseUrl) !== normalizeBaseUrl(fileSiliconFlowBaseUrl);
  const fileDeepSeekApiKey = isDeepSeekBaseUrlRewritten
    ? ''
    : (fileEnv.LM_EVAL_DEEPSEEK_API_KEY || '');
  const fileSiliconFlowApiKey = isSiliconFlowBaseUrlRewritten
    ? ''
    : (fileEnv.LM_EVAL_SILICONFLOW_API_KEY || '');

  const apiKey = String(
    isOfficialDeepSeek
      ? (procEnv.LM_EVAL_DEEPSEEK_API_KEY || procEnv.LM_EVAL_API_KEY || fileDeepSeekApiKey || fileGenericApiKey)
      : isSiliconFlow
        ? (procEnv.LM_EVAL_SILICONFLOW_API_KEY || procEnv.LM_EVAL_API_KEY || fileSiliconFlowApiKey || fileGenericApiKey)
        : (procEnv.LM_EVAL_API_KEY || fileGenericApiKey),
  ).trim();

  return {
    providerPreset,
    baseUrl,
    model,
    apiKey,
    hasApiKey: apiKey.length > 0,
    loadedFromLocalFile,
  };
};
