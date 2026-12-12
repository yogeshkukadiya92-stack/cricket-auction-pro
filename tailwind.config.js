/** @type {import('tailwindcss').Config} */

// "Night match" palette: turf-black surfaces, chalk neutrals, floodlight lime.
const turquoise = {
  50: '#ECFBF7', 100: '#D2F6EC', 200: '#A8ECDB', 300: '#7BE0C8', 400: '#5AD3B8', 500: '#37BFA2',
  600: '#259B84', 700: '#1E7A69', 800: '#1A5F53', 900: '#164C43', 950: '#0B2C27',
};

const themed = (name, fallback) => {
  const rgb = fallback.match(/../g).map(channel => parseInt(channel, 16)).join(' ');
  return `rgb(var(--theme-${name}, ${rgb}) / <alpha-value>)`;
};
const shades = (name, colors) => Object.fromEntries(
  Object.entries(colors).map(([shade, hex]) => [shade, themed(`${name}-${shade}`, hex)]),
);
const line = themed('line', 'FFFFFF');

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        obsidian: shades('surface', {
          950: '070B08', 900: '0C120E', 850: '111914', 800: '18221B', 700: '243128',
        }),
        gold: {
          ...shades('accent', { 300: 'E6FF85', 400: 'D9FF4F', 500: 'C8F31D', 600: 'A3CC00' }),
          glow: 'rgba(200, 243, 29, 0.35)',
        },
        slate: shades('slate', {
          50: 'F6F6EE', 100: 'ECECE2', 200: 'DADBCE', 300: 'BDC0B2', 400: '9CA192', 500: '7F8578',
          600: '555C50', 700: '3A4238', 800: '252C26', 900: '161C17', 950: '0C110D',
        }),
        cyan: turquoise,
        blue: turquoise,
        indigo: turquoise,
        purple: turquoise,
        violet: turquoise,
        electric: {
          cyan: '#5AD3B8',
          blue: '#37BFA2',
          purple: '#7BE0C8',
        },
      },
      textColor: {
        white: themed('ink', 'FFFFFF'),
        gold: shades('accent-text', { 300: 'E6FF85', 400: 'D9FF4F', 500: 'C8F31D', 600: 'A3CC00' }),
        amber: shades('warning', { 100: 'FEF3C7', 200: 'FDE68A', 300: 'FCD34D', 400: 'FBBF24', 500: 'F59E0B' }),
        red: shades('danger', { 200: 'FECACA', 300: 'FCA5A5', 400: 'F87171' }),
        rose: shades('danger', { 300: 'FDA4AF', 400: 'FB7185' }),
        emerald: shades('success', { 200: 'A7F3D0', 300: '6EE7B7', 400: '34D399' }),
        sky: shades('info', { 300: '7DD3FC' }),
      },
      backgroundColor: {
        white: ({ opacityValue, opacityVariable }) => opacityVariable || opacityValue === '1'
          ? `rgb(255 255 255 / ${opacityValue || 1})`
          : `rgb(var(--theme-line, 255 255 255) / ${opacityValue || 1})`,
        slate: Object.fromEntries(
          Object.entries({ 700: '3A4238', 800: '252C26', 900: '161C17', 950: '0C110D' })
            .map(([shade, hex]) => [shade, themed(`slate-bg-${shade}`, hex)]),
        ),
        amber: shades('alert-surface', { 950: '451A03' }),
      },
      borderColor: { white: line },
      ringColor: { white: line },
      divideColor: { white: line },
      fontFamily: {
        sans: ['Anek Gujarati', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Anek Gujarati', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['Anek Gujarati', 'system-ui', '-apple-system', 'sans-serif'],
      },
      // A deliberately tight scale: size stays calm, width and colour carry hierarchy.
      fontSize: {
        xs: ['0.75rem', '1.05rem'],
        sm: ['0.875rem', '1.3rem'],
        base: ['0.9375rem', '1.45rem'],
        lg: ['1rem', '1.5rem'],
        xl: ['1.0625rem', '1.5rem'],
        '2xl': ['1.1875rem', '1.6rem'],
        '3xl': ['1.3125rem', '1.75rem'],
        '4xl': ['1.5rem', '1.95rem'],
        '5xl': ['1.6875rem', '2.15rem'],
        '6xl': ['2rem', '2.45rem'],
        '7xl': ['2.375rem', '2.85rem'],
        '8xl': ['2.75rem', '3.25rem'],
      },
      fontWeight: {
        bold: '600',
        extrabold: '600',
        black: '650',
      },
      borderRadius: {
        lg: '6px',
        xl: '8px',
        '2xl': '10px',
        '3xl': '14px',
      },
      boxShadow: {
        'glass': '0 12px 32px -12px rgba(0, 0, 0, 0.6)',
        'glow-gold': '0 0 0 1px rgba(200, 243, 29, 0.28)',
        'glow-cyan': '0 0 0 1px rgba(90, 211, 184, 0.25)',
        'glow-emerald': '0 0 0 1px rgba(16, 185, 129, 0.35)',
        'glow-team': '0 0 40px -8px var(--team-color-glow, rgba(200, 243, 29, 0.4))',
      },
      animation: {
        'pulse-fast': 'pulse 1s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'float': 'float 3s ease-in-out infinite',
        'beam': 'beam 8s ease-in-out infinite',
      },
      keyframes: {
        float: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-6px)' },
        },
        beam: {
          '0%, 100%': { opacity: '0.2', transform: 'rotate(-15deg) scale(1)' },
          '50%': { opacity: '0.4', transform: 'rotate(-5deg) scale(1.1)' },
        }
      }
    },
  },
  plugins: [],
}
