export const REPO_ROOT: string;
export const TARGET_BRANCH: string;
export const ALLOWED_COMMIT_TYPES: Set<string>;
export const TRACK_WHITELISTS: Readonly<{
  A: readonly string[];
  B: readonly string[];
  M0: readonly string[];
  M8: readonly string[];
}>;

export function normalizeRepoPath(filePath: string): string;
export function isPathAllowedForTrack(track: 'A' | 'B' | 'M0' | 'M8', rawFilePath: string): boolean;
export function validateChangedFilesForTrack(
  track: 'A' | 'B' | 'M0' | 'M8',
  changedFiles: string[],
): { ok: boolean; allowed: string[]; forbidden: string[] };
export function formatCommitMessage(input: {
  type?: string;
  summary: string;
  details?: string[];
}): { subject: string; body: string };
export function parseGitPorcelainPaths(output: string): string[];
export function main(argv?: string[]): void;
