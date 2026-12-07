import React from 'react';

/**
 * 原型内联 SVG 常量（决策 F-8：注册表无同名图标，沿用原型整段内联，不新增手写图标库）。
 * 每条注明原型行号；viewBox 与描边参数与原型逐字一致（JSX 内使用 camelCase 属性名）。
 */

const I_SVG_PROPS = {
  className: 'i',
  viewBox: '0 0 96 96',
  'aria-hidden': true,
  focusable: 'false',
} as const;

/* 有声喇叭（原型 24180 有声形态） */
export const FocusIconSpeakerOn: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M70 27.2109C77.1736 31.3607 82 39.1166 82 48C82 56.8832 77.1733 64.6383 70 68.7881" strokeWidth="5.5" strokeLinecap="round" stroke="currentColor" fill="none" />
    <path d="M62 36.5098C65.6269 39.0397 68 43.2426 68 48C68 52.7572 65.6266 56.9593 62 59.4893" strokeWidth="5.5" strokeLinecap="round" stroke="currentColor" fill="none" />
    <path d="M31.7426 61.7029L43.0993 70.1343C45.7769 72.1222 47.1157 73.1162 48.238 73.0269C49.0187 72.9647 49.744 72.5998 50.2592 72.0101C51 71.1622 51 69.4948 51 66.1599V29.8401C51 26.5052 51 24.8378 50.2592 23.9899C49.744 23.4002 49.0187 23.0353 48.238 22.9731C47.1157 22.8838 45.7769 23.8778 43.0993 25.8657L31.7426 34.2971C31.2303 34.6775 30.9741 34.8677 30.6902 34.9983C30.4869 35.0918 30.2738 35.1622 30.0549 35.2083C29.7491 35.2727 29.4301 35.2727 28.7919 35.2727H19.95C18.1281 35.2727 17.2172 35.2727 16.5341 35.6552C16.0514 35.9256 15.6528 36.3241 15.3825 36.8069C15 37.4899 15 38.4008 15 40.2227V55.7773C15 57.5992 15 58.5101 15.3825 59.1931C15.6528 59.6759 16.0514 60.0744 16.5341 60.3448C17.2172 60.7273 18.1281 60.7273 19.95 60.7273H28.7919C29.4301 60.7273 29.7491 60.7273 30.0549 60.7917C30.2738 60.8378 30.4869 60.9082 30.6902 61.0017C30.9741 61.1323 31.2303 61.3225 31.7426 61.7029Z" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 静音喇叭（原型 24181 静音形态） */
export const FocusIconSpeakerOff: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M52 27.6C52 24.6 52 23.1 51.3 22.3C50.7 21.6 49.9 21.2 49 21.2C47.8 21.1 46.4 22 43.9 24L33.6 32.2C33 32.7 32.7 32.9 32.4 33.1C32.1 33.3 31.8 33.4 31.5 33.5C31.2 33.6 30.8 33.6 30.1 33.6H22.4C20.7 33.6 19.8 33.6 19.1 34C18.5 34.3 18 34.7 17.7 35.3C17.3 36 17.3 36.9 17.3 38.8V57.2C17.3 59.1 17.3 60 17.7 60.7C18 61.3 18.5 61.7 19.1 62C19.8 62.4 20.7 62.4 22.4 62.4H30.1C30.8 62.4 31.2 62.4 31.5 62.5C31.8 62.6 32.1 62.7 32.4 62.9C32.7 63.1 33 63.3 33.6 63.8L43.9 72C46.4 74 47.8 74.9 49 74.8C49.9 74.8 50.7 74.4 51.3 73.7C52 72.9 52 71.4 52 68.4V27.6Z" strokeWidth="6" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M64 37L82 59M82 37L64 59" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 播放方式：顺序（原型 24283） */
export const FocusIconPlaySequence: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M18 32H74L62 20M78 64H22L34 76" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 播放方式：单曲（原型 24284） */
export const FocusIconPlaySingle: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M22 44V34C22 26 28 20 36 20H72L60 10M74 52V62C74 70 68 76 60 76H24L36 86" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M48 38V58M43 43L48 38" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 播放方式：随机（原型 24285） */
export const FocusIconPlayShuffle: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M16 30H34L62 66H78M78 66L68 56M78 66L68 76M16 66H34L44 53M53 41L62 30H78M78 30L68 20M78 30L68 40" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 三点菜单（原型 24095） */
export const FocusIconDots: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <circle cx="24" cy="48" r="5.5" fill="currentColor" />
    <circle cx="48" cy="48" r="5.5" fill="currentColor" />
    <circle cx="72" cy="48" r="5.5" fill="currentColor" />
  </svg>
);

/* 「Aa」字形（原型 24189 显示设置钮） */
export const FocusIconAa: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M18 72L34 24L50 72M23 56H45" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M61 52C61 45 66 41 72 41C78 41 82 44 82 51V72M82 56C74 56 61 57 61 65C61 70 65 73 71 73C76 73 80 70 82 66" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 加号（补录钮 / 步进加号，原型 24112 / 24227） */
export const FocusIconPlusLine: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M15 48H81M48 15V81" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 减号（步进减号，原型 24225） */
export const FocusIconMinusLine: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M15 48H81" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 进入全屏：四角取景框（原型 24136，focus-immersive-enter） */
export const FocusIconImmersiveEnter: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M15 36V23.4C15 19 18.2 15.6 22.2 15.1C27.8 14.5 33 14 38 14" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
    <path d="M81 36V23.4C81 19 77.8 15.6 73.8 15.1C68.2 14.5 63 14 58 14" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
    <path d="M15 60V72.6C15 77 18.2 80.4 22.2 80.9C27.8 81.5 33 82 38 82" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
    <path d="M81 60V72.6C81 77 77.8 80.4 73.8 80.9C68.2 81.5 63 82 58 82" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 全屏按钮退出态：四角向内收缩（原型 24137，focus-immersive-exit） */
export const FocusIconImmersiveExit: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M38 14C38 22.3 38 26.5 36.3 29.6C34.2 33.3 31.3 36 27.5 38.1C24.4 39.8 20.3 40 12 40" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M58 14C58 22.3 58 26.5 59.7 29.6C61.8 33.3 64.7 36 68.5 38.1C71.6 39.8 75.7 40 84 40" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M38 82C38 73.7 38 69.5 36.3 66.4C34.2 62.7 31.3 60 27.5 57.9C24.4 56.2 20.3 56 12 56" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M58 82C58 73.7 58 69.5 59.7 66.4C61.8 62.7 64.7 60 68.5 57.9C71.6 56.2 75.7 56 84 56" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);

/* 沉浸页右上「退出全屏」提示钮：四角向内收缩（原型 24194，focus-immersive-hint） */
export const FocusIconImmersiveExitHint: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg {...I_SVG_PROPS} {...props}>
    <path d="M38 13V25C38 32 32.5 38 25 38H13" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M58 13V25C58 32 63.5 38 71 38H83" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M38 83V71C38 64 32.5 58 25 58H13" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <path d="M58 83V71C58 64 63.5 58 71 58H83" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" />
  </svg>
);
