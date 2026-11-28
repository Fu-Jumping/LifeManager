import type { AIActionExecution, AIActionProposal } from '../../types/ai';

/**
 * 回合事务收口（阶段 1，根治 H1）：编排器的可选持久化出口。
 *
 * 问题回顾：自动执行在回合内直接写业务库，而「做了什么、怎么撤销」的执行记录
 * 要等整回合结束由页面分五步补记——中途失败或崩溃时改动已生效、凭据丢失。
 * turnSink 让每条执行/提案在产生瞬间即落库（执行记录最先落盘）；落库失败不
 * 抛穿业务链，转 pending 队列供可见反馈与重试（控制器失败分型合同）。
 *
 * 评测合同：run-eval.mjs 直调默认实例 runAIChatTurn、永不装配 turnSink——
 * 本模块的保障只由单测承担（见 turnSink.test.ts），评测门禁买不到覆盖。
 */
export interface AITurnSinkTarget {
  saveExecution(execution: AIActionExecution): Promise<unknown>;
  saveProposals(proposals: AIActionProposal[]): Promise<unknown>;
}

export interface AITurnSinkFailure {
  stage: 'execution' | 'proposal';
  item: AIActionExecution | AIActionProposal;
  message: string;
}

export interface AITurnSink {
  recordExecution(execution: AIActionExecution): Promise<void>;
  recordProposal(proposal: AIActionProposal): Promise<void>;
  /** 产生即落库失败清单（供收尾反馈与重试入口消费）。 */
  getFailures(): AITurnSinkFailure[];
  /** 重试全部失败项；重试成功的项从清单移除。失败仍保留，可再次重试。 */
  retry(): Promise<AITurnSinkFailure[]>;
}

const isSameItem = (
  a: AIActionExecution | AIActionProposal,
  b: AIActionExecution | AIActionProposal,
): boolean => a.id === b.id && (a as AIActionProposal).sessionId === (b as AIActionProposal).sessionId;

export const createAITurnSink = (target: AITurnSinkTarget): AITurnSink => {
  const failures: AITurnSinkFailure[] = [];

  const removeFailure = (
    stage: AITurnSinkFailure['stage'],
    item: AIActionExecution | AIActionProposal,
  ): void => {
    for (let index = failures.length - 1; index >= 0; index -= 1) {
      if (failures[index].stage === stage && isSameItem(failures[index].item, item)) {
        failures.splice(index, 1);
      }
    }
  };

  const record = async (
    stage: AITurnSinkFailure['stage'],
    write: () => Promise<unknown>,
    item: AIActionExecution | AIActionProposal,
  ): Promise<void> => {
    try {
      await write();
      // 成功后移除同 item 的历史失败记录（重试成功的收口）。
      removeFailure(stage, item);
    } catch (error) {
      // 失败前先去重：重试再失败不产生重复条目，保持「一项一失败」。
      removeFailure(stage, item);
      failures.push({
        stage,
        item,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return {
    recordExecution: async (execution) => {
      await record('execution', () => target.saveExecution(execution), execution);
    },
    recordProposal: async (proposal) => {
      await record('proposal', () => target.saveProposals([proposal]), proposal);
    },
    getFailures: () => [...failures],
    retry: async () => {
      const pending = [...failures];
      for (const failure of pending) {
        if (failure.stage === 'execution') {
          await record('execution', () => target.saveExecution(failure.item as AIActionExecution), failure.item);
        } else {
          await record('proposal', () => target.saveProposals([failure.item as AIActionProposal]), failure.item);
        }
      }
      return [...failures];
    },
  };
};
