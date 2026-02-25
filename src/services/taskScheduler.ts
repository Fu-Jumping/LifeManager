import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from './db';
import type { Task } from '../types';

export const checkRecurringTasks = async () => {
    console.log('Checking recurring tasks...');
    const dbData = await getDB();
    if (!dbData) return;
    
    const tasks = dbData.tasks;
    const recurringTasks = tasks.filter(t => t.dateMode === 'recurring' && t.recurringRule);
    
    if (recurringTasks.length === 0) return;

    const today = dayjs();
    // Check today and tomorrow
    const targets = [today, today.add(1, 'day')];
    
    const newTasks: Task[] = [];

    for (const ruleTask of recurringTasks) {
        if (!ruleTask.recurringRule) continue;
        
        for (const target of targets) {
            const targetStr = target.format('YYYY-MM-DD');
            
            // Check if already generated
            // We check matching parentTaskId and startDate
            const exists = tasks.find(t => t.parentTaskId === ruleTask.id && t.startDate === targetStr);
            if (exists) continue;
            
            // Check if newly generated in this batch
            const alreadyInBatch = newTasks.find(t => t.parentTaskId === ruleTask.id && t.startDate === targetStr);
            if (alreadyInBatch) continue;

            // Check rule match
            if (isMatch(ruleTask, target)) {
                console.log(`Generating recurring task instance for ${ruleTask.title} on ${targetStr}`);
                // Create instance
                const newTask: Task = {
                    ...ruleTask,
                    id: uuidv4(),
                    dateMode: 'single',
                    startDate: targetStr,
                    planDate: targetStr, // Compatibility
                    parentTaskId: ruleTask.id,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    status: 'todo',
                    timeSpent: 0,
                    isDailyPlan: target.isSame(today, 'day') // Auto add to daily plan if today
                };
                // Remove recursion from instance to avoid infinite loop if logic fails
                delete newTask.recurringRule; 
                
                newTasks.push(newTask);
            }
        }
    }
    
    if (newTasks.length > 0) {
        await updateDB('tasks', [...tasks, ...newTasks]);
        console.log(`Generated ${newTasks.length} recurring task instances.`);
    }
};

const isMatch = (task: Task, date: dayjs.Dayjs): boolean => {
    const { recurringRule, startDate } = task;
    if (!recurringRule || !startDate) return false;
    
    const start = dayjs(startDate);
    if (date.isBefore(start, 'day')) return false;
    
    if (recurringRule.until && date.isAfter(dayjs(recurringRule.until), 'day')) {
        return false;
    }
    
    if (recurringRule.frequency === 'daily') {
        const diffDays = date.diff(start, 'day');
        return diffDays % recurringRule.interval === 0;
    }
    
    if (recurringRule.frequency === 'weekly') {
        const diffWeeks = date.diff(start, 'week');
        if (diffWeeks % recurringRule.interval !== 0) return false;
        
        // If byDay is specified, check day of week (0-6, Sunday is 0)
        // Dayjs day() returns 0-6.
        if (recurringRule.byDay && recurringRule.byDay.length > 0) {
            return recurringRule.byDay.includes(date.day());
        }
        // If no byDay, match the same day of week as start date
        return date.day() === start.day();
    }
    
    if (recurringRule.frequency === 'monthly') {
        const diffMonths = date.diff(start, 'month');
        if (diffMonths % recurringRule.interval !== 0) return false;
        
        // Match day of month
        return date.date() === start.date();
    }
    
    if (recurringRule.frequency === 'yearly') {
        const diffYears = date.diff(start, 'year');
        if (diffYears % recurringRule.interval !== 0) return false;
        
        // Match month and date
        return date.month() === start.month() && date.date() === start.date();
    }
    
    return false;
};
