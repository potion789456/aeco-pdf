/** Text-box layout shared by the canvas renderer and the PDF writer, so both wrap identically. */
export const TEXT_PAD = 4; // pt between the box edge and the text
export const LINE_HEIGHT = 1.22;
export const DEFAULT_FONT_SIZE = 12;
export const CSS_FONT_FAMILY = "Helvetica, Arial, sans-serif";

/** Greedy word wrap. `measure(s)` returns the width of `s` in the same units as `maxWidth`. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const next = line + word;
      if (!line || measure(next.trimEnd()) <= maxWidth) {
        line = next;
        continue;
      }
      out.push(line.trimEnd());
      line = word.trimStart();
      // A single word wider than the box: hard-break it.
      while (line && measure(line) > maxWidth && line.length > 1) {
        let k = line.length - 1;
        while (k > 1 && measure(line.slice(0, k)) > maxWidth) k--;
        out.push(line.slice(0, k));
        line = line.slice(k);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
