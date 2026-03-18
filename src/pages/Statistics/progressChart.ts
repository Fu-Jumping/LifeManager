import dayjs from 'dayjs';
import type { ProgressRecord, ProgressUnitType, Task } from '../../types';
import { isProjectTask } from '../../services/projectRules';

export function buildProjectProgressSeries(opts: {
  datesInView: string[];
  tasks: Task[];
  records: ProgressRecord[];
  unitType: ProgressUnitType;
}): { date: string; value: number }[] {
  const progressTaskIds = new Set(opts.tasks.filter((task) => isProjectTask(task)).map((task) => task.id));

  const map: Record<string, number> = {};
  opts.records.forEach((r) => {
    if (r.deletedAt) return;
    if (r.unitType !== opts.unitType) return;
    if (!progressTaskIds.has(r.taskId)) return;
    map[r.date] = (map[r.date] || 0) + r.delta;
  });

  return opts.datesInView.map((d) => ({
    date: dayjs(d).format('MM-DD'),
    value: map[d] || 0,
  }));
}
