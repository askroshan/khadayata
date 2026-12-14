import { describe, it, expect, vi } from "vitest";
import {
  handleSitemap,
  urlEntry,
  xmlEscape,
} from "../../../supabase/functions/sitemap/handler";

function makeSupabase(opts: {
  chapters?: Array<{ slug: string; updated_at: string | null; name?: string }> | null;
  articles?: Array<{ id: string; published_at: string | null; updated_at: string | null }> | null;
} = {}) {
  return {
    from: vi.fn((table: string) => {
      if (table === "chapters") {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({
              data: opts.chapters === undefined ? [] : opts.chapters,
            }),
          }),
        };
      }
      if (table === "content_news") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: opts.articles === undefined ? [] : opts.articles,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  };
}

describe("sitemap handler helpers", () => {
  it("escapes XML special characters", () => {
    expect(xmlEscape(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&apos;f");
  });

  it("formats urlEntry with and without optional fields", () => {
    const minimal = urlEntry("https://khadayataonline.com/");
    expect(minimal).toContain("<loc>https://khadayataonline.com/</loc>");
    expect(minimal).not.toContain("<lastmod>");
    expect(minimal).not.toContain("<changefreq>");
    expect(minimal).not.toContain("<priority>");

    const full = urlEntry("https://khadayataonline.com/", "2026-01-01", "daily", "1.0");
    expect(full).toContain("<lastmod>2026-01-01</lastmod>");
    expect(full).toContain("<changefreq>daily</changefreq>");
    expect(full).toContain("<priority>1.0</priority>");
  });
});

describe("sitemap handler", () => {
  const fixedNow = () => new Date("2026-05-10T10:00:00.000Z");

  it("handles OPTIONS preflight", async () => {
    const res = await handleSitemap(
      new Request("https://example.supabase.co/sitemap", { method: "OPTIONS" }),
      { env: () => undefined, createClient: vi.fn() },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns sitemapindex for default /sitemap path", async () => {
    const res = await handleSitemap(
      new Request("https://example.supabase.co/sitemap"),
      {
        env: () => undefined,
        createClient: vi.fn(() => makeSupabase()),
        now: fixedNow,
      },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    const xml = await res.text();
    expect(xml).toContain("<sitemapindex");
    expect(xml).toContain("sitemap-chapters.xml");
    expect(xml).toContain("<lastmod>2026-05-10</lastmod>");
  });

  it("returns chapters sitemap with and without updated_at, and handles null chapters", async () => {
    const res = await handleSitemap(
      new Request("https://example.supabase.co/sitemap?type=chapters"),
      {
        env: (k) => (k === "SUPABASE_URL" ? "https://sb" : "key"),
        createClient: vi.fn(() =>
          makeSupabase({
            chapters: [
              { slug: "london", updated_at: "2026-04-01T00:00:00Z", name: "London" },
              { slug: "mumbai", updated_at: null, name: "Mumbai" },
            ],
          }),
        ),
        now: fixedNow,
      },
    );
    const xml = await res.text();
    expect(xml).toContain("/chapters/london</loc>");
    expect(xml).toContain("<lastmod>2026-04-01</lastmod>");
    expect(xml).toContain("/chapters/mumbai</loc>");
    expect(xml).toContain("<lastmod>2026-05-10</lastmod>");

    const emptyRes = await handleSitemap(
      new Request("https://example.supabase.co/sitemap/chapters"),
      {
        env: () => undefined,
        createClient: vi.fn(() => makeSupabase({ chapters: null })),
      },
    );
    expect(await emptyRes.text()).toContain("</urlset>");
  });

  it("returns news sitemap covering updated_at, published_at, fallback today, and null articles", async () => {
    const res = await handleSitemap(
      new Request("https://example.supabase.co/sitemap?type=news"),
      {
        env: () => undefined,
        createClient: vi.fn(() =>
          makeSupabase({
            articles: [
              { id: "n1", updated_at: "2026-03-01T00:00:00Z", published_at: "2026-02-01T00:00:00Z" },
              { id: "n2", updated_at: null, published_at: "2026-02-15T00:00:00Z" },
              { id: "n3", updated_at: null, published_at: null },
            ],
          }),
        ),
        now: fixedNow,
      },
    );
    const xml = await res.text();
    expect(xml).toContain("/news/n1</loc>");
    expect(xml).toContain("<lastmod>2026-03-01</lastmod>");
    expect(xml).toContain("/news/n2</loc>");
    expect(xml).toContain("<lastmod>2026-02-15</lastmod>");
    expect(xml).toContain("/news/n3</loc>");
    expect(xml).toContain("<lastmod>2026-05-10</lastmod>");

    const emptyRes = await handleSitemap(
      new Request("https://example.supabase.co/sitemap/news"),
      {
        env: () => undefined,
        createClient: vi.fn(() => makeSupabase({ articles: null })),
        now: fixedNow,
      },
    );
    expect(await emptyRes.text()).toContain("</urlset>");
  });

  it("returns combined sitemap for non-index/chapters/news types", async () => {
    const res = await handleSitemap(
      new Request("https://example.supabase.co/sitemap?type=all"),
      {
        env: () => undefined,
        createClient: vi.fn(() =>
          makeSupabase({
            chapters: [
              { slug: "nj", updated_at: "2026-01-20T00:00:00Z" },
              { slug: "tx", updated_at: null },
            ],
            articles: [
              { id: "a1", updated_at: "2026-01-10T00:00:00Z", published_at: null },
              { id: "a2", updated_at: null, published_at: "2026-01-05T00:00:00Z" },
              { id: "a3", updated_at: null, published_at: null },
            ],
          }),
        ),
        now: fixedNow,
      },
    );
    const xml = await res.text();
    expect(xml).toContain("https://khadayataonline.com/</loc>");
    expect(xml).toContain("/chapters/nj</loc>");
    expect(xml).toContain("/chapters/tx</loc>");
    expect(xml).toContain("/news/a1</loc>");
    expect(xml).toContain("/news/a2</loc>");
    expect(xml).toContain("/news/a3</loc>");

    const nullDataRes = await handleSitemap(
      new Request("https://example.supabase.co/sitemap/main"),
      {
        env: () => undefined,
        createClient: vi.fn(() => makeSupabase({ chapters: null, articles: null })),
        now: fixedNow,
      },
    );
    expect(await nullDataRes.text()).toContain("https://khadayataonline.com/accessibility</loc>");
  });

  it("returns 500 JSON error on unexpected failure", async () => {
    const res = await handleSitemap(
      new Request("https://example.supabase.co/sitemap?type=chapters"),
      {
        env: () => undefined,
        createClient: () => {
          throw new Error("db down");
        },
      },
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Error: db down" });
  });
});
