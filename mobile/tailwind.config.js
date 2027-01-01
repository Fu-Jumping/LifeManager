/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,jsx,ts,tsx}',
    './src/**/*.{js,jsx,ts,tsx}',
  ],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        paper: {
          bg: '#FBF9F6',
          surface: '#FFFFFF',
          subtle: '#F6F3EE',
          ink: '#1B1C1A',
          accent: '#247D4A',
          darkBg: '#161513',
          darkSurface: '#1E1C1A',
          darkSubtle: '#252320',
          darkInk: '#ECEAE6',
          darkAccent: '#287E4B',
        },
      },
      borderRadius: {
        paper: '12px',
      },
    },
  },
  plugins: [],
};
