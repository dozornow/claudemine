/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{js,ts,jsx,tsx}'],
  darkMode: ['class', '.dark'],
  theme: {
    extend: {
      colors: {
        primary: 'hsl(var(--md-primary) / <alpha-value>)',
        'on-primary': 'hsl(var(--md-on-primary) / <alpha-value>)',
        'primary-container': 'hsl(var(--md-primary-container) / <alpha-value>)',
        'on-primary-container': 'hsl(var(--md-on-primary-container) / <alpha-value>)',
        'primary-fixed': 'hsl(var(--md-primary-fixed) / <alpha-value>)',
        secondary: 'hsl(var(--md-secondary) / <alpha-value>)',
        'on-secondary': 'hsl(var(--md-on-secondary) / <alpha-value>)',
        'secondary-container': 'hsl(var(--md-secondary-container) / <alpha-value>)',
        'on-secondary-container': 'hsl(var(--md-on-secondary-container) / <alpha-value>)',
        tertiary: 'hsl(var(--md-tertiary) / <alpha-value>)',
        'tertiary-container': 'hsl(var(--md-tertiary-container) / <alpha-value>)',
        'on-tertiary-container': 'hsl(var(--md-on-tertiary-container) / <alpha-value>)',
        error: 'hsl(var(--md-error) / <alpha-value>)',
        'on-error': 'hsl(var(--md-on-error) / <alpha-value>)',
        'error-container': 'hsl(var(--md-error-container) / <alpha-value>)',
        'on-error-container': 'hsl(var(--md-on-error-container) / <alpha-value>)',
        surface: 'hsl(var(--md-surface) / <alpha-value>)',
        'surface-dim': 'hsl(var(--md-surface-dim) / <alpha-value>)',
        'surface-bright': 'hsl(var(--md-surface-bright) / <alpha-value>)',
        'surface-variant': 'hsl(var(--md-surface-variant) / <alpha-value>)',
        'on-surface': 'hsl(var(--md-on-surface) / <alpha-value>)',
        'on-surface-variant': 'hsl(var(--md-on-surface-variant) / <alpha-value>)',
        outline: 'hsl(var(--md-outline) / <alpha-value>)',
        'outline-variant': 'hsl(var(--md-outline-variant) / <alpha-value>)',
        'surface-container-lowest': 'hsl(var(--md-surface-container-lowest) / <alpha-value>)',
        'surface-container-low': 'hsl(var(--md-surface-container-low) / <alpha-value>)',
        'surface-container': 'hsl(var(--md-surface-container) / <alpha-value>)',
        'surface-container-high': 'hsl(var(--md-surface-container-high) / <alpha-value>)',
        'surface-container-highest': 'hsl(var(--md-surface-container-highest) / <alpha-value>)',
        'inverse-surface': 'hsl(var(--md-inverse-surface) / <alpha-value>)',
        'inverse-on-surface': 'hsl(var(--md-inverse-on-surface) / <alpha-value>)'
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
        display: ['"Inter Variable"', 'Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'Consolas', 'monospace']
      },
      borderRadius: {
        'm3-xs': '4px',
        'm3-sm': '8px',
        'm3-md': '12px',
        'm3-lg': '16px',
        'm3-xl': '28px',
        'm3-full': '9999px'
      },
      transitionTimingFunction: {
        'm3-standard': 'cubic-bezier(0.2, 0, 0, 1)',
        'm3-emphasized': 'cubic-bezier(0.05, 0.7, 0.1, 1)',
        'm3-decelerate': 'cubic-bezier(0, 0, 0, 1)',
        'm3-accelerate': 'cubic-bezier(0.3, 0, 1, 1)'
      },
      keyframes: {
        'm3-fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' }
        },
        'm3-scale-in': {
          from: { opacity: '0', transform: 'scale(0.92)' },
          to: { opacity: '1', transform: 'scale(1)' }
        },
        'm3-slide-up': {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        },
        'm3-ripple': {
          from: { transform: 'scale(0)', opacity: '0.35' },
          to: { transform: 'scale(1)', opacity: '0' }
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' }
        }
      },
      animation: {
        'm3-fade-in': 'm3-fade-in 0.2s cubic-bezier(0.05,0.7,0.1,1) both',
        'm3-scale-in': 'm3-scale-in 0.25s cubic-bezier(0.05,0.7,0.1,1) both',
        'm3-slide-up': 'm3-slide-up 0.3s cubic-bezier(0.05,0.7,0.1,1) both',
        shimmer: 'shimmer 1.6s infinite'
      }
    }
  },
  plugins: []
}
