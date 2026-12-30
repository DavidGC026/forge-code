/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Forge Code — black wine surfaces, gold for actions and selection,
        // carmine for identity. See docs/workbench-design.md.
        'forge-bg': '#0F0A0D',          // Window behind every panel
        'forge-titlebar': '#170D11',    // Title bar and panel headers
        'forge-activitybar': '#120B0F', // Tool switcher
        'forge-sidebar': '#140C11',     // Sidebar and dialogs
        'forge-tabbar': '#100A0D',      // Tab strip
        'forge-tab-active': '#181015',  // Active tab, same surface as the editor
        'forge-editor': '#181015',      // Editor and home
        'forge-statusbar': '#100A0D',   // Status bar
        'forge-terminal': '#100A0E',    // Terminal
        'forge-raised': '#221519',      // Menus, dialog headers and floating cards
        'forge-border': '#3E2C2B',      // Hairlines between surfaces
        'forge-input': '#0D080B',       // Fields

        // Text, warm ivory on wine
        'forge-text':       '#EFDFD7',
        'forge-text-strong':'#FFF5E6',
        'forge-text-dim':   '#BDA79E',
        'forge-text-tab':   '#BDA79E',
        'forge-text-term':  '#F2DFC0',
        'forge-text-menu':  '#EFDFD7',

        // Gold: what can be pressed or is selected. `ink` is the text on top.
        'forge-accent':     '#FFD881',
        'forge-gold':       '#E7C66A',  // Icons and secondary readings
        'forge-ink':        '#190F0B',
        'forge-wash':       '#FFE3A3',  // Hover and card tints; solid only on a hovered primary button
        'forge-ember':      '#EE2347',  // Identity marks, breakpoints, close button

        // States
        'forge-danger':     '#FF8896',
        'forge-success':    '#7CE8BD',
        'forge-warning':    '#FFCA70',
        'forge-info':       '#88DCFF',
      },
      fontFamily: {
        sans: ['"Fira Sans"', 'system-ui', 'sans-serif'],
        display: ['Orbitron', '"Fira Sans"', 'sans-serif'],
      },
      borderRadius: { sm: '5px', DEFAULT: '8px', md: '10px', lg: '14px', xl: '18px' },
      transitionDuration: { DEFAULT: '110ms' },
      transitionTimingFunction: { DEFAULT: 'cubic-bezier(.25, .46, .45, .94)' },
    },
  },
  plugins: [],
};
