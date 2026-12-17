// Scheduled job (run by GitHub Actions). Fetches recent headlines for the portal's
// sectors, asks Claude to pick and summarise the relevant ones, and stores them in Supabase.
// Summaries are based on headlines only.
import { readFileSync } from "node:fs";

const QUERIES = JSON.parse(readFileSync(new URL("./news-queries.json", import.meta.url), "utf8"));
const { ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;

if (!ANTHROPIC_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing ANTHROPIC_API_KEY, SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const decode = s => s
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function parseRss(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const pick = tag => {
      const r = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return r ? decode(r[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim()) : "";
    };
    items.push({ title: pick("title"), url: pick("link"), published: pick("pubDate"), source: pick("source") });
  }
  return items;
}

async function fetchQuery(entry) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(entry.q)}+when:7d&hl=en-CA&gl=CA&ceid=CA:en`;
  const res = await fetch(url);
  if (!res.ok) {
    console.warn(`Feed failed for "${entry.q}": ${res.status}`);
    return [];
  }
  return parseRss(await res.text()).slice(0, 8).map(i => ({ ...i, tag: entry.tag }));
}

const seen = new Set();
const candidates = [];
for (const entry of QUERIES) {
  for (const item of await fetchQuery(entry)) {
    if (!item.url || !item.title || seen.has(item.url)) continue;
    seen.add(item.url);
    candidates.push(item);
  }
}
console.log(`Collected ${candidates.length} unique headlines.`);
if (candidates.length === 0) process.exit(0);

const list = candidates.map((c, i) =>
  `${i}. [${c.tag}] ${c.title} (${c.source || "unknown source"}, ${c.published || "date unknown"})`
).join("\n");

const prompt = `You select industry news for an investment committee that buys small private businesses in sports and recreation, consumer products, software, cleaning and related services.

From the headlines below, choose up to 12 that matter to that work: acquisitions, funding, closures, regulation, pricing changes, league or venue openings, or notable competitors. Skip general noise.

For each chosen headline return:
- index: its number in the list
- summary: one plain sentence restating what the headline reports. Do not add facts that are not in the headline.
- tags: one or two short tags from the bracketed category
- relevance: one short sentence on why it matters to this committee

Return ONLY a JSON array. No other text.

HEADLINES:
${list}`;

const res = await fetch("https://api.anthropic.com/v1/messages", {
  method: "POST",
  headers: {
    "x-api-key": ANTHROPIC_API_KEY,
    "anthropic-version": "2023-06-01",
    "content-type": "application/json",
  },
  body: JSON.stringify({
    model: "claude-sonnet-5-5",
    max_tokens: 3000,
    messages: [{ role: "user", content: prompt }],
  }),
});
if (!res.ok) {
  console.error(`Anthropic request failed: ${res.status}`);
  process.exit(1);
}
const body = await res.json();
const text = body.content?.find(c => c.type === "text")?.text ?? "[]";
const picks = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));

const rows = picks
  .filter(p => candidates[p.index])
  .map(p => {
    const c = candidates[p.index];
    const published = Date.parse(c.published);
    return {
      url: c.url,
      title: c.title,
      source: c.source || null,
      published_at: Number.isNaN(published) ? null : new Date(published).toISOString(),
      summary: `${p.summary} ${p.relevance}`.trim(),
      tags: Array.isArray(p.tags) ? p.tags.slice(0, 2) : [c.tag],
      fetched_at: new Date().toISOString(),
    };
  });

const headers = {
  apikey: SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
  "Content-Type": "application/json",
};

if (rows.length) {
  const up = await fetch(`${SUPABASE_URL}/rest/v1/news_items?on_conflict=url`, {
    method: "POST",
    headers: { ...headers, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify(rows),
  });
  if (!up.ok) {
    console.error(`Saving news failed: ${up.status} ${await up.text()}`);
    process.exit(1);
  }
  console.log(`Saved ${rows.length} news items.`);
}

// Keep the table small: drop anything fetched more than 90 days ago.
const cutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
await fetch(`${SUPABASE_URL}/rest/v1/news_items?fetched_at=lt.${encodeURIComponent(cutoff)}`, {
  method: "DELETE",
  headers,
});
