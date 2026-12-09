/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        raised: 'var(--bg-raised)',
        surface: 'var(--surface)',
        high: 'var(--surface-high)',
        line: 'var(--border)',
        ink: 'var(--text)',
        mute: 'var(--muted)',
        accent: 'var(--accent)',
        accentink: 'var(--accent-ink)',
        soft: 'var(--accent-soft)',
        danger: 'var(--danger)',
        success: 'var(--success)',
        warning: 'var(--warning)'
      },
      borderRadius: { xl2: '1rem' },
      boxShadow: { panel: 'var(--shadow)' }
    }
  },
  plugins: []
}
