export const SLEEP_TAGS = [
  // Negative Factors
  { label: '☕ 咖啡因', value: 'caffeine', type: 'negative' },
  { label: '📱 睡前屏幕', value: 'late_screen', type: 'negative' },
  { label: '🍷 酒精', value: 'alcohol', type: 'negative' },
  { label: '😰 压力', value: 'stress', type: 'negative' },
  { label: '🍽️ 宵夜', value: 'late_snack', type: 'negative' },
  { label: '🔊 噪音', value: 'noise', type: 'negative' },
  { label: '💡 光线干扰', value: 'light', type: 'negative' },
  { label: '🌡️ 温度不适', value: 'temperature', type: 'negative' },
  { label: '🤕 身体疼痛', value: 'pain', type: 'negative' },
  { label: '🧠 焦虑/思虑', value: 'anxiety', type: 'negative' },

  // Positive Factors
  { label: '🧘 冥想', value: 'meditation', type: 'positive' },
  { label: '📖 阅读', value: 'reading', type: 'positive' },
  { label: '🏃 运动', value: 'exercise', type: 'positive' },
  { label: '🚿 热水澡', value: 'hot_bath', type: 'positive' },
  { label: '🎵 白噪音', value: 'white_noise', type: 'positive' },
  { label: '💊 褪黑素/补剂', value: 'supplements', type: 'positive' },
  { label: '🌬️ 呼吸练习', value: 'breathing', type: 'positive' },
  { label: '🌑 黑暗环境', value: 'dark_room', type: 'positive' },
  { label: '🎧 耳塞/眼罩', value: 'earplugs_mask', type: 'positive' },
  { label: '🧴 香薰', value: 'aromatherapy', type: 'positive' },
];

export const QUALITY_OPTIONS = [
  { value: 1, label: '极差', emoji: '😫', desc: '整夜辗转反侧' },
  { value: 2, label: '较差', emoji: '😐', desc: '醒来依然疲惫' },
  { value: 3, label: '一般', emoji: '🙂', desc: '勉强恢复精力' },
  { value: 4, label: '不错', emoji: '😊', desc: '精神饱满' },
  { value: 5, label: '完美', emoji: '🤩', desc: '充满活力' },
];

export const WAKE_ENERGY_OPTIONS = [
  { value: 1, label: '昏沉', emoji: '🥱' },
  { value: 2, label: '偏低', emoji: '😪' },
  { value: 3, label: '一般', emoji: '🙂' },
  { value: 4, label: '不错', emoji: '😊' },
  { value: 5, label: '充沛', emoji: '🤩' },
];
