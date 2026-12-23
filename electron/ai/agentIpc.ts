import * as electron from 'electron';
import type {
  AgentRefreshPendingInput,
  AgentRejectInput,
  AgentResumeInput,
  AgentRunInput,
  AgentUndoInput,
} from '../../src/types/aiAgent';
import {
  createAIAgentService,
  type AIAgentService,
  type CreateAIAgentServiceDeps,
} from './agentRuntimeService';

export {
  createAIAgentService,
  type AIAgentService,
  type CreateAIAgentServiceDeps,
} from './agentRuntimeService';

const { ipcMain } = electron;

export const AI_AGENT_IPC_CHANNELS = {
  run: 'ai:agent-run',
  resume: 'ai:agent-resume',
  reject: 'ai:agent-reject',
  refreshPending: 'ai:agent-refresh-pending',
  listPending: 'ai:agent-pending-list',
  undo: 'ai:agent-undo',
} as const;

export type ExternalWriteLeaseGuard = (channel: string) => void;

let activeAgentService: AIAgentService | null = null;
let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

export const getSharedAIAgentService = (): AIAgentService | null => activeAgentService;

export const setupAIAgent = (deps?: CreateAIAgentServiceDeps): AIAgentService => {
  activeAgentService = createAIAgentService(deps);

  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.run);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.resume);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.reject);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.refreshPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.listPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.undo);

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.run, (_event, input: AgentRunInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.run);
    return activeAgentService!.run(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.resume, (_event, input: AgentResumeInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.resume);
    return activeAgentService!.resume(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.reject, (_event, input: AgentRejectInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.reject);
    return activeAgentService!.reject(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.refreshPending, (_event, input: AgentRefreshPendingInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.refreshPending);
    return activeAgentService!.refreshPending(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.listPending, (_event, sessionId?: string) =>
    activeAgentService!.listPending(sessionId));

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.undo, (_event, input: AgentUndoInput) => {
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.undo);
    return activeAgentService!.undo(input);
  });

  return activeAgentService;
};
