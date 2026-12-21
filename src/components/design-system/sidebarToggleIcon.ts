import type { FigmaIconName } from '../../assets/figma-icons/iconRegistry';

export type SidebarToggleSide = 'left' | 'right';

export function getSidebarToggleIconName(
  expanded: boolean,
  side: SidebarToggleSide = 'left',
): FigmaIconName {
  if (side === 'right') {
    return expanded ? 'sidebar-right-filled' : 'sidebar-right';
  }
  return expanded ? 'sidebar-left-filled' : 'sidebar-left';
}
