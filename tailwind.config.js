/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/client/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Figtree', '"Noto Sans Tamil"', '"Noto Sans Kannada"', 'system-ui', 'sans-serif'],
        serif: ['"EB Garamond"', '"Noto Serif Tamil"', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        cream: '#FFF6E5',
        paper: '#FFFDF8',
        ink: '#211A16',
        muted: '#8C8073',
        line: '#EADFCC',
        marigold: { DEFAULT: '#F4A62A', soft: '#FCE7BF' },
        terracotta: '#E2603A',
        voice: { DEFAULT: '#EEDCFF', ink: '#6E4A9E' },
        leaf: '#1F6B54',
        'chat-bg': '#F5ECDD',
        sheet: '#F2E8D6',
        board: '#F7EEDD',
        flag: { DEFAULT: '#FBE3D9', line: '#F3C3B0' },
      },
      borderWidth: { 1.5: '1.5px' },
    },
  },
  plugins: [],
};
