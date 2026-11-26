/** className joiner (a zero-dependency `clsx`). */
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
