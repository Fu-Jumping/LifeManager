import type { AIModelReasoningEffort } from '../../types/ai';

export interface ReasoningEffortOption {
  value: AIModelReasoningEffort;
  label: string;
  description: string;
}

/** 思考强度固定四档；default 不发送参数（跟随服务商默认），其余映射 reasoning_effort。 */
export const REASONING_EFFORT_OPTIONS: ReasoningEffortOption[] = [
  { value: 'default', label: '默认', description: '跟随模型默认思考行为' },
  { value: 'low', label: '低', description: '更快响应，少量思考' },
  { value: 'medium', label: '中', description: '平衡质量与速度' },
  { value: 'high', label: '高', description: '深度推理，响应更慢' },
];
