import type {
  AIAssistantContextEvidence,
  AIAssistantContextPack,
  AIAssistantCitation,
  AIAssistantRecallConfidence,
  AIAssistantRecallDominantSource,
  AIAssistantEntrySource,
  AIAssistantRecallResult,
  AIMemoryCard,
} from '../types/ai';
import type { DBData } from '../types';

const takeNonDeletedMemories = (cards: AIMemoryCard[]): AIMemoryCard[] =>
  cards.filter((card) => !card.deletedAt);

const tokenizeQuery = (value: string): string[] => {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const tokens = new Set<string>([normalized]);
  normalized
    .split(/[\s,.;:!?/\\|()[\]{}-]+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .forEach((item) => tokens.add(item));

  if (!normalized.includes(' ')) {
    for (let index = 0; index < normalized.length - 1; index += 1) {
      tokens.add(normalized.slice(index, index + 2));
    }
  }

  return [...tokens];
};

const parseSortableDate = (value?: string): number => {
  if (!value) {
    return 0;
  }

  const match = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return 0;
  }

  return Number(`${match[1]}${match[2]}${match[3]}`);
};

const getSourcePriority = (evidence: AIAssistantContextEvidence): number => {
  switch (evidence.sourceType) {
    case 'memory':
      return 80;
    case 'weeklyReview':
      return 70;
    case 'course':
      return 60;
    case 'task':
      return 50;
    case 'journal':
      return 40;
    case 'sleepRecord':
    case 'dietRecord':
    case 'waterRecord':
      return 30;
    case 'systemSummary':
      return 20;
    default:
      return 10;
  }
};

const scoreEvidence = (
  evidence: AIAssistantContextEvidence,
  normalizedQuery: string,
  queryTokens: string[],
): number => {
  const title = evidence.title.toLowerCase();
  const summary = evidence.summary.toLowerCase();
  const excerpt = evidence.excerpt?.toLowerCase() ?? '';
  const date = evidence.date?.toLowerCase() ?? '';

  let score = 0;
  if (normalizedQuery) {
    if (title.includes(normalizedQuery)) {
      score += 12;
    } else if (summary.includes(normalizedQuery) || excerpt.includes(normalizedQuery)) {
      score += 8;
    }
  }

  queryTokens.forEach((token) => {
    if (!token) {
      return;
    }

    const strongWeight = token.length >= 4 ? 5 : 2;
    if (title.includes(token)) {
      score += strongWeight + 3;
    }
    if (summary.includes(token)) {
      score += strongWeight;
    }
    if (excerpt.includes(token)) {
      score += token.length >= 4 ? 3 : 1;
    }
    if (date.includes(token)) {
      score += 2;
    }
  });

  return score;
};

const buildCitation = (evidence: AIAssistantContextEvidence): AIAssistantCitation => ({
  evidenceId: evidence.id,
  label: evidence.title,
  sourceType: evidence.sourceType,
  sourceId: evidence.sourceId,
  ...(evidence.date ? { date: evidence.date } : {}),
  ...(evidence.excerpt ? { excerpt: evidence.excerpt } : {}),
});

const getRecallConfidenceLabel = (
  confidence: AIAssistantRecallConfidence,
): string => {
  if (confidence === 'high') {
    return '高可信';
  }

  if (confidence === 'medium') {
    return '中可信';
  }

  return '低可信';
};

const getRecallDominantSourceLabel = (
  dominantSource: AIAssistantRecallDominantSource,
): string => {
  if (dominantSource === 'confirmed-memory') {
    return '已确认记忆';
  }

  if (dominantSource === 'history-only') {
    return '仅历史记录';
  }

  if (dominantSource === 'mixed') {
    return '已确认记忆 + 历史记录';
  }

  return '暂无依据';
};

const buildRecallSummary = (
  matchedEvidence: AIAssistantContextEvidence[],
  memoryEvidence: AIAssistantContextEvidence[],
  historyEvidence: AIAssistantContextEvidence[],
  citations: AIAssistantCitation[],
) => {
  const confirmedMemoryCount = memoryEvidence.length;
  const historyEvidenceCount = historyEvidence.length;
  const dominantSource: AIAssistantRecallDominantSource = matchedEvidence.length === 0
    ? 'none'
    : confirmedMemoryCount > 0 && historyEvidenceCount > 0
      ? 'mixed'
      : confirmedMemoryCount > 0
        ? 'confirmed-memory'
        : 'history-only';
  const confidence: AIAssistantRecallConfidence = dominantSource === 'mixed'
    ? 'high'
    : dominantSource === 'confirmed-memory'
      ? 'medium'
      : dominantSource === 'history-only'
        ? 'low'
        : 'low';

  const rationale = dominantSource === 'mixed'
    ? '以下回答同时参考了已确认记忆与历史记录；已确认记忆代表更稳定的长期事实，历史记录只作为补充推断。'
    : dominantSource === 'confirmed-memory'
      ? '以下回答主要依据已确认记忆，因此更接近你已经确认过的长期事实。'
      : dominantSource === 'history-only'
        ? '当前没有命中已确认记忆，以下回答仅基于历史记录推断。'
        : '当前没有命中可用于回答的已确认记忆或历史记录。';
  const boundaryHint = dominantSource === 'mixed'
    ? '可以把这次结果当作“已确认结论 + 历史补充”的组合回答；如果长期情况已经变化，仍应先更新记忆中心。'
    : dominantSource === 'confirmed-memory'
      ? '这次回答主要来自已确认记忆，可以优先作为稳定结论使用；如果你的习惯已经变化，应先修改对应记忆。'
      : dominantSource === 'history-only'
        ? '这次回答只是根据历史记录做的临时归纳，不应直接视为已确认的长期事实。'
        : '现在还没有足够依据形成可靠回看，需先补充相关记录或确认记忆。';

  return {
    confidence,
    confidenceLabel: getRecallConfidenceLabel(confidence),
    dominantSource,
    dominantSourceLabel: getRecallDominantSourceLabel(dominantSource),
    confirmedMemoryCount,
    historyEvidenceCount,
    citationCount: citations.length,
    rationale,
    boundaryHint,
  };
};

const buildRecallAnswer = (params: {
  matchedEvidence: AIAssistantContextEvidence[];
  memoryEvidence: AIAssistantContextEvidence[];
  historyEvidence: AIAssistantContextEvidence[];
  citations: AIAssistantCitation[];
  dominantSource: AIAssistantRecallDominantSource;
}): string => {
  if (params.matchedEvidence.length === 0) {
    return '没有足够依据：当前没有命中可用于回答的已确认记忆或历史记录。';
  }

  const top = params.matchedEvidence[0];
  const conclusion = `${top.title}：${top.summary}`;
  const supportLine = params.dominantSource === 'confirmed-memory'
    ? '这条结论主要来自已确认记忆。'
    : params.dominantSource === 'history-only'
      ? '这条结论仅基于历史记录推断。'
      : '这条结论由已确认记忆 + 历史记录共同支撑。';
  const layers = [
    params.memoryEvidence.length > 0
      ? `已确认记忆 ${params.memoryEvidence.slice(0, 2).map((item) => item.title).join('；')}`
      : null,
    params.historyEvidence.length > 0
      ? `历史记录 ${params.historyEvidence.slice(0, 3).map((item) => item.title).join('；')}`
      : null,
  ].filter(Boolean).join('；');
  const citationLine = params.citations.length > 0
    ? params.citations
      .slice(0, 3)
      .map((item, index) => `${index + 1}. ${item.label}`)
      .join('；')
    : '无';

  return [
    `结论：${conclusion}`,
    supportLine,
    `依据分层：${layers || '无'}`,
    `引用：${citationLine}`,
  ].join('\n');
};

export const buildAIAssistantContextPack = (
  snapshot: DBData,
  options: {
    source: AIAssistantEntrySource;
    activeDate?: string;
    memories?: AIMemoryCard[];
  },
): AIAssistantContextPack => {
  const allMemories = takeNonDeletedMemories(options.memories ?? snapshot.aiMemoryCards ?? []);
  const activeMemories = allMemories.filter((card) => card.status === 'active');
  const evidence: AIAssistantContextEvidence[] = [];
  const activeSemesters = snapshot.semesters.filter((semester) => !semester.deletedAt);
  const semesterNameById = new Map(
    activeSemesters.map((semester) => [semester.id, semester.name]),
  );

  activeMemories.forEach((card) => {
    evidence.push({
      id: `memory:${card.id}`,
      sourceType: 'memory',
      sourceId: card.id,
      title: card.title,
      summary: card.summary,
      ...(card.lastConfirmedAt ? { date: card.lastConfirmedAt.slice(0, 10) } : {}),
      ...(card.sourceRefs[0]?.excerpt ? { excerpt: card.sourceRefs[0].excerpt } : {}),
      memoryId: card.id,
    });
  });

  snapshot.tasks
    .filter((task) => !task.deletedAt)
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 12)
    .forEach((task) => {
      evidence.push({
        id: `task:${task.id}`,
        sourceType: 'task',
        sourceId: task.id,
        title: task.title,
        summary: [
          task.description,
          task.status,
          task.planDate ? `plan ${task.planDate}` : '',
        ].filter(Boolean).join(' | '),
        ...(task.planDate ? { date: task.planDate } : {}),
      });
    });

  Object.values(snapshot.journals)
    .slice()
    .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''))
    .slice(0, 10)
    .forEach((journal) => {
      if (journal.lifeLog?.trim()) {
        evidence.push({
          id: `journal:${journal.date}:lifeLog`,
          sourceType: 'journal',
          sourceId: `${journal.date}:lifeLog`,
          title: `${journal.date} life log`,
          summary: journal.lifeLog.trim(),
          date: journal.date,
          excerpt: journal.lifeLog.trim().slice(0, 200),
        });
      }

      if (journal.tomorrowPlan?.trim()) {
        evidence.push({
          id: `journal:${journal.date}:tomorrowPlan`,
          sourceType: 'journal',
          sourceId: `${journal.date}:tomorrowPlan`,
          title: `${journal.date} tomorrow plan`,
          summary: journal.tomorrowPlan.trim(),
          date: journal.date,
          excerpt: journal.tomorrowPlan.trim().slice(0, 200),
        });
      }
    });

  snapshot.weeklyReviews
    .filter((review) => !review.deletedAt)
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 6)
    .forEach((review) => {
      evidence.push({
        id: `weekly-review:${review.id}`,
        sourceType: 'weeklyReview',
        sourceId: review.id,
        title: `${review.startDate} ~ ${review.endDate} weekly review`,
        summary: [review.content, review.nextWeekPlan].filter(Boolean).join('\n\n'),
        date: review.endDate,
        excerpt: review.content.trim().slice(0, 200),
      });
    });

  snapshot.courses
    .filter((course) => !course.deletedAt)
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 10)
    .forEach((course) => {
      const scheduleSummary = course.schedule
        .slice(0, 3)
        .map((item) => [
          `weekday ${item.dayOfWeek}`,
          `${item.startTime}-${item.endTime}`,
          item.location ?? course.defaultLocation ?? '',
        ].filter(Boolean).join(' '))
        .join('; ');

      evidence.push({
        id: `course:${course.id}`,
        sourceType: 'course',
        sourceId: course.id,
        title: course.name,
        summary: [
          course.teacher ? `teacher ${course.teacher}` : '',
          course.defaultLocation ? `location ${course.defaultLocation}` : '',
          semesterNameById.get(course.semesterId)
            ? `semester ${semesterNameById.get(course.semesterId)}`
            : '',
          scheduleSummary,
        ].filter(Boolean).join(' | '),
        date: course.updatedAt.slice(0, 10),
        ...(course.defaultLocation
          ? { excerpt: `默认地点 ${course.defaultLocation}` }
          : {}),
      });
    });

  snapshot.sleepRecords
    .filter((record) => !record.deletedAt)
    .slice()
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 7)
    .forEach((record) => {
      evidence.push({
        id: `sleep:${record.id}`,
        sourceType: 'sleepRecord',
        sourceId: record.id,
        title: `${record.date} sleep`,
        summary: `${record.bedTime} - ${record.wakeTime}, ${record.duration} min, quality ${record.quality}`,
        date: record.date,
        ...(record.memo?.trim() ? { excerpt: record.memo.trim().slice(0, 200) } : {}),
      });
    });

  snapshot.dietRecords
    .filter((record) => !record.deletedAt)
    .slice()
    .sort((left, right) => `${right.date} ${right.time}`.localeCompare(`${left.date} ${left.time}`))
    .slice(0, 10)
    .forEach((record) => {
      evidence.push({
        id: `diet:${record.id}`,
        sourceType: 'dietRecord',
        sourceId: record.id,
        title: `${record.date} ${record.type}`,
        summary: record.name,
        date: record.date,
      });
    });

  snapshot.waterRecords
    .filter((record) => !record.deletedAt)
    .slice()
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 7)
    .forEach((record) => {
      evidence.push({
        id: `water:${record.id}`,
        sourceType: 'waterRecord',
        sourceId: record.id,
        title: `${record.date} water`,
        summary: `goal ${record.goal}, intake ${record.amount}`,
        date: record.date,
      });
    });

  const summaryParts = [
    `source=${options.source}`,
    options.activeDate ? `date=${options.activeDate}` : null,
    activeMemories.length > 0
      ? `active memories: ${activeMemories.map((item) => item.title).join('; ')}`
      : 'active memories: none',
    `recent evidence count: ${evidence.length}`,
  ].filter(Boolean);

  return {
    source: options.source,
    ...(options.activeDate ? { activeDate: options.activeDate } : {}),
    summary: summaryParts.join('\n'),
    activeMemories,
    evidence,
  };
};

export const searchAIAssistantContextPack = (
  pack: AIAssistantContextPack,
  query: string,
): AIAssistantRecallResult => {
  const normalizedQuery = query.trim();
  const queryTokens = tokenizeQuery(normalizedQuery);

  const matchedEvidence = pack.evidence
    .map((item) => ({
      ...item,
      score: scoreEvidence(item, normalizedQuery.toLowerCase(), queryTokens),
    }))
    .filter((item) => (item.score ?? 0) > 0)
    .sort((left, right) => {
      const scoreDiff = (right.score ?? 0) - (left.score ?? 0);
      if (scoreDiff !== 0) {
        return scoreDiff;
      }

      const priorityDiff = getSourcePriority(right) - getSourcePriority(left);
      if (priorityDiff !== 0) {
        return priorityDiff;
      }

      const recencyDiff = parseSortableDate(right.date) - parseSortableDate(left.date);
      if (recencyDiff !== 0) {
        return recencyDiff;
      }

      return left.title.localeCompare(right.title);
    })
    .slice(0, 5);

  const memoryEvidence = matchedEvidence.filter((item) => item.sourceType === 'memory');
  const historyEvidence = matchedEvidence.filter((item) => item.sourceType !== 'memory');
  const citations = matchedEvidence.map((item) => buildCitation(item));
  const summary = buildRecallSummary(
    matchedEvidence,
    memoryEvidence,
    historyEvidence,
    citations,
  );
  const answer = buildRecallAnswer({
    matchedEvidence,
    memoryEvidence,
    historyEvidence,
    citations,
    dominantSource: summary.dominantSource,
  });

  return {
    query: normalizedQuery,
    answer,
    summary,
    citations,
    matchedEvidence,
  };
};
