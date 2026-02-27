import type { ThemeConfig } from 'antd';

export const themeConfig: ThemeConfig = {
  token: {
    colorPrimary: '#10B981', // Emerald 500
    borderRadius: 8,
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    colorBgContainer: '#ffffff',
    colorBgLayout: '#F0FDF4', // Emerald 50 - Very light green background
  },
  components: {
    Layout: {
      siderBg: '#064E3B', // Emerald 900
      triggerBg: '#065F46', // Emerald 800
    },
    Menu: {
      darkItemBg: '#064E3B', // Emerald 900
      darkItemSelectedBg: '#059669', // Emerald 600
      darkItemColor: '#D1FAE5', // Emerald 100
      darkItemSelectedColor: '#ffffff',
    },
  },
};
