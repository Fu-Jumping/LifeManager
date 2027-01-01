import React from 'react';

export const SvgXml: React.FC<{
  xml: string;
  width?: number | string;
  height?: number | string;
  testID?: string;
}> = ({ xml, width, height, testID }) =>
  React.createElement('span', {
    'data-testid': testID ?? 'svg-xml',
    'data-width': String(width ?? ''),
    'data-height': String(height ?? ''),
    'data-has-xml': xml.includes('<svg') ? 'true' : 'false',
  });

export const Svg: React.FC<{ children?: React.ReactNode; width?: number; height?: number; viewBox?: string }> = ({
  children,
  width,
  height,
  viewBox,
}) => React.createElement('svg', { width, height, viewBox }, children);

export const Path: React.FC<Record<string, unknown>> = (props) => React.createElement('path', props);
export const Circle: React.FC<Record<string, unknown>> = (props) => React.createElement('circle', props);
export const Rect: React.FC<Record<string, unknown>> = (props) => React.createElement('rect', props);
export const Line: React.FC<Record<string, unknown>> = (props) => React.createElement('line', props);
export const Polyline: React.FC<Record<string, unknown>> = (props) => React.createElement('polyline', props);
export const G: React.FC<Record<string, unknown>> = (props) => React.createElement('g', props);
export const SvgText: React.FC<Record<string, unknown>> = (props) => React.createElement('text', props);
export { SvgText as Text };
