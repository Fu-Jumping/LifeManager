import type { AgentEmotionLevel } from '../../../src/types/aiAgent';
import type {
  AgentSkillCategory,
  AgentSkillComposability,
  AgentSkillSummary,
} from '../../../src/types/aiWorkbench';

export type {
  AgentEmotionLevel,
  AgentSkillCategory,
  AgentSkillComposability,
  AgentSkillSummary,
};

export interface SkillFrontmatter {
  name: string;
  category: AgentSkillCategory;
  composability: AgentSkillComposability;
  description: string;
  allowedTools?: string[];
  forbidWithEmotion?: AgentEmotionLevel[];
  maxEmotionAllowed?: AgentEmotionLevel;
}

export interface ParsedSkillMarkdown {
  frontmatter: SkillFrontmatter;
  summary: AgentSkillSummary;
  body: string;
}

export interface LoadedSkillRecord {
  summary: AgentSkillSummary;
  body: string;
  skillDir: string;
  forbidWithEmotion: AgentEmotionLevel[];
  maxEmotionAllowed?: AgentEmotionLevel;
}

export interface SkillCatalog {
  rootDir: string;
  skills: readonly LoadedSkillRecord[];
  byName: ReadonlyMap<string, LoadedSkillRecord>;
}

export interface RunSkillState {
  activePrimary: string | null;
  activeOverlays: string[];
  loadedHistory: string[];
  effectiveAllowedTools: ReadonlySet<string> | null;
  emotionLevel?: AgentEmotionLevel;
}

export interface ActivateSkillOptions {
  emotionLevel?: AgentEmotionLevel;
  requestedName?: string;
}

export type SkillActivationErrorCode =
  | 'composability_conflict'
  | 'emotion_blocked';

export type SkillActivationResult =
  | {
      ok: true;
      alreadyActive: boolean;
      state: RunSkillState;
      effectiveAllowedTools: string[] | null;
    }
  | {
      ok: false;
      code: SkillActivationErrorCode;
      message: string;
    };

export type ReadSkillReferenceResult =
  | {
      ok: true;
      skillName: string;
      fileName: string;
      resolvedPath: string;
      content: string;
    }
  | {
      ok: false;
      code: 'path_denied' | 'not_found';
      message: string;
    };
