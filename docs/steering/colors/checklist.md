# Colours — accessibility, migration, decisions

> Part of [the colour contract](../colors.md).

## 10. Migration checklist

1. Add `sass ^1.80` to `@mt/components`; create `_palette.scss` + `tokens.scss`; import `tokens.scss` from `main.ts`.
2. Replace `theme: { extend: {} }` with §5; keep `content` unchanged.
3. One-time polarity swap in existing components (classes stay stock, roles change):

   | Old (dark-only) | New (role) |
   |---|---|
   | `bg-gray-900` page | `bg-gray-50` |
   | `text-gray-100` body | `text-gray-900` |
   | `bg-gray-800/50` row | `bg-gray-100/70` |
   | `border-gray-800` / `border-gray-700` | `border-gray-300` / `border-gray-400` |
   | `text-gray-600` dim | `text-gray-500` |
   | `text-gray-500` muted | `text-gray-600` |
   | `text-white` active label | `text-gray-950` |
   | `bg-gray-950` toast well | `bg-gray-200` |

4. Audit classes: `grep -rhoE '(bg|text|border|ring|shadow)-[a-z]+(-[0-9]+)?' packages/components/src | sort -u` —
   every result must resolve to §3/§5; a missing shade is added to SCSS, never patched in a component.
5. Move leftover hex/`rgb()` literals (Vue `style=` blocks, Vue Flow overrides) to the semantic variables.
6. TUI: implement `packages/tui/src/theme.ts` from §7 (no raw escapes in widgets); VS Code: `theme-bridge.ts` (§8).

## 11. Decisions (closed)

| Decision | Outcome |
|---|---|
| Palette | **Folio** — warm paper/ink neutrals, verdigris accent |
| Theme | light default; dark is a value flip behind the same classes |
| Typography | serif brand-only, sans UI, mono ids/URIs, system stacks only |
| Signal step | **`400` is the only status step** for text/dots/borders; `50–300` are fills, `500+` are pressed/deep variants |
| Naming | stock Tailwind shade names permanently; `theme.colors` override |

No open colour questions. Next step is implementation per §10, after the preview is signed off.
