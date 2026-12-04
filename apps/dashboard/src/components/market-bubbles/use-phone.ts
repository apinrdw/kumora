import { useMedia } from "@/components/use-media"

// Below Tailwind's `lg`, where Market Ocean Bubbles lays out for a phone (spec
// apinrdw/kumora#427, "Phone"). 64rem is Tailwind's default
// `--breakpoint-lg` (tailwindcss/theme.css), which styles.css keeps, so the
// `lg:` classes switch at the same width.
const PHONE = "(width < 64rem)"

// Whether the window is phone-wide: undefined where `useMedia` is.
export const usePhone = () => useMedia(PHONE)
