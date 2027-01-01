import React from 'react';

export const mockRouter = {
  push: (_href: string | { pathname: string; params?: Record<string, string> }) => {},
  replace: (_href: string) => {},
  back: () => {},
  canGoBack: () => true,
};

export const useRouter = () => mockRouter;

export const useLocalSearchParams = <T extends Record<string, string | string[] | undefined>>() =>
  ({} as T);

export const Stack: React.FC<{ children?: React.ReactNode }> & {
  Screen: React.FC<Record<string, unknown>>;
} = Object.assign(
  ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  {
    Screen: () => null,
  },
);

export const Tabs: React.FC<{ children?: React.ReactNode }> & {
  Screen: React.FC<Record<string, unknown>>;
} = Object.assign(
  ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  {
    Screen: () => null,
  },
);
