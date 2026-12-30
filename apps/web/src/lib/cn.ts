// Joins class names and merges nothing: of two Tailwind classes that conflict,
// both stay and the stylesheet's order picks. Don't pass one to override another.
// It drops arrays and objects without an error, though its types allow them.
// The landing doesn't need the terminal's `cn`, whose merger weighs 10 KB gzipped.
export { clsx as cn } from "cn/lite"
