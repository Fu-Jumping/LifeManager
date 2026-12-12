export type AgentSkillCategory = 'capture' | 'planning' | 'analysis' | 'steward';

export type AgentSkillComposability = 'primary' | 'overlay';

export interface AgentSkillSummary {
  name: string;
  title?: string;
  category: AgentSkillCategory;
  composability: AgentSkillComposability;
  description: string;
  allowedTools?: string[];
  references: string[];
}

export interface AgentMiniChartSeries {
  key: string;
  label: string;
  color?: string;
  unit?: string;
}

export interface AgentMiniChartSpec {
  title: string;
  subtitle?: string;
  kind: 'line' | 'bar';
  xKey: string;
  sampleDays?: number;
  series: AgentMiniChartSeries[];
  data: Array<Record<string, string | number | null>>;
}

export type AgentWorkbenchTriageDomain =
  | 'task'
  | 'diet'
  | 'water'
  | 'sleep'
  | 'habit'
  | 'journal'
  | 'memory';

export interface AgentWorkbenchTriageItem {
  id: string;
  domain: AgentWorkbenchTriageDomain;
  title: string;
  detail?: string;
  date?: string;
  selected: boolean;
}

export interface AgentWorkbenchScheduleSlot {
  id: string;
  taskId?: string;
  title: string;
  planDate: string;
  startTime?: string;
  endTime?: string;
  estimatedMinutes?: number;
  note?: string;
}

export type AgentWorkbenchArtifact =
  | {
      kind: 'note-draft';
      id: string;
      title: string;
      relativePath?: string;
      content: string;
      targetHeading?: string;
    }
  | {
      kind: 'brain-dump-triage';
      id: string;
      title: string;
      summary?: string;
      items: AgentWorkbenchTriageItem[];
    }
  | {
      kind: 'energy-schedule';
      id: string;
      title: string;
      dateRangeLabel?: string;
      slots: AgentWorkbenchScheduleSlot[];
    }
  | {
      kind: 'pattern-chart';
      id: string;
      title: string;
      conclusion?: string;
      chart: AgentMiniChartSpec;
    }
  | {
      kind: 'source-comparison';
      id: string;
      title: string;
      leftLabel: string;
      leftContent: string;
      rightLabel: string;
      rightContent: string;
    };

export interface AgentWorkbenchStateSnapshot {
  artifact: AgentWorkbenchArtifact | null;
  revision: number;
  updatedAt: string;
  dirtyByUser: boolean;
}

export interface AgentWorkbenchStateDelta {
  revision: number;
  artifactId: string;
  kind: AgentWorkbenchArtifact['kind'];
  changes: Record<string, unknown>;
  summary: string;
  updatedAt: string;
}
