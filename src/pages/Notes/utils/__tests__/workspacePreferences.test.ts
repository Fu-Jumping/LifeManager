import { beforeEach, describe, expect, it } from 'vitest';
import {
  SHARED_WORKSPACE_KEYS,
  WORKSPACE_CENTER_MIN_WIDTH,
  WORKSPACE_OUTLINE_WIDTH,
  WORKSPACE_SIDEBAR_DEFAULT_WIDTH,
  WORKSPACE_SIDEBAR_MAX_WIDTH,
  WORKSPACE_SIDEBAR_MIN_WIDTH,
  computeEffectiveWorkspaceSidebarMaxWidth,
  findMatchingLeafPath,
  readLastActiveFile,
  readSharedFontFamily,
  readSharedFontSize,
  readSharedOutlineOpen,
  readSharedSidebarCollapsed,
  readSharedSidebarWidth,
  writeLastActiveFile,
  writeSharedFontFamily,
  writeSharedFontSize,
  writeSharedOutlineOpen,
  writeSharedSidebarCollapsed,
  writeSharedSidebarWidth,
} from '../workspacePreferences';

describe('workspacePreferences', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('migrates legacy sidebar width & clamps to 248-420px', () => {
    expect(readSharedSidebarWidth()).toBe(WORKSPACE_SIDEBAR_DEFAULT_WIDTH);

    localStorage.setItem('journalSidebarWidth', '520');
    expect(readSharedSidebarWidth()).toBe(WORKSPACE_SIDEBAR_MAX_WIDTH);
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.sidebarWidth)).toBe(String(WORKSPACE_SIDEBAR_MAX_WIDTH));

    localStorage.clear();
    localStorage.setItem('notesSidebarWidth', '180');
    expect(readSharedSidebarWidth()).toBe(WORKSPACE_SIDEBAR_MIN_WIDTH);
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.sidebarWidth)).toBe(String(WORKSPACE_SIDEBAR_MIN_WIDTH));
  });

  it('shares sidebar collapsed, outline, fontFamily, and fontSize across modes and migrates legacy keys', () => {
    localStorage.setItem('notesSidebarCollapsed', 'true');
    localStorage.setItem('journalOutlineOpen', 'true');
    localStorage.setItem('journalFontFamily', 'serif');
    localStorage.setItem('notesFontSize', 'lg');

    expect(readSharedSidebarCollapsed()).toBe(true);
    expect(readSharedOutlineOpen()).toBe(true);
    expect(readSharedFontFamily()).toBe('serif');
    expect(readSharedFontSize()).toBe('lg');

    writeSharedSidebarWidth(332);
    writeSharedSidebarCollapsed(false);
    writeSharedOutlineOpen(false);
    writeSharedFontFamily('sans');
    writeSharedFontSize('sm');

    expect(readSharedSidebarWidth()).toBe(332);
    expect(readSharedSidebarCollapsed()).toBe(false);
    expect(readSharedOutlineOpen()).toBe(false);
    expect(readSharedFontFamily()).toBe('sans');
    expect(readSharedFontSize()).toBe('sm');
  });

  it('tracks separate last active file paths for notes and journals and matches safely against tree', () => {
    writeLastActiveFile('notes', 'C:\\vault\\notes\\plan.md');
    writeLastActiveFile('journals', 'C:\\vault\\journal\\2026-12-05.md');

    expect(readLastActiveFile('notes')).toBe('C:\\vault\\notes\\plan.md');
    expect(readLastActiveFile('journals')).toBe('C:\\vault\\journal\\2026-12-05.md');

    const tree = [
      {
        title: 'notes',
        key: 'C:\\vault\\notes',
        isLeaf: false,
        type: 'directory' as const,
        children: [
          { title: 'plan.md', key: 'C:\\vault\\notes\\plan.md', isLeaf: true, type: 'file' as const },
        ],
      },
    ];

    expect(findMatchingLeafPath(tree, readLastActiveFile('notes'))).toBe('C:\\vault\\notes\\plan.md');
    expect(findMatchingLeafPath(tree, 'C:\\vault\\notes\\missing.md')).toBeNull();

    writeLastActiveFile('notes', null);
    expect(readLastActiveFile('notes')).toBeNull();
    expect(readLastActiveFile('journals')).toBe('C:\\vault\\journal\\2026-12-05.md');
  });

  it('dynamically clamps sidebar max width to protect the center editor in 3-column mode', () => {
    expect(computeEffectiveWorkspaceSidebarMaxWidth(0, true)).toBe(WORKSPACE_SIDEBAR_MAX_WIDTH);
    expect(computeEffectiveWorkspaceSidebarMaxWidth(1060, true)).toBe(
      1060 - WORKSPACE_OUTLINE_WIDTH - WORKSPACE_CENTER_MIN_WIDTH,
    );
    expect(computeEffectiveWorkspaceSidebarMaxWidth(1060, false)).toBe(WORKSPACE_SIDEBAR_MAX_WIDTH);
    expect(computeEffectiveWorkspaceSidebarMaxWidth(880, true)).toBe(WORKSPACE_SIDEBAR_MIN_WIDTH);
    expect(computeEffectiveWorkspaceSidebarMaxWidth(1600, true)).toBe(WORKSPACE_SIDEBAR_MAX_WIDTH);
  });
});
