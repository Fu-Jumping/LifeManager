import React from 'react';

/* 原型内联 SVG 集中保留（Batch B 先例，公共约定 §1.4）。
   每个图标标注原型行号；内容 1:1 照抄 docs/design/2026-11-29-decarding-prototype.html。
   FigmaIcon 注册表中已有同名语义图标时优先用 FigmaIcon；此处仅保留注册表缺失的原型专属小图标。 */

const svgProps = (testLabel: string) => ({
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: false,
  'data-proto-icon': testLabel,
});

/** 餐次小图标：早=太阳 / 午=日环 / 晚=月牙 / 加=四角星（原型 mealPeriodMeta 25879-25900）。 */
export const MealPeriodIcon: React.FC<{ period: '早' | '午' | '晚' | '加'; size?: number }> = ({
  period,
  size = 13,
}) => {
  const style = { inlineSize: size, blockSize: size, display: 'block' } as React.CSSProperties;
  if (period === '早') {
    return (
      <svg {...svgProps('meal-breakfast')} style={style}>
        <path d="M12 3v3M5.6 6.6l2.1 2.1M18.4 6.6l-2.1 2.1M3 15h18M7 15a5 5 0 0 1 10 0" />
      </svg>
    );
  }
  if (period === '午') {
    return (
      <svg {...svgProps('meal-lunch')} style={style}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  }
  if (period === '晚') {
    return (
      <svg {...svgProps('meal-dinner')} style={style}>
        <path d="M20 14.5A8 8 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z" />
      </svg>
    );
  }
  return (
    <svg {...svgProps('meal-snack')} style={style}>
      <path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z" />
    </svg>
  );
};

/** 常吃星形（原型 32089、32229：24 viewBox 五角星描边）。 */
export const ProtoStarIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg {...svgProps('star')} style={{ inlineSize: size, blockSize: size, display: 'block' }}>
    <path
      d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.9L12 3.5z"
      strokeWidth={1.8}
      strokeLinejoin="round"
    />
  </svg>
);

/** 录入条餐叉勺（原型 32086：96 viewBox 线性餐叉）。 */
export const ProtoUtensilIcon: React.FC<{ size?: number }> = ({ size = 18 }) => (
  <svg
    viewBox="0 0 96 96"
    aria-hidden="true"
    focusable={false}
    data-proto-icon="composer-utensil"
    style={{ inlineSize: size, blockSize: size, display: 'block' }}
  >
    <path d="M30 12V42M42 12V42M30 42C30 49 42 49 42 42M36 42V84" strokeWidth={6} strokeLinecap="round" fill="none" stroke="currentColor" />
    <path d="M64 84V12C72 19 76 30 76 43C76 53 71 60 64 63" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" fill="none" stroke="currentColor" />
  </svg>
);

/** 统计跳转小柱状图（原型 32257：24 viewBox 柱状描边）。 */
export const ProtoChartBarsIcon: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg {...svgProps('stat-bars')} style={{ inlineSize: size, blockSize: size, display: 'block' }} strokeWidth={1.8}>
    <path d="M4 19h16M7 16V9m5 7V5m5 11v-4" />
  </svg>
);

/** 睡眠手柄内白色月亮（原型 32775）。 */
export const ProtoMoonSolidIcon: React.FC<{ size?: number }> = ({ size = 11 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable={false} data-proto-icon="moon-solid">
    <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" fill="#fff" />
  </svg>
);

/** 睡眠手柄内白色太阳（原型 32776）。 */
export const ProtoSunSolidIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable={false} data-proto-icon="sun-solid">
    <circle cx="12" cy="12" r="4.5" fill="#fff" />
    <path
      d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"
      stroke="#fff"
      strokeWidth={2}
      strokeLinecap="round"
    />
  </svg>
);
