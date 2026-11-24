# Colours — SCSS source and Tailwind mapping

> Part of [the colour contract](../colors.md).

## 4. SCSS source

Three files, one value source. `sass` is a dev dependency of `@mt/components`; Vite compiles SCSS natively.

```text
packages/components/src/styles/
  _palette.scss   functions + anchors, no output
  tokens.scss     emits :root (light), [data-theme='dark'], [data-host='vscode']
```

```scss
// _palette.scss
@use 'sass:color';
@use 'sass:map';

$anchors: (
  light: (
    gray: (paper: #f7f3ec, surface: #fffdf8, ink: #1f1b16),
    blue: (base: #1f5f5b), green: (base: #2f7d4f),
    yellow: (base: #97610f), red: (base: #a63a32),
  ),
  dark: (
    gray: (page: #14120f, surface: #1c1916, ink: #f2ece1),
    blue: (base: #1f5f5b, signal: #6fb3ad), green: (base: #2f7d4f, signal: #61b97f),
    yellow: (base: #97610f, signal: #d9a441), red: (base: #a63a32, signal: #e0736a),
  ),
);

@function mixc($a, $b, $w) { @return color.mix($a, $b, $w); }

@function gray-light($paper, $surface, $ink) {
  @return (
    50: $paper, 100: $surface,
    200: mixc($ink, $paper, 3.5%), 300: mixc($ink, $paper, 15%),
    400: mixc($ink, $paper, 53%),  500: mixc($ink, $paper, 64%),
    600: mixc($ink, $paper, 67%),  700: mixc($ink, $paper, 76%),
    800: mixc($ink, $paper, 86%),  900: $ink,
    950: mixc(#000, $ink, 52%),
  );
}

@function gray-dark($page, $surface, $ink) {
  @return (
    50: $page, 100: $surface,
    200: mixc($ink, $page, 7%),  300: mixc($ink, $page, 15%),
    400: mixc($ink, $page, 39%), 500: mixc($ink, $page, 57%),
    600: mixc($ink, $page, 68%), 700: mixc($ink, $page, 82%),
    800: mixc($ink, $page, 91%), 900: $ink,
    950: mixc(#fff, $ink, 60%),
  );
}

// 50-300 tints, 400 = the authored signal, 500-950 deeper.
@function accent-light($base) {
  @return (
    50: mixc($base, #fff, 6%),  100: mixc($base, #fff, 10%),
    200: mixc($base, #fff, 18%), 300: mixc($base, #fff, 28%), 400: $base,
    500: mixc($base, #000, 88%), 600: mixc($base, #000, 76%),
    700: mixc($base, #000, 64%), 800: mixc($base, #000, 52%),
    900: mixc($base, #000, 40%), 950: mixc($base, #000, 28%),
  );
}

@function accent-dark($base, $signal, $bg) {
  @return (
    50: mixc($base, $bg, 18%),  100: mixc($base, $bg, 28%),
    200: mixc($base, $bg, 42%), 300: mixc($base, $bg, 56%), 400: $signal,
    500: mixc($base, #fff, 78%), 600: mixc($base, #fff, 88%), 700: $base,
    800: mixc($base, #000, 85%), 900: mixc($base, #000, 72%),
    950: mixc($base, #000, 60%),
  );
}

// Tailwind needs "R G B" so rgb(var(--gray-50) / <alpha-value>) works.
@function triplet($c) {
  @return #{color.channel($c, 'red', $space: rgb)} #{color.channel($c, 'green', $space: rgb)}
    #{color.channel($c, 'blue', $space: rgb)};
}
```

```scss
// tokens.scss — emitted for both themes; light is the default
@use 'sass:map';
@use 'palette' as p;

@mixin emit($theme) {
  $g: map.get(p.$anchors, $theme, gray);
  --gray-50: #{p.triplet(map.get($g, if($theme == light, paper, page)))};
  /* …one line per step; the maps above drive a loop in the real file… */
}

:root { @include emit(light); }
[data-theme='dark'] { @include emit(dark); }
[data-host='vscode'] { --mt-shadow-sm: none; /* …colours come from the VS Code bridge, §8 */ }
```

The loop is mechanical (`@each $family, $scale in $map`); the point is that **only anchors are authored**. Adding a
shade means adding a weight, not a colour. `color.channel()` needs Dart Sass ≥ 1.79 — pin `sass ^1.80` in
`@mt/components`.

## 5. Tailwind mapping (stock names, our values)

```js
/** @type {import('tailwindcss').Config} */
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
const ramp = (name) => Object.fromEntries(STEPS.map((s) => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`]))

export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    // override, not extend: a removed family must fail visibly, not drift back
    colors: {
      transparent: 'transparent', current: 'currentColor', inherit: 'inherit',
      white: '#ffffff', black: '#000000',
      gray: ramp('gray'), blue: ramp('blue'), green: ramp('green'),
      yellow: ramp('yellow'), red: ramp('red'),
    },
    boxShadow: {
      DEFAULT: 'var(--mt-shadow-sm)', none: 'none',
      sm: 'var(--mt-shadow-sm)', md: 'var(--mt-shadow-md)',
      lg: 'var(--mt-shadow-lg)', xl: 'var(--mt-shadow-xl)',
      focus: '0 0 0 2px rgb(var(--gray-50)), 0 0 0 4px rgb(var(--blue-400) / 0.7)',
    },
  },
  plugins: [],
}
```

- Keep the `rgb(var(--x) / <alpha-value>)` form: `bg-gray-200/60`, `border-blue-400/40`, `ring-blue-400/30` must work.
- Add a family only when a component needs it; an undefined family renders nothing, which is deliberate.
- `darkMode` is not configured. A `dark:` class anywhere is a review failure.
- Do not add hex values to `theme` for components; values live in SCSS only.
