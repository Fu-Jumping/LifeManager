import '../global.css';
import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PlatformAdapterProvider } from '@/contracts/MobilePlatformAdapter';
import { PaperThemeProvider, usePaperTheme } from '@/theme';

const RootNavigator: React.FC = () => {
  const { colorMode, tokens } = usePaperTheme();
  return (
    <>
      <StatusBar style={colorMode === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: tokens.bg },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="track-a/[screen]" />
        <Stack.Screen name="track-b/[screen]" />
      </Stack>
    </>
  );
};

/**
 * M0 冻结根布局壳：M1–M4 期间双轨只读，严禁修改。
 */
export default function RootLayout(): React.ReactElement {
  return (
    <SafeAreaProvider>
      <PaperThemeProvider>
        <PlatformAdapterProvider>
          <RootNavigator />
        </PlatformAdapterProvider>
      </PaperThemeProvider>
    </SafeAreaProvider>
  );
}
