/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/client/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      colors: {
        canvas: '#f6f7f9',
        ink: '#1d1d1f',
        wa: { green: '#25d366', dark: '#075e54', bubble: '#dcf8c6', bg: '#ece5dd' },
      },
    },
  },
  plugins: [],
};
