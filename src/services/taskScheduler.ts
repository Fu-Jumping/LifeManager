import { v4 as uuidv4 } from 'uuid';
import { getDB } from './db';
import { saveTasks } from '../commands/tasks';
import { matchesRecurringTaskOnDate } from './recurringTasks';
import { normalizeDayStartHour, resolveLogicalDate } from '../utils/logicalDate';
import type { Task } from '../types';

export const checkRecurringTasks = async () => {
    try {
        const dbData = await getDB();
        if (!dbData) return;

        const tasks = dbData.tasks ?? [];
        const recurringTasks = tasks.filter(
            (t) => !t.deletedAt && !t.archived && t.dateMode === 'recurring' && t.recurringRule,
        );

        if (recurringTasks.length === 0) return;

        const dayStartHour = normalizeDayStartHour(dbData.settings?.schedule?.dayStartHour);
        const startOfWeek: 0 | 1 = dbData.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
        const today = resolveLogicalDate(undefined, dayStartHour);
        const targets = [today, today.add(1, 'day')];

        const newTasks: Task[] = [];

        for (const ruleTask of recurringTasks) {
            if (!ruleTask.recurringRule) continue;

            for (const target of targets) {
                const targetStr = target.format('YYYY-MM-DD');

                const exists = tasks.find((t) => !t.deletedAt && t.parentTaskId === ruleTask.id && t.startDate === targetStr);
                if (exists) continue;

                const alreadyInBatch = newTasks.find((t) => t.parentTaskId === ruleTask.id && t.startDate === targetStr);
                if (alreadyInBatch) continue;

                if (matchesRecurringTaskOnDate(ruleTask, targetStr, { startOfWeek })) {
                    const newTask: Task = {
                        ...ruleTask,
                        id: uuidv4(),
                        dateMode: 'single',
                        startDate: targetStr,
                        planDate: targetStr,
                        parentTaskId: ruleTask.id,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                        status: 'todo',
                        timeSpent: 0,
                        isDailyPlan: target.isSame(today, 'day')
                    };
                    delete newTask.recurringRule;

                    newTasks.push(newTask);
                }
            }
        }

        if (newTasks.length > 0) {
            await saveTasks(newTasks);
        }
    } catch (e) {
        console.error('checkRecurringTasks failed', e);
    }
};
