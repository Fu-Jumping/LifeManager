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

export const loadEvalEnv = ({
  repoRoot = defaultRepoRoot,
  envFilePath = path.join(repoRoot, DEFAULT_LOCAL_ENV_FILENAME),
  baseEnv = process.env,
} = {}) => {
  const fileVars = existsSync(envFilePath)
    ? parseDotEnvText(readFileSync(envFilePath, 'utf8'))
    : {};
  const merged = { ...fileVars };
  for (const [key, val] of Object.entries(baseEnv ?? {})) {
    if (typeof val === 'string' && val.trim().length > 0) {
      merged[key] = val.trim();
    }
  }
  return {
    env: merged,
    envFilePath,
    loadedFromLocalFile: existsSync(envFilePath),
  };
};

export const resolveLiveEvalConfig = ({
  providerOverride = null,
  baseUrlOverride = null,
  modelOverride = null,
  repoRoot = defaultRepoRoot,
  envFilePath,
  baseEnv = process.env,
} = {}) => {
  const { env, loadedFromLocalFile } = loadEvalEnv({ repoRoot, envFilePath, baseEnv });

  const providerPreset =
    (typeof providerOverride === 'string' && providerOverride.trim())
    || env.LM_EVAL_PROVIDER
    || DEFAULT_LIVE_PROVIDER;

  const isOfficialDeepSeek = providerPreset === 'deepseek';

  const baseUrl =
    (typeof baseUrlOverride === 'string' && baseUrlOverride.trim())
    || (isOfficialDeepSeek ? env.LM_EVAL_DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1' : null)
    || env.LM_EVAL_BASE_URL
    || DEFAULT_LIVE_BASE_URL;

  const model =
    (typeof modelOverride === 'string' && modelOverride.trim())
    || (isOfficialDeepSeek ? env.LM_EVAL_DEEPSEEK_MODEL || 'deepseek-chat' : null)
    || env.LM_EVAL_MODEL
    || DEFAULT_LIVE_MODEL;

  const apiKey =
    (isOfficialDeepSeek ? env.LM_EVAL_DEEPSEEK_API_KEY : null)
    || env.LM_EVAL_API_KEY
    || env.LM_EVAL_SILICONFLOW_API_KEY
    || env.LM_EVAL_DEEPSEEK_API_KEY
    || '';

  return {
    providerPreset,
    baseUrl,
    model,
    apiKey,
    hasApiKey: apiKey.length > 0,
    loadedFromLocalFile,
  };
};
