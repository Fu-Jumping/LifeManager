import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { TrackASubScreen } from '@/tracks/trackA';

export default function TrackASubRoute(): React.ReactElement {
  const { screen } = useLocalSearchParams<{ screen?: string | string[] }>();
  const resolved = Array.isArray(screen) ? screen[0] : screen ?? 'memory-center';
  return <TrackASubScreen screen={resolved} />;
}
