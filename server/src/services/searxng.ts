export interface SearchResult {
  title: string;
  url: string;
  content: string;
}

export function parseSearxNGResults(html: string): SearchResult[] {
  const results: SearchResult[] = [];

  const articleRegex = /<article[^>]*class="[^"]*result[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  const articles = html.matchAll(articleRegex);

  for (const match of articles) {
    const block = match[1];

    const linkMatch = block.match(/<a[^>]*href="([^"]*)"[^>]*class="[^"]*url_header[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/<h\d[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i);

    const contentMatch = block.match(/<p[^>]*class="[^"]*content[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
      || block.match(/<span[^>]*class="[^"]*snippet[^"]*"[^>]*>([\s\S]*?)<\/span>/i);

    if (linkMatch) {
      const url = linkMatch[1];
      const title = stripHtml(linkMatch[2]).trim();
      const content = contentMatch ? stripHtml(contentMatch[1]).trim() : "";

      if (title && url) {
        results.push({ title, url, content });
      }
    }
  }

  // Fallback
  if (results.length === 0) {
    const titlePattern = /<h\d[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const titles = html.matchAll(titlePattern);
    for (const m of titles) {
      const url = m[1];
      const title = stripHtml(m[2]).trim();
      if (title && url && !title.includes("SearXNG") && url.startsWith("http")) {
        results.push({ title, url, content: "" });
      }
    }
  }

  return results.slice(0, 15);
}

export function stripHtml(str: string): string {
  return str.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ").trim();
}
