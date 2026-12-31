// raqam.js — bob raqamini fayl NOMIDAN aniqlash (yuborish/kelish tartibiga ishonilmaydi)
const N = "(\\d+(?:[.,]\\d+)?)";
const MARKS = [new RegExp(N + "\\s*-?\\s*bob(?![a-z])", "i"), new RegExp("(?<![a-zа-я])(?:bob|chapter|chap|ch|episode|ep|qism|глава)[\\s._#-]*" + N, "i"), new RegExp(N + "[\\s._-]*(?:chapter|qism|глава)", "i")];
const num = x => parseFloat(String(x).replace(",", "."));
const uniq = a => new Set(a).size === a.length;
function fromNames(names) {
  const base = names.map(n => String(n || "").replace(/\.(pdf|jpe?g|png|webp)$/i, ""));
  // 1) "32-bob", "chapter 32", "ch_032"
  const marked = base.map(b => { for (const r of MARKS) { const m = b.match(r); if (m) return num(m[1]); } return null; });
  if (marked.every(x => x !== null) && uniq(marked)) return marked;
  // 2) nomlardagi sonlardan faqat bittasi fayldan faylga o'zgarsa, o'sha bob raqami
  const g = base.map(b => (b.match(/\d+(?:[.,]\d+)?/g) || []).map(num));
  if (!g.length || !g[0].length || !g.every(a => a.length === g[0].length)) return null;
  if (g[0].length === 1) { const a = g.map(x => x[0]); return uniq(a) ? a : null; }
  const cols = g[0].map((_, i) => g.map(a => a[i])).filter(uniq);
  return names.length > 1 && cols.length === 1 ? cols[0] : null;
}
// files: [{name, mid, n?}] -> { byName, list: [{f, n}] (raqam bo'yicha), gaps }
function plan(files, start) {
  const sorted = [...files].sort((a, b) => a.mid - b.mid), x = fromNames(sorted.map(f => f.name));
  const shift = x && Math.max(...x) < start ? start - 1 : 0; // nomlar 1 dan qayta boshlangan fasl; aks holda nomdagi raqamning o'zi
  const list = sorted.map((f, i) => ({ f, n: f.n != null ? f.n : Math.round((x ? x[i] + shift : start + i) * 100) / 100 })).sort((a, b) => a.n - b.n);
  const have = new Set(list.map(p => Math.floor(p.n))), gaps = [];
  for (let n = Math.ceil(list.length ? Math.min(start, list[0].n) : 0); list.length && n < list[list.length - 1].n; n++) if (!have.has(n)) gaps.push(n);
  return { byName: !!x, list, gaps };
}
module.exports = { plan };
