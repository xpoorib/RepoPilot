/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          50: '#f4f7fb',
          950: '#070b12',
          900: '#0b111c',
          850: '#0f1624',
          800: '#131c2c',
          750: '#182234',
          700: '#1e2a3d',
          600: '#2a3a52',
          500: '#3b4f6d',
          400: '#5b7192',
          300: '#8798b3',
          200: '#b4c0d3',
          100: '#dbe3ee',
        },
        accent: {
          50: '#edfffb',
          100: '#c8fff3',
          200: '#91ffe9',
          300: '#4df5d9',
          400: '#1fdfc4',
          500: '#00c2a8',
          600: '#009c8a',
          700: '#067c6f',
          800: '#0b6159',
          900: '#0d504b',
        },
        signal: {
          critical: '#f43f5e',
          high: '#fb923c',
          medium: '#facc15',
          low: '#38bdf8',
          info: '#94a3b8',
          ok: '#34d399',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      fontSize: { '2xs': ['0.6875rem', { lineHeight: '1rem' }] },
      boxShadow: {
        panel: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 20px 60px -30px rgba(0,0,0,0.9)',
        glow: '0 0 0 1px rgba(31,223,196,0.35), 0 0 40px -12px rgba(31,223,196,0.35)',
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'fade-in': 'fadeIn 180ms ease-out',
        'slide-up': 'slideUp 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        'shimmer': 'shimmer 2.2s linear infinite',
      },
      keyframes: {
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
        slideUp: { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        shimmer: { from: { backgroundPosition: '-400px 0' }, to: { backgroundPosition: '400px 0' } },
      },
    },
  },
  plugins: [],
};
