# Codemon design system

Source of truth: `frontend/src/design/tokens.css` (variables, motion primitives) and `frontend/src/design/ui.css` (components). React wrappers live in `frontend/src/ui/`. Feature CSS reads the tokens and should not hard-code colours.

## Direction

A restrained developer tool: neutral surfaces, one blue accent, status colours only for status, no emoji, one inline-SVG icon family (`ui/Icon.jsx`, 24px grid, 1.75 stroke). Dark is the default; light follows the OS until the user picks one with the toggle (`<html data-theme>`, saved in `localStorage`). Muted text keeps at least 4.5:1 contrast on every surface in both themes.

| Token group | Values |
| --- | --- |
| Type | 12 / 13 / 14 (body) / 16 / 20 / 24 px. Plus Jakarta Sans, JetBrains Mono for code |
| Space | 4px grid: 4, 8, 12, 16, 24, 32, 48 |
| Radius | 6 (controls inside cards), 8 (buttons, inputs), 12 (cards, dialogs) |
| Density | 36px buttons, 38px inputs, 30px compact rows |

## Motion identity ("Corporate")

| Rule | Value |
| --- | --- |
| Signature easing | `--ease: cubic-bezier(0.2, 0, 0, 1)` for all spatial movement; `--ease-exit: cubic-bezier(0.4, 0, 1, 1)` for exits |
| Durations | hover 90ms, press 110ms, quick 150ms, standard 250ms, slow 400ms |
| Entrance | 8px translate up plus fade (`.ui-enter`, `ui-enter` keyframes) |
| Exits | about 60% of the entrance (dialog 400ms in, 250ms out; toast 250ms in, 150ms out) |
| Stagger | `.ui-stagger` with `style="--i:n"`: 50ms step, capped at six, so the cascade spans 250ms |
| Error | `.ui-shake`, 360ms, three oscillations, no overshoot |
| Success | `.ui-pop`, 3% overshoot, plus a colour change (`Button state="success"`) |
| Properties | transform and opacity only. Colour transitions are allowed on hover. Width, height, margin and box-shadow never animate (the skeleton shimmer is a translated pseudo-element, the segmented thumb is a translated element) |
| Reduced motion | `prefers-reduced-motion: reduce` removes travel, scale, looping and shimmer; entrances become a 150ms opacity fade; transitions drop to 1ms |

## Components (`frontend/src/ui`)

`Button` (variants, `loading`, `state="success"`), `Field` (label, hint, error, aria wiring), `Dialog` and `ConfirmDialog` (native `<dialog>`: focus trap, Esc, inert page; supports type-to-confirm), `useConfirm()` (promise replacement for `window.confirm`), `Toasts` and `toast.success/error/info` (no provider needed), `Skeleton`/`SkeletonRows`, `EmptyState`, `Banner` (inline error or notice with a recovery action), `ThemeToggle`, `useShake`, `validate.js` (pure field validators).

## Adopting it in a feature page

1. Use the `ui-*` classes or the React wrappers instead of Tailwind colour utilities.
2. Replace `window.confirm` with `const { confirm, dialog } = useConfirm()` and render `{dialog}`.
3. Show `SkeletonRows` while loading, `EmptyState` when empty, `Banner` with a Retry button on failure, and `toast` for completed actions.
4. Existing `.org-*` classes are re-based on the tokens, so older pages already follow the theme.

## Known gaps

- `MilestonesSection.jsx` still uses `window.confirm` (left alone to avoid conflicts with the milestones work).
- Tailwind is still imported for the few utilities remaining in `App.jsx`; it can be dropped once those are converted.
- Monaco loads from the jsDelivr CDN at runtime, so editor and live-caret visuals could not be captured in the sandbox where these screenshots were taken. The caret label styles were only moved onto the shared transition token.
