import { describe, expect, it } from 'vitest';
import { getFocusTimerProgress } from './focusTimerProgress';

describe('getFocusTimerProgress', () => {
  it('静止态语义（原型 30386-30395）：正计时 0 细轨线，倒计时/番茄钟满环主题色', () => {
    expect(getFocusTimerProgress({
      mode: 'stopwatch',
      hasStarted: false,
      initialTimeSeconds: 0,
      timeSeconds: 0,
    })).toBe(0);

    expect(getFocusTimerProgress({
      mode: 'custom',
      hasStarted: false,
      initialTimeSeconds: 1500,
      timeSeconds: 1500,
    })).toBe(1);

    expect(getFocusTimerProgress({
      mode: 'pomodoro',
      hasStarted: false,
      initialTimeSeconds: 1500,
      timeSeconds: 1500,
    })).toBe(1);
  });

  it('倒计时满环递减：进度 = 剩余 / 总时长（原型 30393-30395）', () => {
    // 开始时满环
    expect(getFocusTimerProgress({
      mode: 'custom',
      hasStarted: true,
      initialTimeSeconds: 600,
      timeSeconds: 600,
    })).toBe(1);

    // 随时间消空
    expect(getFocusTimerProgress({
      mode: 'custom',
      hasStarted: true,
      initialTimeSeconds: 600,
      timeSeconds: 300,
    })).toBe(0.5);

    expect(getFocusTimerProgress({
      mode: 'pomodoro',
      hasStarted: true,
      initialTimeSeconds: 300,
      timeSeconds: 0,
    })).toBe(0);
  });

  it('正计时运行中按小时循环推进（原型 30390：elapsed % 3600 / 3600）', () => {
    expect(getFocusTimerProgress({
      mode: 'stopwatch',
      hasStarted: true,
      initialTimeSeconds: 0,
      timeSeconds: 1800,
    })).toBeCloseTo(0.5, 5);

    expect(getFocusTimerProgress({
      mode: 'stopwatch',
      hasStarted: true,
      initialTimeSeconds: 0,
      timeSeconds: 3900,
    })).toBeCloseTo(3900 % 3600 / 3600, 5);
  });

  it('暂停时不推进：保持当前剩余对应的进度', () => {
    expect(getFocusTimerProgress({
      mode: 'stopwatch',
      hasStarted: true,
      initialTimeSeconds: 0,
      timeSeconds: 0,
    })).toBe(0);

    expect(getFocusTimerProgress({
      mode: 'custom',
      hasStarted: true,
      initialTimeSeconds: 600,
      timeSeconds: 450,
    })).toBeCloseTo(0.75, 5);
  });

  it('已完成态（completed）无论何种模式均返回满环进度 1，避免显示为空环', () => {
    expect(getFocusTimerProgress({
      mode: 'pomodoro',
      hasStarted: false,
      initialTimeSeconds: 1500,
      timeSeconds: 0,
      status: 'completed',
    })).toBe(1);

    expect(getFocusTimerProgress({
      mode: 'custom',
      hasStarted: false,
      initialTimeSeconds: 900,
      timeSeconds: 0,
      status: 'completed',
    })).toBe(1);

    expect(getFocusTimerProgress({
      mode: 'stopwatch',
      hasStarted: false,
      initialTimeSeconds: 0,
      timeSeconds: 0,
      status: 'completed',
    })).toBe(1);
  });
});
