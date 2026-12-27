// Parse public page data as JSON, never evaluate scripts. An index entry alone is not a post.
export function rankedArticles(html, observedAt) {
  const index = new Map();
  let stream = '';
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    try {
      if (/application\/ld\+json/i.test(attrs)) {
        const list = JSON.parse(body);
        if (list['@type'] === 'ItemList') {
          for (const item of list.itemListElement) index.set(item.url, item);
        }
      }
      const chunk = body.match(/^\s*self\.__next_f\.push\((\[.*\])\);?\s*$/s);
      if (chunk) {
        const [kind, data] = JSON.parse(chunk[1]);
        if (kind === 1 && typeof data === 'string') stream += data;
      }
    } catch { /* Ignore unrelated or incomplete metadata. */ }
  }
  const rows = new Map();
  for (const line of stream.split('\n')) {
    if (!line.includes('"article":{')) continue;
    try {
      const row = JSON.parse(line.slice(line.indexOf(':') + 1))[3]?.article;
      const item = index.get(row.url);
      if (item && item.position === row.rank && item.name === row.title) rows.set(row.url, {
        url:row.url, rank:row.rank, title:row.title, author:{handle:row.author.handle, category:row.author.category},
        publishedAt:row.publishedAt, views:row.views, bookmarks:row.bookmarks, observedAt,
        source:'https://xzhishu.com/rankings/articles/ai?range=24h',
      });
    } catch { /* A partial row cannot establish reach. */ }
  }
  return [...rows.values()];
}
