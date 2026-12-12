### Changed
- **Every section says what it is to a search engine** (SEO structure, 12.12). The site's sections (`/`, `/now`,
  `/impostors`, `/demo`, `/docs/`, `/api`, `/history`, `/status`) each get a title that names what the page gives, in
  the form "What you find · Proof of Stock" ("History" and "Status" alone said nothing), and a meta description of 120 to
  160 characters, the length a search result shows; og:title and og:description say the same. The docs home is no
  longer titled by its README heading or described by a first line cut mid-sentence. The Impostor Report names the most
  copied stocks only while its description fits.
- **The sitemap names the site's structure, not every file.** The sections come first, in the header's order, each with
  a `lastmod` (the release for the home, the docs, `/demo` and `/api`; the day it is built for the live ones), then
  the key docs, then one `/token/<TICKER>` page per listed share. No URL in it carries a query: a passport by its short
  link (`/?base=NVDAc`) is a view of the home, and its share's `/token` page is the page of its own. The changelog, the
  legal page and the narrower how-tos stay linked from the docs, out of the sitemap.
- The site's JSON-LD `WebSite` is also known as `proofofstock`.
