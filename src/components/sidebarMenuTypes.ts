import type React from 'react';

export type SidebarMenuNavItem = {
  key: string;
  icon?: React.ReactNode;
  label: React.ReactNode;
};

export type SidebarDragResult = {
  source: { index: number };
  destination?: { index: number } | null;
};
