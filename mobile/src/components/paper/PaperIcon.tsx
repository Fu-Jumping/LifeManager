import React from 'react';
import { SvgXml } from 'react-native-svg';
import { FIGMA_ICON_REGISTRY } from '@/shared/desktopCore';
import { usePaperTheme } from '@/theme';

export type PaperIconName = keyof typeof FIGMA_ICON_REGISTRY;

export function buildPaperIconSvgXml(name: PaperIconName, color: string): string {
  const entry = FIGMA_ICON_REGISTRY[name];
  const inner = entry.inner.replace(/currentColor/g, color);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${entry.viewBox}" fill="none">${inner}</svg>`;
}

export interface PaperIconProps {
  name: PaperIconName;
  size?: number;
  color?: string;
  testID?: string;
}

export const PaperIcon: React.FC<PaperIconProps> = ({
  name,
  size = 20,
  color,
  testID,
}) => {
  const { tokens } = usePaperTheme();
  const resolvedColor = color ?? tokens.text;
  const xml = buildPaperIconSvgXml(name, resolvedColor);
  return <SvgXml xml={xml} width={size} height={size} testID={testID ?? `paper-icon-${name}`} />;
};
