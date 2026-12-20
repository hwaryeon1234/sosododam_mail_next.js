// 검색어 하이라이트 (본문 텍스트 노드에만 <mark>를 넣고 태그·속성은 건드리지 않음)

const SKIP = new Set(["SCRIPT", "STYLE", "TITLE", "HEAD", "TEXTAREA", "NOSCRIPT", "MARK"]);

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 긴 단어부터 맞추는 대소문자 무시 정규식. 단어가 없으면 null */
export function termsRegExp(terms: string[]): RegExp | null {
  const list = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  return new RegExp(list.map(escapeRegExp).join("|"), "gi");
}

/**
 * root 아래 텍스트 노드에서 검색어를 찾아 <mark class="sdm-hl">로 감쌈.
 * 반환값: 강조한 개수
 */
export function markDom(root: Node, terms: string[], doc: Document = root.ownerDocument ?? (root as Document)): number {
  const re = termsRegExp(terms);
  if (!re) return 0;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || SKIP.has(parent.tagName.toUpperCase())) continue;
    if (n.nodeValue && n.nodeValue.trim()) nodes.push(n as Text);
  }
  let count = 0;
  for (const node of nodes) {
    const text = node.nodeValue ?? "";
    re.lastIndex = 0;
    if (!re.test(text)) continue;
    re.lastIndex = 0;
    const frag = doc.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(re)) {
      const i = m.index ?? 0;
      if (i > last) frag.appendChild(doc.createTextNode(text.slice(last, i)));
      const mark = doc.createElement("mark");
      mark.className = "sdm-hl";
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = i + m[0].length;
      count++;
    }
    if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
    node.parentNode?.replaceChild(frag, node);
  }
  return count;
}

/** HTML 조각(앱 화면에 넣을 안전한 HTML)에 하이라이트를 넣어 다시 문자열로 */
export function markHtmlFragment(html: string, terms: string[]): string {
  if (!termsRegExp(terms) || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  markDom(doc.body, terms, doc);
  return doc.body.innerHTML;
}

/** 전체 HTML 문서(메일 본문)에 하이라이트를 넣어 다시 문자열로. DOMParser 문서는 스크립트·이미지를 불러오지 않음 */
export function markHtmlDocument(html: string, terms: string[]): string {
  if (!termsRegExp(terms) || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc.body || !markDom(doc.body, terms, doc)) return html;
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** 일반 텍스트(제목 등)를 [일반, 강조, 일반 …] 조각으로 */
export function splitHighlight(text: string, terms: string[]): { text: string; hit: boolean }[] {
  const re = termsRegExp(terms);
  if (!re) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: text.slice(last, i), hit: false });
    out.push({ text: m[0], hit: true });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}
