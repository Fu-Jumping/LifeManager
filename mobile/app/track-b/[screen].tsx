import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { TrackBSubScreen } from '@/tracks/trackB';

export default function TrackBSubRoute(): React.ReactElement {
  const { screen } = useLocalSearchParams<{ screen?: string | string[] }>();
  const resolved = Array.isArray(screen) ? screen[0] : screen ?? 'health';
  return <TrackBSubScreen screen={resolved} />;
}
