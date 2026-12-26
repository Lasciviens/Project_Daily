/** @type {import('tailwindcss').Config} */

// Design tokens live in src/index.css as RGB triplets on :root / :root.dark
// (and --accent-* as inline styles from src/shared/theme/accent.ts). This file
// only maps Tailwind names onto them, so a colour change never touches a
// component. The system is documented in docs/design/THEME.md.
const rgb = (name) => `rgb(var(--${name}) / <alpha-value>)`
const box = (ground, plain) => ({ opacityVariable, opacityValue }) => (opacityVariable !== undefined || opacityValue === undefined ? `var(${ground})` : `rgb(var(--${plain}) / ${opacityValue})`)
const scale = (name, shades) => Object.fromEntries(shades.map(s => [s, rgb(`${name}-${s}`)]))
const tone = (name) => ({ DEFAULT: rgb(name), soft: rgb(`${name}-soft`) })

export default {
  darkMode: 'selector',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // ── Semantic names (use these in new code) ─────────────────────────
        surface: {
          DEFAULT: rgb('cream-50'),   // cards, panels, menus, sheets
          2:       rgb('cream-100'),  // recessed fills: inputs, selects, secondary buttons, badges
          hover:   rgb('cream-200'),  // hover / press tint of rows and buttons
        },
        line: {
          DEFAULT: rgb('ink-200'),    // the 1px hairline: panels, inputs, dividers
          strong:  rgb('ink-300'),    // floating surfaces, hovered selects
        },
        fg: {
          DEFAULT: rgb('ink-900'),    // headings, primary values
          2:       rgb('ink-700'),    // body text, nav labels, menu items
          muted:   rgb('ink-500'),    // meta, subtitles, section labels
          faint:   rgb('ink-400'),    // placeholders, chevrons, decoration only
        },
        'on-accent': rgb('on-accent'),
        'on-danger': rgb('on-danger'),
        success: tone('success'),
        warn:    tone('warn'),
        danger:  tone('danger'),
        info:    tone('info'),
        neutral: tone('neutral'),
        highlight: tone('highlight'),
        upcoming: tone('upcoming'),
        star:    tone('star'),
        scrim:   rgb('scrim'),
        well:    rgb('well'),     // the picture well behind a product photo

        // ── Legacy names (kept: ~5,000 existing uses restyle for free) ─────
        canvas: rgb('canvas'),
        cream:  scale('cream', [50, 100, 200, 300]),
        // ink-950 is the always-dark surface (scrims, photo overlays) in both
        // themes; 50–900 invert per theme (900 = the strongest ink).
        ink:    { ...scale('ink', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]), 950: rgb('scrim') },
        accent: scale('accent', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
      },
      // A tone as a word is darker than its dot or its fill in light mode (index.css `--*-ink`).
      textColor: { success: rgb('success-ink'), warn: rgb('warn-ink'), danger: rgb('danger-ink'), accent: { 600: rgb('accent-ink') } },
      // A box takes its ground from where it stands (index.css `--box*`: white or dark on the page, see-through on a pane, solid
      // where it floats), so `bg-surface` needs no rule that beats a hover, a tone or a chosen colour. With an opacity
      // (`bg-surface/90`) it stays the plain colour.
      backgroundColor: {
        surface: { DEFAULT: box('--box', 'cream-50'), 2: box('--box-2', 'cream-100'), hover: box('--box-hover', 'cream-200') },
      },
      fontFamily: {
        // "Inter Fallback" (index.css) is Arial sized to Inter, so the swap to Inter moves nothing.
        sans: ['"Inter Variable"', '"Inter Fallback"', 'Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
      },
      fontSize: {
        // The type scale (THEME.md §3). Each step carries its line-height.
        micro: ['11px', { lineHeight: '16px' }],   // eyebrow labels, badges, chart ticks
        meta:  ['12px', { lineHeight: '16px' }],   // subtitles, timestamps, secondary values
        body:  ['13px', { lineHeight: '20px' }],   // body text, controls, list rows
        ui:    ['14px', { lineHeight: '20px' }],   // primary buttons, emphasised rows
        lead:  ['15px', { lineHeight: '22px' }],   // phone sheet rows, card titles on phones
        title: ['17px', { lineHeight: '24px' }],   // sheet / dialog / card-hero titles
        head:  ['19px', { lineHeight: '26px' }],   // phone header title
        page:  ['24px', { lineHeight: '30px' }],   // page title (wide)
        kpi:   ['26px', { lineHeight: '30px' }],   // big numbers
      },
      borderRadius: {
        control: '14px',  // buttons, selects, icon buttons, nav items, status pills
        input:   '14px',
        row:     '16px',  // list rows, sheet rows
        menu:    '24px',
        card:    '26px',  // panels and cards
        sheet:   '34px',  // phone bottom sheets (top corners)
      },
      boxShadow: {
        card:         'var(--shadow-card)',
        'card-hover': 'var(--shadow-card-hover)',
        menu:         'var(--shadow-menu)',
        float:        'var(--shadow-float)',
      },
      zIndex: {
        chrome:  'var(--z-chrome)',
        drawer:  'var(--z-drawer)',
        sheet:   'var(--z-sheet)',
        popover: 'var(--z-popover)',
        modal:   'var(--z-modal)',
        float:   'var(--z-float)',
        confirm: 'var(--z-confirm)',
        toast:   'var(--z-toast)',
      },
      spacing: {
        header: 'var(--app-header-h)',
        tabbar: 'var(--app-tabbar-h)',
        sidebar: 'var(--app-sidebar-w)',
      },
      keyframes: {
        fadeSlideIn: {
          '0%':   { opacity: '0', transform: 'translateY(8px) scale(0.96)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        wiggle: {
          '0%,100%': { transform: 'rotate(-3deg)' },
          '50%':     { transform: 'rotate(3deg)' },
        },
        // Bottom-tab-bar active icon "pop" — the springy overshoot native
        // tab bars give the icon you just tapped.
        tabPop: {
          '0%':   { transform: 'scale(1)' },
          '45%':  { transform: 'scale(1.22)' },
          '100%': { transform: 'scale(1)' },
        },
        // A small chart's bars grow from their baseline once (the weekly report); reduced motion drops it (index.css).
        barGrow: {
          '0%':   { transform: 'scaleY(0)' },
          '100%': { transform: 'scaleY(1)' },
        },
        barGrowX: {
          '0%':   { transform: 'scaleX(0)' },
          '100%': { transform: 'scaleX(1)' },
        },
      },
      animation: {
        fadeSlideIn: 'fadeSlideIn 0.2s ease-out',
        wiggle:      'wiggle 0.3s ease-in-out',
        tabPop:      'tabPop 0.3s ease-out',
        barGrow:     'barGrow 0.5s cubic-bezier(0.2,0.8,0.2,1) both',
        barGrowX:    'barGrowX 0.5s cubic-bezier(0.2,0.8,0.2,1) both',
      },
    },
  },
  plugins: [require('@tailwindcss/container-queries')],
}
