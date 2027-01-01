import React from 'react';
import { Tabs } from 'expo-router';
import { PaperIcon } from '@/components/paper';
import { usePaperTheme } from '@/theme';

/**
 * M0 冻结底部 5 标签导航壳：首页 / AI 助手 / 记录 / 专注 / 我的。
 * M1–M4 期间双轨只读，严禁修改。
 */
export default function TabsLayout(): React.ReactElement {
  const { tokens } = usePaperTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: tokens.accent,
        tabBarInactiveTintColor: tokens.textTertiary,
        tabBarStyle: {
          backgroundColor: tokens.surface,
          borderTopColor: tokens.line,
          borderTopWidth: 1,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '首页',
          tabBarIcon: ({ color, size }) => (
            <PaperIcon name="home" size={size} color={typeof color === 'string' ? color : undefined} />
          ),
        }}
      />
      <Tabs.Screen
        name="ai"
        options={{
          title: 'AI 助手',
          tabBarIcon: ({ color, size }) => (
            <PaperIcon name="sparkle" size={size} color={typeof color === 'string' ? color : undefined} />
          ),
        }}
      />
      <Tabs.Screen
        name="records"
        options={{
          title: '记录',
          tabBarIcon: ({ color, size }) => (
            <PaperIcon name="appstore" size={size} color={typeof color === 'string' ? color : undefined} />
          ),
        }}
      />
      <Tabs.Screen
        name="focus"
        options={{
          title: '专注',
          tabBarIcon: ({ color, size }) => (
            <PaperIcon name="timer" size={size} color={typeof color === 'string' ? color : undefined} />
          ),
        }}
      />
      <Tabs.Screen
        name="mine"
        options={{
          title: '我的',
          tabBarIcon: ({ color, size }) => (
            <PaperIcon name="user" size={size} color={typeof color === 'string' ? color : undefined} />
          ),
        }}
      />
    </Tabs>
  );
}
