import type { AIChatPendingCandidateRef } from '../../types/ai';
import type { AIRouteId } from '../aiIntentRouting';

/**
 * 会话运行时数据接口（阶段 3 R3，报告 §3.2 第 2 层）。
 *
 * 全部字段可序列化：编排层未来迁主进程/服务端时只换宿主、不改数据合同。
 * 候选池（recentCandidates）已由 P4 落地为消费字段；lastIntent/contextClearedAt
 * 为 M5 多轮视野与 H2 水位的预留轨道（消费点在影子对拍期逐个点亮，不带脑切换）。
 */
export interface AITurnContext {
  /** 上一轮命中的路由 id（M5 最小多轮视野的输入侧）。 */
  lastIntent?: AIRouteId;
  /** 会话上下文水位（H2）：清空上下文时间戳，早于它的轮次不进模型上下文。 */
  contextClearedAt?: string | null;
  /** 会话级候选池（P4）：上一轮未确认候选。 */
  recentCandidates?: AIChatPendingCandidateRef[];
  /** 会话挂起澄清数量（生命周期在页面/controller 维护，供宿主迁移时的状态对账）。 */
  pendingClarificationCount?: number;
}

/** 回合结果的路由归属（runAIChatTurn 附加返回，供下一轮 deriveTurnContext 消费）。 */
export interface AITurnRouteTrace {
  routeId: AIRouteId;
}

/**
 * 纯函数构造器：从上一轮结果与会话状态推导下一轮的 turnContext。
 * 不做任何 IO；字段缺失视为未提供（旧数据/旧调用方兼容）。
 */
export const deriveTurnContext = (input: {
  previousRouteId?: AIRouteId;
  contextClearedAt?: string | null;
  recentCandidates?: AIChatPendingCandidateRef[];
  pendingClarificationCount?: number;
}): AITurnContext => ({
  ...(input.previousRouteId ? { lastIntent: input.previousRouteId } : {}),
  ...(input.contextClearedAt !== undefined ? { contextClearedAt: input.contextClearedAt } : {}),
  ...(input.recentCandidates?.length ? { recentCandidates: input.recentCandidates } : {}),
  ...(input.pendingClarificationCount !== undefined
    ? { pendingClarificationCount: input.pendingClarificationCount }
    : {}),
});
