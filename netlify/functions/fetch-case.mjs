// Netlify Function: fetches ONE case page from an approved Philippine source and
// returns the decision as plain text. Only the sites below are allowed, so this
// can't be used to fetch anything else on the internet.

const ALLOWED = [
  "lawphil.net",
  "elibrary.judiciary.gov.ph",
  "sc.judiciary.gov.ph",
  "jur.ph",
  "chanrobles.com",
];
const MAX_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 8000;

const jsonRes = (status, obj) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export function allowedUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || (u.port && u.port !== "80" && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const ok = ALLOWED.some((d) => host === d || host.endsWith("." + d));
  return ok ? u : null;
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", ntilde: "ñ", Ntilde: "Ñ", sect: "§",
  para: "¶", copy: "©", deg: "°", middot: "·", bull: "•", eacute: "é", aacute: "á", iacute: "í",
  oacute: "ó", uacute: "ú", Eacute: "É" };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return ENT[e] ?? m;
  });
}

export function htmlToText(html) {
  let h = html;
  // Drop parts that are never the decision.
  h = h.replace(/<!--[\s\S]*?-->/g, " ");
  h = h.replace(/<(script|style|noscript|svg|nav|header|footer|form|button|select|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, " ");
  // If the page has an <article> or <main>, use that.
  const main = h.match(/<article\b[\s\S]*?<\/article>/i) || h.match(/<main\b[\s\S]*?<\/main>/i);
  if (main && main[0].length > 2000) h = main[0];
  // Footnote markers like <sup>[1]</sup> stay as text.
  h = h.replace(/<br\s*\/?>/gi, "\n");
  h = h.replace(/<\/?(p|div|h[1-6]|li|ul|ol|blockquote|table|tr|section|article|center|pre|dd|dt)\b[^>]*>/gi, "\n\n");
  h = h.replace(/<\/?(td|th)\b[^>]*>/gi, " ");
  h = h.replace(/<[^>]+>/g, "");
  let t = decode(h);
  t = t.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t;
}

export function trimToDecision(text, host) {
  let t = text;
  // End: cut known site footers.
  const ends = [
    /\n[^\n]*The Lawphil Project[\s\S]*$/i,
    /\n[^\n]*Arellano Law Foundation[\s\S]*$/i,
    /\n[^\n]*ChanRobles Virtual Law Library[\s\S]*$/i,
    /\nSupreme Court E-Library[^\n]*\n[\s\S]{0,600}$/i,
  ];
  for (const re of ends) t = t.replace(re, "");
  // Start: the court header or the first G.R./A.M. line.
  const starts = [
    /^Republic of the Philippines\s*$/im,
    /^(EN BANC|(FIRST|SECOND|THIRD|SPECIAL [A-Z ]+) DIVISION)\s*$/m,
    /^\[?\s*(G\.\s?R\.|A\.\s?M\.|A\.\s?C\.|UDK)[^\n]{0,80}No/im,
  ];
  let at = -1;
  for (const re of starts) {
    const m = t.match(re);
    if (m && (at < 0 || m.index < at)) at = m.index;
  }
  if (at > 0 && at < t.length * 0.5) t = t.slice(at);
  return t.trim();
}

async function getPage(u) {
  let url = u;
  for (let hop = 0; hop < 4; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let r;
    try {
      r = await fetch(url, {
        redirect: "manual",
        signal: ctrl.signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; CaseTranslator/1.0)",
          accept: "text/html,application/xhtml+xml",
        },
      });
    } finally { clearTimeout(timer); }
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      const next = allowedUrl(new URL(r.headers.get("location"), url).href);
      if (!next) return { error: "The link redirected to a site that isn't on the approved list.", status: 400 };
      url = next;
      continue;
    }
    return { r, url };
  }
  return { error: "The link redirected too many times.", status: 400 };
}

export default async (req) => {
  if (req.method !== "POST") return jsonRes(405, { error: "Use POST." });
  let body;
  try { body = await req.json(); } catch { return jsonRes(400, { error: "Bad request." }); }
  const u = allowedUrl(body?.url);
  if (!u) {
    return jsonRes(400, {
      error: "That link isn't from an approved source. Use a case link from LawPhil, the SC E-Library, sc.judiciary.gov.ph, jur.ph or ChanRobles, or paste the text instead.",
      code: "not_allowed",
    });
  }

  let got;
  try { got = await getPage(u); }
  catch (e) {
    return jsonRes(502, { error: "The case site didn't answer in time. Try again, or open the link and paste the text instead.", code: "unreachable" });
  }
  if (got.error) return jsonRes(got.status, { error: got.error, code: "redirect" });
  const { r } = got;
  if (r.status === 401 || r.status === 403) {
    return jsonRes(502, { error: "The case site blocked this request or needs a login. Open the link yourself and paste the text instead.", code: "blocked" });
  }
  if (r.status === 404) return jsonRes(502, { error: "The case site says this page doesn't exist. Check the link.", code: "not_found" });
  if (!r.ok) return jsonRes(502, { error: `The case site returned an error (${r.status}). Paste the text instead.`, code: "upstream" });

  const type = (r.headers.get("content-type") || "").toLowerCase();
  if (type.includes("pdf")) {
    return jsonRes(415, { error: "This link is a PDF. Download it, then use Upload .txt or PDF.", code: "pdf" });
  }
  if (!type.includes("html") && !type.includes("text")) {
    return jsonRes(415, { error: "This link isn't a web page with case text. Paste the text instead.", code: "type" });
  }

  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_BYTES) return jsonRes(413, { error: "That page is too large to read. Paste the text instead.", code: "too_big" });
  const buf = await r.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return jsonRes(413, { error: "That page is too large to read. Paste the text instead.", code: "too_big" });

  // Most of these sites are UTF-8; older LawPhil pages are Windows-1252.
  let charset = (type.match(/charset=([\w-]+)/) || [])[1];
  let html = new TextDecoder("utf-8").decode(buf);
  if (!charset) charset = (html.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  if (charset && !/utf-?8/i.test(charset)) {
    try { html = new TextDecoder(charset.toLowerCase()).decode(buf); } catch { /* keep utf-8 */ }
  }

  const text = trimToDecision(htmlToText(html), u.hostname);
  const looksLogin = /\b(log ?in|sign ?in|subscribe)\b/i.test(text.slice(0, 3000)) && text.length < 4000;
  if (text.length < 800 || looksLogin) {
    return jsonRes(422, {
      error: "Couldn't find the decision text on that page. It may need a login or load its text with scripts. Open the link and paste the text instead.",
      code: "no_text",
    });
  }
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim().slice(0, 200);
  return jsonRes(200, { text, title, source: u.href });
};

export const config = { path: "/api/fetch-case" };
