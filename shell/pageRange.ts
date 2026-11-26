/** "1-3, 5, 8-" → [0,1,2,4,7,…,n-1] (0-based, sorted, unique, within 1..n). */
export function parsePageRange(text: string, n: number): number[] {
  const out = new Set<number>();
  const norm = text.replace(/\s*[-–]\s*/g, "-");
  for (const part of norm.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(-)?(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3])) continue;
    let a = m[1] ? Number(m[1]) : 1;
    let b = m[2] ? (m[3] ? Number(m[3]) : n) : a;
    if (a > b) [a, b] = [b, a];
    for (let i = Math.max(1, a); i <= Math.min(n, b); i++) out.add(i - 1);
  }
  return [...out].sort((x, y) => x - y);
}
