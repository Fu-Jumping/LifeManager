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
