/**
 * 项目陪跑页内轻提示（决策 P-6）：成功类反馈走原型 .pc-toast（右下 2.2s，role="status"），
 * 错误类保留 AntD message.error。容器与定时器在页面骨架（index.tsx）持有，
 * 三个子页通过本 context 触发。
 */
import { createContext, useContext } from 'react';

export interface ProjectCompanionToastOptions {
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs?: number;
}

export type ShowProjectCompanionToast = (
  message: string,
  options?: ProjectCompanionToastOptions,
) => void;

export const ProjectCompanionToastContext = createContext<ShowProjectCompanionToast>(() => {});

export const useProjectCompanionToast = (): ShowProjectCompanionToast => useContext(ProjectCompanionToastContext);

/** 顶栏「新建」按钮的跨层请求（原型 openPcModal(当前子页)，原型行 34146-34148）：
 *  顶栏在页面骨架层，新建弹窗在三个数据壳内，用页面级事件解耦。 */
export const PROJECT_COMPANION_CREATE_EVENT = 'lifemanager:project-companion-create';
