---
Sites: none
---

# shadcn components are generated on the ui-sdk base

`packages/ui` was generated with shadcn's `base-nova` style, on Base UI, while the dashboard and the extension also used ui-sdk directly, so two headless libraries ran side by side. Its components are now generated from `ui-sdk-nova`, the same preset (`b69qFKB8vC`) on the ui-sdk base, and `@base-ui/react` is gone. The style is set in the `components.json` of `packages/ui`, `apps/web` and `apps/dashboard`, which take no comments. ui-sdk has no tooltip provider, so no app wraps its tree in one, and its closed tooltips render `hidden` in server markup. The `ui-sdk-nova` registry has no `sonner`, so `sonner.tsx` stays the `base-nova` output; it imports no Base UI.

Sites:

- none

Source: none
