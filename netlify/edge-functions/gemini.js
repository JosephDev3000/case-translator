// Netlify Edge Function: the only place that knows the Gemini API key.
// Edge functions can wait up to 40 seconds for Gemini to start answering and then
// stream for as long as needed, so long sections don't hit the 10-second limit
// of normal functions on the free plan.
// Set GEMINI_API_KEY in Netlify: Site configuration > Environment variables.
// Optional: GEMINI_MODEL (default gemini-3.8-flash).

const env = (k) => (globalThis.Netlify?.env?.get(k)) ?? (globalThis.process?.env?.[k]);
const MODEL = () => env("GEMINI_MODEL") || "gemini-3.8-flash";
// Lighter free model used when the main one is busy (503/500).
const FALLBACK = () => env("GEMINI_FALLBACK_MODEL") || "gemini-3.5-flash-lite";
// Word meanings use the lighter model, which has its own free-tier quota,
// so they don't compete with translations for the main model's limit.
const WORDS_MODEL = () => env("GEMINI_WORDS_MODEL") || FALLBACK();
const WORD_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: { term: { type: "STRING" }, meaning: { type: "STRING" }, simpler: { type: "STRING" } },
    required: ["term", "meaning", "simpler"],
  },
};
const LIMIT = { text: 6000, prev: 1000, word: 60, sentence: 800 };

const LANGS = {
  tl: "Tagalog (Filipino)",
  ilo: "Ilocano (Iloko)",
  ceb: "Cebuano (Bisaya / Binisaya)",
  hil: "Hiligaynon (Ilonggo)",
  bcl: "Bikol (Central Bikol)",
  war: "Waray (Winaray)",
  pam: "Kapampangan",
  pag: "Pangasinan",
};

const str = (v, max) => String(v ?? "").slice(0, max);

export function buildPrompt(b) {
  if (b.task === "translate") {
    const code = LANGS[b.lang] ? b.lang : "tl";
    const N = LANGS[code];
    const text = str(b.text, LIMIT.text);
    const prev = str(b.prev, LIMIT.prev);
    const idx = Math.max(1, parseInt(b.index, 10) || 1);
    const total = Math.max(idx, parseInt(b.total, 10) || idx);
    const style = b.style === "plain"
      ? `Use clear, plain, everyday ${N} that an ordinary reader from that region understands, while staying faithful to the legal meaning.`
      : `Use formal, careful ${N} suitable for a legal text.`;
    const ex = code === "tl"
      ? " e.g. Petitioner (Nagpetisyon), Respondent (Sumasagot), accused-appellant (akusado-apelante), motion for reconsideration (mosyon para sa muling pagsasaalang-alang)"
      : "";
    const reg = code === "tl" ? "" :
      `\n7. Write genuine ${N}, not Tagalog. Where ${N} has no established word for a legal concept, keep the English term rather than inventing one or borrowing a Tagalog word, and explain it briefly in ${N} in parentheses the first time.`;
    return {
      json: false,
      prompt: `You are an expert legal translator of Philippine court decisions from English to ${N}.

Translate section ${idx} of ${total} of a Philippine case below.

Rules:
1. Preserve the exact legal meaning: who did what, the issues, the holding, the reasoning, and the dispositive portion. Never add, omit, summarize, soften or strengthen anything. Keep negations, conditions, numbers, dates and amounts exactly.
2. Keep these in their original form: case titles and party names, G.R. numbers, citations, article and section numbers, statute names (e.g. Revised Penal Code, Rules of Court), court names, and Latin or technical terms (e.g. ratio decidendi, obiter dictum, res judicata, certiorari, mandamus, habeas corpus, stare decisis).
3. For established role and legal terms, keep the English term and add the ${N} equivalent in parentheses the first time it appears in this section${ex}. "SO ORDERED" stays as is.
4. Keep the paragraph breaks, numbering and quotation marks of the original. Quoted laws or testimony are translated too, still inside quotation marks.
5. ${style}
6. Output only the ${N} translation of this section. No preface, notes or English commentary.${reg}
${prev ? `\nFor consistency of terms, here is the end of your translation of the previous section:\n"""\n${prev}\n"""\n` : ""}
Section to translate:
"""
${text}
"""`,
    };
  }
  if (b.task === "glossary") {
    return {
      json: true,
      prompt: `You help ordinary readers understand the English text of a Philippine court decision.

Below is one section of a case in English. Pick the English words and phrases a non-lawyer would find hard: legal terms, Latin phrases, and formal or technical English. Pick up to 25, copied exactly as they appear (same spelling and capitalization, so they can be found in the text). Skip names of people, places and courts.

For each one give, all in plain English:
- "term": the exact word or phrase as it appears
- "meaning": a short, accurate explanation in basic English (one or two sentences) of what it means in THIS case's context. Do not change the legal meaning.
- "simpler": 1 to 3 simpler English synonyms or a short basic phrase that could replace it in this sentence without changing the meaning. If no simpler word keeps the exact legal meaning, give an empty string.

Reply with ONLY a JSON array of objects with keys term, meaning, simpler. No other text.

Text:
"""
${str(b.text, LIMIT.text)}
"""`,
    };
  }
  if (b.task === "explain") {
    return {
      json: true,
      prompt: `Explain a word from a Philippine court decision for an ordinary reader, in plain basic English.

Word: "${str(b.word, LIMIT.word)}"
Sentence it appears in: "${str(b.sentence, LIMIT.sentence)}"

Reply with ONLY a JSON array with one object with keys:
"term" (the word), "meaning" (a short accurate explanation in basic English of what it means in this sentence, one or two sentences, without changing the legal meaning), "simpler" (if the word is English: 1 to 3 simpler English synonyms that could replace it without changing the sentence's meaning, or "" if none keeps the meaning; if the word is not English: its closest English equivalent).`,
    };
  }
  return null;
}

const jsonRes = (status, obj) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

function callGemini(key, prompt, json, withThinking, model = MODEL()) {
  const generationConfig = { temperature: 0.2 };
  if (json) { generationConfig.responseMimeType = "application/json"; generationConfig.responseSchema = WORD_SCHEMA; }
  if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
    }
  );
}

export default async (req) => {
  if (req.method !== "POST") return jsonRes(405, { error: "Use POST." });
  const key = env("GEMINI_API_KEY");
  if (!key) return jsonRes(500, { error: "The site owner has not set GEMINI_API_KEY in Netlify yet.", code: "no_key" });

  let body;
  try { body = await req.json(); } catch { return jsonRes(400, { error: "Bad request." }); }
  const built = buildPrompt(body || {});
  if (!built) return jsonRes(400, { error: "Unknown task." });

  const first = built.json ? WORDS_MODEL() : MODEL();
  const second = built.json ? MODEL() : FALLBACK();
  let up = await callGemini(key, built.prompt, built.json, true, first);
  if (up.status === 400) {
    // Some models reject thinkingConfig: try once without it.
    console.log("Gemini 400 with thinking on", first, (await up.text().catch(() => "")).slice(0, 300));
    up = await callGemini(key, built.prompt, built.json, false, first);
  }
  if ([429, 500, 503, 504].includes(up.status) && second !== first) {
    // That model is busy or out of free quota: wait a moment, then try the other one.
    console.log("Gemini", up.status, "on", first, "trying", second);
    await new Promise((r) => setTimeout(r, 1500));
    up = await callGemini(key, built.prompt, built.json, false, second);
  }
  if (!up.ok) {
    const detail = await up.text().catch(() => "");
    const code = up.status === 429 ? "rate_limited"
      : up.status === 403 || up.status === 401 ? "bad_key"
      : up.status >= 500 ? "busy" : "upstream";
    const msg = code === "rate_limited"
      ? "The free Gemini limit was reached. Wait a minute and try again."
      : code === "bad_key" ? "The Gemini API key was refused. Check GEMINI_API_KEY in Netlify."
      : code === "busy" ? "Gemini is busy right now."
      : "Gemini returned an error (" + up.status + ").";
    console.log("Gemini error", up.status, detail.slice(0, 500));
    return jsonRes(up.status === 429 ? 429 : code === "busy" ? 503 : 502, { error: msg, code });
  }
  // Pass Gemini's event stream straight to the page, which reads it.
  return new Response(up.body, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" },
  });
};

export const config = { path: "/api/gemini" };
