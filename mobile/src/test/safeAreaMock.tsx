import React from 'react';

export const SafeAreaProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
  React.createElement('div', { 'data-testid': 'safe-area-provider' }, children);

export const SafeAreaView: React.FC<{ children?: React.ReactNode; testID?: string }> = ({
  children,
  testID,
}) => React.createElement('div', { 'data-testid': testID ?? 'safe-area-view' }, children);

export const useSafeAreaInsets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });
