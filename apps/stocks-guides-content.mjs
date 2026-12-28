// apps/stocks-guides-content.mjs: the guides' words (apps/stocks-guides.mjs renders them). Each fact about an issuer is
// written from that issuer's own page, linked in the guide's sources, as it read on the guide's `checked` day; change
// `checked` whenever the facts are checked again, because it is the page's "Checked on" line and its sitemap lastmod.
//
// ⚠ No live number (no count, price or gap), no advice, never "checker". Markup: [label](href) and `code` only.

const COINBASE_API = 'https://api.coinbase.com/v1/tokenized-stocks'
const BASE_LIST_DOC = 'https://docs.base.org/build-on-base/integrate-defi/integrate-tokenized-stocks'
const BASE_B20_DOC = 'https://docs.base.org/specifications/b20/tokenized-stocks'
const RH_CONTRACTS = 'https://docs.robinhood.com/chain/contracts'
const RH_STOCK_TOKENS = 'https://docs.robinhood.com/chain/stock-tokens'
const ONDO_ADDRESSES = 'https://docs.ondo.finance/addresses'
const ONDO_OVERVIEW = 'https://docs.ondo.finance/ondo-global-markets/overview'
const XSTOCKS_DOCS = 'https://docs.xstocks.fi'
// Where the contracts are: each product in this list has a "Contracts" button. The documentation has no such list.
const XSTOCKS_PRODUCTS = 'https://xstocks.fi/products'
const DINARI_DSHARE = 'https://docs.dinari.com/docs/what-is-dshare'
const DINARI_RELEASE = 'https://github.com/dinaricrypto/sbt-contracts/blob/main/releases/v0.4.0/dshare_factory.json'
const SEC_PEIRCE = 'https://www.sec.gov/newsroom/speeches-statements/peirce-statement-tokenized-securities-070925'

const DAY = '2026-12-17'
/** The three guides the owner approved on 23.12 (the glossary, why an agent checks, who needs a check), checked that day. */
const DAY_PRETRADE = '2026-12-23'

export const GUIDES = Object.freeze([
  {
    slug: 'tokenized-stocks-authorized-by-issuer',
    type: 'Article',
    checked: DAY,
    title: 'Which tokenized stocks are authorized by their issuer? · Proof of Stock',
    h1: 'Which tokenized stocks are authorized by their issuer?',
    description: 'A stock token is authorized by its issuer when its contract is on the issuer\'s own published list. Where those lists are, and the list of tokens that are not.',
    answer: 'A tokenized stock is authorized by its issuer when its exact contract is on that issuer\'s own published list: Coinbase\'s for Base, Robinhood\'s for Robinhood Chain, Ondo\'s and Dinari\'s for theirs. That is all "authorized" means on Proof of Stock. Tokens that copy a listed symbol or name without being on such a list are not authorized by the issuer; we publish them in [the Impostor Report](/impostors).',
    sections: [
      {
        h2: 'Where to see the authorized tokens',
        blocks: [
          {
            table: {
              head: ['Issuer', 'Chain we read', 'Its published list', 'Shown here'],
              rows: [
                ['Coinbase', 'Base', `[Coinbase tokenized stocks API](${COINBASE_API})`, '[/token/NVDA](/token/NVDA) and every ticker page, [/now](/now)'],
                ['Dinari', 'Base', `on chain, from [its factory](${DINARI_RELEASE})`, 'the ticker pages'],
                ['Robinhood', 'Robinhood Chain', `[Robinhood Chain contracts](${RH_CONTRACTS})`, 'the ticker pages, [/now](/now)'],
                ['Ondo', 'Robinhood Chain', `[Ondo addresses](${ONDO_ADDRESSES})`, 'the ticker pages'],
              ],
            },
          },
          { p: 'For a program: [/tokenlist.json](/tokenlist.json) lists the tokens on the issuers\' lists that we read, and the MCP tool [find_stock_token](/docs/reference/tools.md) returns them by ticker.' },
        ],
      },
      {
        h2: 'Tokens not authorized by the issuer',
        blocks: [
          { p: '[The Impostor Report](/impostors) is the public list of tokens that copy an issuer-listed symbol or name and are on no issuer\'s list: look-alikes, not authorized by the issuer. [/denylist.json](/denylist.json) is the same list for a program. See [what a look-alike token is](/guides/what-is-a-look-alike-token).' },
          { p: 'A token that is on no list we read is not thereby fake: it may be another issuer\'s product, such as an xStock, whose list we do not read. What we can say is whether it is on the lists we read.' },
        ],
      },
      {
        h2: 'What "authorized" does not mean',
        blocks: [
          { p: 'It says the issuer lists the contract. It says nothing about the issuer\'s terms, who may buy, what the holder owns, or the price; read those on the issuer\'s own site.' },
        ],
      },
    ],
    sources: [
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
      { label: 'Base: list tokenized stocks', url: BASE_LIST_DOC },
      { label: 'Robinhood Chain: contracts', url: RH_CONTRACTS, note: 'a matching ticker at another address is not a Robinhood stock token' },
      { label: 'Ondo: addresses', url: ONDO_ADDRESSES },
      { label: 'Dinari: what is a dShare', url: DINARI_DSHARE },
    ],
    faq: [
      { q: 'How do I know a stock token was issued with the issuer\'s permission?', a: 'Its exact contract address is on the issuer\'s own published list for that chain. Proof of Stock checks that against the list read minutes ago and shows it on each ticker page, such as /token/NVDA.' },
      { q: 'Is NVDAx authorized by its issuer?', a: 'NVDAx is an xStocks symbol, issued by Backed. It is authorized only at the addresses xStocks publishes. Proof of Stock does not read xStocks\' list, so it gives no answer for NVDAx.' },
      { q: 'Where is the list of tokens not authorized by the issuer?', a: 'The Impostor Report at /impostors lists the look-alikes we flagged on Base and Robinhood Chain; /denylist.json is the same list for a program.' },
      { q: 'Does authorized mean the token is a good buy?', a: 'No. It means only that the issuer lists the contract. Proof of Stock does not say what to buy.' },
    ],
    related: [{ label: 'The Impostor Report', href: '/impostors' }, { label: 'How to tell if a tokenized stock is authorized', href: '/guides/how-to-tell-a-fake-tokenized-stock' }],
  },
  {
    slug: 'how-to-tell-a-fake-tokenized-stock',
    type: 'HowTo',
    checked: DAY,
    title: 'Is a tokenized stock authorized by its issuer? How to tell · Proof of Stock',
    h1: 'How to tell if a tokenized stock is authorized by its issuer',
    description: 'A stock token is authorized by its issuer only if its exact contract is on the issuer\'s own published list. How to check that, step by step, before buying.',
    answer: 'A tokenized stock is authorized by its issuer only if its exact contract address is on the issuer\'s own published list for that chain; that is what "authorized" means here. The symbol, the name and the logo prove nothing: anyone can deploy a token called NVDAc or TSLA without the issuer\'s permission. Compare the full address with the issuer\'s list, or open the share\'s ticker page, for example [/token/NVDA](/token/NVDA).',
    stepsTitle: 'Check a stock token in five steps',
    steps: [
      { name: 'Get the full contract address', text: 'Copy the whole address from the wallet, the swap screen or the explorer, not the symbol. Two tokens can share a symbol and a name; they never share an address on one chain.' },
      { name: 'Find the issuer\'s own list for that chain', text: `On Base, Coinbase publishes its tokens at [its tokenized stocks API](${COINBASE_API}), documented by [Base](${BASE_LIST_DOC}). On Robinhood Chain, Robinhood publishes [its contracts page](${RH_CONTRACTS}). Ondo links its token list from [its addresses page](${ONDO_ADDRESSES}).` },
      { name: 'Compare every character of the address', text: 'A look-alike often copies the first and last characters of the real address. Compare all 42 characters, or let a program compare them: [verify_stock_tokens](/docs/reference/tools.md) over MCP, or `GET /verify?chain=base&address=0x…`.' },
      { name: 'Check that the chain backs the listing', text: 'An issuer\'s list can be wrong for a while. Proof of Stock also checks that the issuer\'s factory created the contract, and holds a brand-new listing for some hours before it gives a verdict. See [how we check](/docs/explanation/methodology.md).' },
      { name: 'Before buying, dry-run the purchase', text: 'A real token can still be paused by its issuer, trade far from the share\'s price, or sit in a thin pool. [simulate_buy](/docs/how-to/check-before-buy.md) quotes your size and dry-runs the swap without signing anything.' },
    ],
    sections: [
      {
        h2: 'Why the symbol and the name prove nothing',
        blocks: [
          { p: 'Creating a token is permissionless on Base and Robinhood Chain. A copy can carry the same symbol, the same name and the same logo as the issuer\'s token; only its address differs. Robinhood\'s own [contracts page](' + RH_CONTRACTS + ') says the same: a matching ticker at another address is not a Robinhood stock token.' },
          { p: 'Proof of Stock calls such a copy a look-alike: see [what a look-alike token is](/guides/what-is-a-look-alike-token). The ones we flagged are listed per share on its ticker page and all together in [the Impostor Report](/impostors).' },
        ],
      },
      {
        h2: 'Where each issuer lists its contracts',
        blocks: [{
          table: {
            head: ['Issuer', 'Chain we read', 'Its own list'],
            rows: [
              ['Coinbase', 'Base', `[api.coinbase.com/v1/tokenized-stocks](${COINBASE_API})`],
              ['Dinari', 'Base', `its DShareFactory on chain, named in [Dinari's release file](${DINARI_RELEASE})`],
              ['Robinhood', 'Robinhood Chain', `[docs.robinhood.com/chain/contracts](${RH_CONTRACTS})`],
              ['Ondo', 'Robinhood Chain', `the CSV linked from [docs.ondo.finance/addresses](${ONDO_ADDRESSES})`],
            ],
          },
        }],
      },
    ],
    sources: [
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API, note: 'the list of Coinbase\'s tokens on Base' },
      { label: 'Base: list tokenized stocks', url: BASE_LIST_DOC },
      { label: 'Robinhood Chain: contracts', url: RH_CONTRACTS },
      { label: 'Ondo: addresses', url: ONDO_ADDRESSES },
    ],
    faq: [
      { q: 'Is a token authorized by the issuer if it has the right symbol?', a: 'No. The symbol and the name are chosen by whoever deploys the token. Only the exact contract address on the issuer\'s own published list shows that the issuer authorized it.' },
      { q: 'Where do I find the real contract address of a stock token?', a: 'On the issuer\'s own list for that chain: Coinbase\'s tokenized stocks API for Base, Robinhood\'s contracts page for Robinhood Chain, Ondo\'s addresses page. Proof of Stock\'s ticker pages, such as /token/NVDA, show every issuer-listed contract for a share.' },
      { q: 'Can an AI agent check a stock token before buying?', a: 'Yes. The Proof of Stock MCP server answers verify_stock_tokens for an address and find_stock_token for a ticker, against the issuers\' own lists, with no key. check_before_buy adds a dry run and spending limits.' },
      { q: 'What does it mean if a token is not on the issuer\'s list?', a: 'That it is not authorized by that issuer. It may be another issuer\'s product or a copy; Proof of Stock flags copies of listed symbols and names as look-alikes and lists them in the Impostor Report.' },
    ],
    related: [{ label: 'What a look-alike token is', href: '/guides/what-is-a-look-alike-token' }, { label: 'Find a stock token\'s contract address', href: '/guides/stock-token-contract-address' }],
  },
  {
    slug: 'stock-token-issuers-compared',
    type: 'Article',
    checked: DAY,
    title: 'xStocks vs Ondo vs Robinhood vs Coinbase stock tokens, compared · Proof of Stock',
    h1: 'xStocks, Robinhood, Coinbase, Ondo and Dinari stock tokens compared',
    description: 'Who issues each tokenized stock, on which chains, with which symbol suffix, and where each issuer publishes its contract list. From the issuers\' own pages.',
    answer: 'Each issuer\'s stock tokens are a different product from a different company: Coinbase\'s end in "c" (NVDAc) and live on Base; Robinhood\'s carry the plain ticker on Robinhood Chain; xStocks end in "x" (NVDAx) and are issued by Backed on several chains, not Base; Ondo\'s end in "on" (TSLAon); Dinari\'s dShares are on several chains including Base. A token is authorized by one of them only at an address on that issuer\'s own published list.',
    sections: [
      {
        h2: 'The issuers side by side',
        blocks: [
          {
            table: {
              caption: `As each issuer describes its product on its own pages, checked on ${DAY}. Not a recommendation of any of them.`,
              head: ['Issuer', 'Symbol', 'Chains', 'Where its contract list is', 'Proof of Stock reads it'],
              rows: [
                ['Coinbase', '`NVDAc`, `TSLAc`', 'Base', `[Coinbase's tokenized stocks API](${COINBASE_API})`, 'Yes, on Base'],
                ['Robinhood', '`NVDA`, `TSLA`', 'Robinhood Chain (chain 4663)', `[Robinhood Chain contracts](${RH_CONTRACTS})`, 'Yes, on Robinhood Chain'],
                ['Ondo Global Markets', '`TSLAon`', 'Ethereum, BNB Chain, Solana and others, Robinhood Chain among them', `[Ondo addresses](${ONDO_ADDRESSES})`, 'Yes, on Robinhood Chain'],
                ['Dinari', 'dShares', 'Several, Base among them', `no keyless list; on chain from [its factory](${DINARI_RELEASE})`, 'Yes, on Base'],
                ['xStocks (Backed)', '`NVDAx`, `TSLAx`', 'Ethereum, Solana, Arbitrum and others; Base is not among them', `[xStocks products](${XSTOCKS_PRODUCTS}), under Contracts`, 'No'],
              ],
            },
          },
          { p: 'What a holder owns differs by issuer and is set by each issuer\'s own terms: read them on its site. The SEC\'s Commissioner Peirce [put it plainly](' + SEC_PEIRCE + ') in July 2025: tokenized securities are still securities.' },
        ],
      },
      {
        h2: 'Common mix-ups',
        blocks: [{
          list: [
            'NVDAx and NVDAc are two different products: NVDAx is an xStock issued by Backed, NVDAc is Coinbase\'s token on Base. Neither is the other\'s, and a token named NVDAx on Base is not on xStocks\' list of chains.',
            'Robinhood\'s tokens use the plain ticker, so the symbol alone tells you least on Robinhood Chain: check the address against [Robinhood\'s contracts page](' + RH_CONTRACTS + ').',
            'One share can have several issuer tokens at once on one chain (Robinhood\'s and Ondo\'s on Robinhood Chain, for example). Each is real at its own address; the [ticker page](/token/TSLA) lists them together.',
          ],
        }],
      },
    ],
    sources: [
      { label: 'Base: tokenized stocks on Base (B20)', url: BASE_B20_DOC },
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
      { label: 'Robinhood Chain: stock tokens', url: RH_STOCK_TOKENS },
      { label: 'Robinhood Chain: contracts', url: RH_CONTRACTS },
      { label: 'Ondo Global Markets: overview', url: ONDO_OVERVIEW },
      { label: 'Ondo: addresses', url: ONDO_ADDRESSES },
      { label: 'xStocks: products and their contracts', url: XSTOCKS_PRODUCTS },
      { label: 'xStocks documentation', url: XSTOCKS_DOCS },
      { label: 'Dinari: what is a dShare', url: DINARI_DSHARE },
      { label: 'SEC, Commissioner Peirce: tokenized securities (9 July 2025)', url: SEC_PEIRCE },
    ],
    faq: [
      { q: 'What is the difference between xStocks and Coinbase stock tokens?', a: 'They are issued by different companies: xStocks by Backed, with symbols ending in x, on chains such as Ethereum and Solana; Coinbase\'s stock tokens end in c and are on Base. Each is real only at an address on its own issuer\'s list.' },
      { q: 'Are Robinhood stock tokens on Base?', a: 'No. Robinhood publishes its stock tokens for Robinhood Chain (chain 4663). A token on Base that calls itself a Robinhood stock token is not on Robinhood\'s list.' },
      { q: 'Does Proof of Stock check xStocks?', a: 'Not today. It reads Coinbase\'s and Dinari\'s lists on Base and Robinhood\'s and Ondo\'s lists on Robinhood Chain.' },
      { q: 'Which stock token is the best one to buy?', a: 'Proof of Stock does not say. It shows which contracts each issuer lists, their prices with their age and a dry run of a purchase; the choice is yours.' },
    ],
    related: [{ label: 'How to tell a fake tokenized stock', href: '/guides/how-to-tell-a-fake-tokenized-stock' }, { label: 'Tokenized stocks on Base: what you can check', href: '/guides/tokenized-stocks-on-base' }],
  },
  {
    slug: 'what-is-a-look-alike-token',
    type: 'Article',
    checked: DAY,
    title: 'What is a look-alike token? Fake copies of stock tokens · Proof of Stock',
    h1: 'What is a look-alike token?',
    description: 'A look-alike token copies the symbol or the name of an issuer\'s stock token at a different contract address. How they are found and why they matter to an agent.',
    answer: 'A look-alike token is a contract that copies the symbol or the name of an issuer\'s stock token, such as NVDAc or TSLA, but is not on that issuer\'s own published list, so it is not authorized by the issuer. It can look identical in a wallet or a swap screen; only its contract address differs. Proof of Stock flags look-alikes on Base and Robinhood Chain and publishes them in [the Impostor Report](/impostors) and [/denylist.json](/denylist.json).',
    sections: [
      {
        h2: 'How a look-alike is flagged',
        blocks: [
          { p: 'A token is flagged when it is not on an issuer\'s list and its symbol or name copies one that is:' },
          {
            table: {
              head: ['Kind', 'What it copies'],
              rows: [
                ['Issuer\'s symbol', 'the exact symbol of an issuer-listed token, for example `NVDAc`'],
                ['Issuer\'s name', 'the issuer\'s naming of the token, for example "… Robinhood Token"'],
                ['Ticker', 'the share\'s ticker inside its own symbol'],
              ],
            },
          },
          { p: 'A flag says what the contract copies and when it was first seen. It is not a claim about who deployed it or why. The method is in [how we check](/docs/explanation/methodology.md).' },
        ],
      },
      {
        h2: 'Why it matters to an AI agent',
        blocks: [
          { p: 'An agent that searches a market by symbol gets every token with that symbol, the issuer\'s and the copies, often with the copy first. The safe order is the reverse: get the issuer\'s address first ([find_stock_token](/docs/reference/tools.md)), then trade only that address. [The pre-trade guard](/docs/how-to/check-before-listing.md) refuses an address that is not on the issuer\'s list before anything is signed.' },
        ],
      },
    ],
    sources: [
      { label: 'Robinhood Chain: contracts', url: RH_CONTRACTS, note: 'a matching ticker at another address is not a Robinhood stock token' },
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
      { label: 'Ondo: addresses', url: ONDO_ADDRESSES },
    ],
    faq: [
      { q: 'Is a look-alike token a scam?', a: 'It is not authorized by the issuer, whatever its creator intended. Proof of Stock says only what it copies and when it was first seen; it never says who made it or why.' },
      { q: 'Where can I see the look-alikes of one stock?', a: 'On its ticker page, for example /token/NVDA, under "Known look-alikes", and for every share in the Impostor Report at /impostors.' },
      { q: 'Can a program read the look-alike list?', a: 'Yes. /denylist.json lists the flagged contracts, /api/impostors gives them with what each copies, and the MCP tool list_recent_impostors returns the newest.' },
    ],
    related: [{ label: 'How to tell a fake tokenized stock', href: '/guides/how-to-tell-a-fake-tokenized-stock' }, { label: 'The Impostor Report', href: '/impostors' }],
  },
  {
    slug: 'stock-token-contract-address',
    type: 'HowTo',
    checked: DAY,
    title: 'How to find a stock token\'s official contract address · Proof of Stock',
    h1: 'How to find a stock token\'s contract address',
    description: 'The official contract address of a tokenized stock such as NVDAc or TSLA: where each issuer publishes it, and how to look it up by ticker on Proof of Stock.',
    answer: 'A stock token\'s official contract address is the one on its issuer\'s own list for that chain. On Proof of Stock, open /token/ followed by the ticker, for example [/token/TSLA](/token/TSLA): it lists every issuer-listed contract for the share, with the issuer and the chain, read from the issuers\' lists minutes ago.',
    stepsTitle: 'Look up a contract address by ticker',
    steps: [
      { name: 'Open the ticker page', text: 'Go to /token/<TICKER>, for example [/token/NVDA](/token/NVDA). An issuer\'s own symbol works too: /token/NVDAc leads to the same page.' },
      { name: 'Pick the issuer and the chain', text: 'Each card names its issuer (Coinbase, Robinhood, Ondo, Dinari) and its chain (Base, Robinhood Chain), with the full contract address and its verdict.' },
      { name: 'Copy the full address', text: 'Copy it from the card. Before you buy, compare it with the address your wallet or swap screen shows, all of it.' },
      { name: 'From code', text: '`GET /api/find?q=NVDA` or the MCP tool [find_stock_token](/docs/reference/tools.md) return the same addresses as JSON, with the list each came from.' },
    ],
    sections: [
      {
        h2: 'The issuers\' own lists',
        blocks: [
          { p: `Coinbase (Base): [its tokenized stocks API](${COINBASE_API}), described in [Base's documentation](${BASE_LIST_DOC}). Robinhood (Robinhood Chain): [its contracts page](${RH_CONTRACTS}). Ondo: the token list linked from [its addresses page](${ONDO_ADDRESSES}). xStocks: [its products page](${XSTOCKS_PRODUCTS}), under Contracts for each product; Proof of Stock does not read it.` },
          { p: 'An address from a block explorer search, a token list or a social post is not the official one until it matches the issuer\'s list.' },
        ],
      },
    ],
    sources: [
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
      { label: 'Base: list tokenized stocks', url: BASE_LIST_DOC },
      { label: 'Robinhood Chain: contracts', url: RH_CONTRACTS },
      { label: 'Ondo: addresses', url: ONDO_ADDRESSES },
      { label: 'xStocks: products and their contracts', url: XSTOCKS_PRODUCTS },
    ],
    faq: [
      { q: 'What is the contract address of NVDAc on Base?', a: 'The one on Coinbase\'s list. Proof of Stock shows it on /token/NVDA, read from Coinbase\'s tokenized stocks API.' },
      { q: 'Can I trust a contract address from a block explorer?', a: 'Not on its own. A block explorer shows every token, including copies. The address is the issuer\'s only if it is on the issuer\'s own list.' },
      { q: 'Why does one stock have several contract addresses?', a: 'Several issuers can each issue a token of the same share, on the same chain or on different chains. Each is a separate product at its own address.' },
    ],
    related: [{ label: 'Issuers compared', href: '/guides/stock-token-issuers-compared' }, { label: 'How to tell a fake tokenized stock', href: '/guides/how-to-tell-a-fake-tokenized-stock' }],
  },
  {
    slug: 'tokenized-stocks-on-base',
    type: 'Article',
    checked: DAY,
    title: 'Are tokenized stocks on Base safe? What you can check · Proof of Stock',
    h1: 'Tokenized stocks on Base: what you can check before buying',
    description: 'What you can check about a tokenized stock on Base before buying: the issuer\'s list, its transfer rules, its price against the issuer\'s, and pool depth.',
    answer: 'Whether a tokenized stock on Base is safe for you depends on its issuer\'s terms and on your own situation, which no website can judge. What can be checked before a purchase is factual: that the contract is on Coinbase\'s or Dinari\'s own list, that the issuer\'s transfer rules allow the transfer, how far the on-chain price is from the issuer\'s reference and how old that reference is, and how deep the pool is at your size.',
    sections: [
      {
        h2: 'Four checks before a purchase',
        blocks: [{
          table: {
            head: ['Check', 'What it answers', 'Where to read it'],
            rows: [
              ['Issuer list', 'Is this exact contract the issuer\'s token?', '[/token/NVDA](/token/NVDA), `verify_stock_tokens`'],
              ['Transfer rules', 'Do the issuer\'s on-chain rules allow this transfer? Coinbase\'s tokens use Base\'s B20 standard, which can pause or restrict transfers.', '`check_before_buy`, [B20 on Base](' + BASE_B20_DOC + ')'],
              ['Price and its age', 'How far is the pool price from the issuer\'s reference, and when was that reference published?', '[/now](/now), the ticker page'],
              ['Depth at your size', 'What does a purchase of your size actually get?', '`simulate_buy`, [/demo](/demo)'],
            ],
          },
        }],
      },
      {
        h2: 'What the issuer says',
        blocks: [
          { p: `Base documents Coinbase's tokenized stocks, who may hold them and their B20 rules on [its own pages](${BASE_B20_DOC}). Read the issuer's terms before buying: who may buy, what a token gives its holder, and what the issuer may pause or restrict.` },
          { p: 'While the US market is closed, the issuer\'s reference is the last one it published, so a gap then is measured against an old price; the ticker pages and /now say how old.' },
        ],
      },
    ],
    sources: [
      { label: 'Base: tokenized stocks on Base (B20)', url: BASE_B20_DOC },
      { label: 'Base: list tokenized stocks', url: BASE_LIST_DOC },
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
      { label: 'SEC, Commissioner Peirce: tokenized securities (9 July 2025)', url: SEC_PEIRCE },
    ],
    faq: [
      { q: 'Are tokenized stocks on Base safe?', a: 'That depends on the issuer\'s terms and your situation, which Proof of Stock does not judge. It checks facts: the issuer\'s list, the transfer rules, the price against the issuer\'s reference with its age, and the depth at your size.' },
      { q: 'Who issues tokenized stocks on Base?', a: 'Proof of Stock reads two issuers\' lists on Base: Coinbase\'s, whose symbols end in c (NVDAc), and Dinari\'s dShares.' },
      { q: 'Can a stock token on Base be paused?', a: 'Yes. Base\'s documentation describes B20 tokens whose issuer can pause or restrict transfers. check_before_buy reads those rules for the buyer before a purchase.' },
    ],
    related: [{ label: 'Issuers compared', href: '/guides/stock-token-issuers-compared' }, { label: 'Check before you buy', href: '/docs/how-to/check-before-buy.md' }],
  },
  {
    slug: 'tokenized-stocks-glossary',
    type: 'Article',
    checked: DAY_PRETRADE,
    title: 'Tokenized stocks glossary: the words an agent needs before it buys · Proof of Stock',
    h1: 'Tokenized stocks glossary',
    description: 'Plain definitions of tokenized stock, issuer list, look-alike, pre-trade check, dry run, guard, x402 and the other words used across Proof of Stock.',
    answer: 'Each word below is used on this site in one sense only. Where a page explains it in full, the definition links it.',
    // A glossary: each word a DefinedTerm in the JSON-LD (apps/stocks-seo.mjs guideJsonLd), at its own anchor on the page.
    terms: [
      { term: 'Tokenized stock', text: 'A token on a blockchain that gives economic exposure to a share of a real company, on the terms its issuer publishes. It is not necessarily the share itself, and one token need not equal one share. It is the issuer\'s only when the issuer lists that exact contract.' },
      { term: 'Real-world asset (RWA)', text: 'Anything that exists off the chain, such as a share, a bond or a fund, represented by a token on it. Tokenized stocks are one kind.' },
      { term: 'Issuer', text: 'The company that creates a tokenized stock and publishes which contracts are its own, such as Coinbase on Base or Robinhood on Robinhood Chain.' },
      { term: 'Issuer list (registry)', text: 'The issuer\'s own published list of its contracts. It is the only source that can say a token is the issuer\'s: a name or a symbol cannot. [Which tokenized stocks are authorized by the issuer](/guides/tokenized-stocks-authorized-by-issuer).' },
      { term: 'Contract address', text: 'The exact address of a token on its chain. Two tokens may share a name; they never share an address. [Finding a stock token\'s contract address](/guides/stock-token-contract-address).' },
      { term: 'Look-alike (impostor)', text: 'A token whose symbol or name copies a listed one but whose contract the issuer does not list. [What is a look-alike token](/guides/what-is-a-look-alike-token).' },
      { term: 'Listed, not listed, held', text: 'Our three answers about a contract: on the issuer\'s list; not on it; or on it but not yet backed by the chain or still in its waiting time, so neither listed nor not listed for now.' },
      { term: 'Reference price', text: 'The price the chain\'s price is held against, with its time, as each issuer\'s own API gives it. On Base, the net asset value per token in Coinbase\'s list, which is the last Chainlink value, not a live bid or ask; a token without one has no reference. On Robinhood Chain, the midpoint of the bid and the ask for the token in Robinhood\'s own price list.' },
      { term: 'Premium', text: 'How far the token\'s price on the chain sits above or below its reference price.' },
      { term: 'Liquidity and sell-back', text: 'Whether the pools can take a buy of your size, and what selling the token straight back would pay.' },
      { term: 'Dry run', text: 'The very swap your agent would send, simulated against the chain\'s current state, unsigned and never sent, to see if it would fill or would revert.' },
      { term: 'Pre-trade check', text: 'Everything above, done before a buy is signed. Its answer is allow, deny or unknown.' },
      { term: 'Allow, deny, unknown', text: 'Allow: the issuer\'s token and every rule you set held. Deny: a look-alike, or a rule failed. Unknown: a source is stale or cannot say; a rule that could not be checked is never an allow.' },
      { term: 'Guard', text: 'Our package, `@proofofstock/guard`, that holds an agent to its limits in the agent\'s own code and refuses a token the issuer did not list. [Pre-trade guard](/docs/how-to/check-before-listing.md).' },
      { term: 'Transfer rules (B20)', text: 'On Base, the rules an issuer\'s token carries on the chain: open, restricted or paused.' },
      { term: 'MCP server', text: 'A server that speaks the Model Context Protocol, so an AI agent can call its tools directly. Ours is public and read-only. [Connect an agent](/docs/tutorials/connect-an-agent.md).' },
      { term: 'x402', text: 'A way to pay for one call over HTTP, here in USDC on Base, with no account. [Pricing](/pricing).' },
      { term: 'Anchor', text: 'A daily timestamp of our records in Bitcoin, so what we said cannot be changed later. [Verify an anchor](/docs/how-to/verify-an-anchor.md).' },
    ],
    sections: [],
    sources: [
      { label: 'Robinhood Chain: stock tokens', url: RH_STOCK_TOKENS },
      { label: 'Base: list tokenized stocks', url: BASE_LIST_DOC },
      { label: 'Base: tokenized stocks on Base (B20)', url: BASE_B20_DOC },
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
    ],
    faq: [
      { q: 'Is a token with the right name the real one?', a: 'No. Only the issuer\'s own list, by contract address, says which token is the issuer\'s.' },
      { q: 'Does an allow mean the stock is a good buy?', a: 'No. It means the token is the issuer\'s and your rules held. It is not investment advice.' },
    ],
    related: [{ label: 'Why an agent checks before a trade', href: '/guides/why-an-agent-checks-before-a-trade' }, { label: 'Who needs a pre-trade check', href: '/guides/who-needs-a-pre-trade-check' }],
  },
  {
    slug: 'why-an-agent-checks-before-a-trade',
    type: 'Article',
    checked: DAY_PRETRADE,
    title: 'Why an AI agent should check a tokenized stock before it buys · Proof of Stock',
    h1: 'Why an agent checks before a trade',
    description: 'A name proves nothing on chain, prices drift, pools can be thin and a swap can revert. What a pre-trade check catches before your agent signs.',
    answer: 'An AI agent that buys a tokenized stock signs a transaction it cannot take back. A person might notice that something looks off; a program sees only what it is given. A pre-trade check gives it what it needs to know before it signs.',
    sections: [
      { h2: 'A name proves nothing', blocks: [{ p: 'Anyone can deploy a token called after a company, with the same symbol. A search, a token list or a chat message can hand the agent such a token. Only the issuer\'s own list, by contract address, says which one is real. A check reads that list, not the name.' }] },
      { h2: 'The price on the chain is not the issuer\'s', blocks: [{ p: 'A token\'s price in a pool can drift from the reference price its issuer publishes (on Base, Coinbase\'s net asset value, a Chainlink value; on Robinhood Chain, Robinhood\'s own bid and ask), most of all when the stock market is closed. An agent that sees only the pool\'s price can overpay without knowing it. A check puts the two side by side, each with its time and source.' }] },
      { h2: 'Your size is not the quote\'s size', blocks: [{ p: 'A quote for a small buy says little about a large one in a thin pool. A check quotes the buy at the size the agent means to make, and what selling straight back would pay.' }] },
      { h2: 'A swap can fail after it is signed', blocks: [{ p: 'A token can be paused, or refuse a wallet. A signed swap that reverts still costs gas and time. A dry run simulates the very swap against the chain\'s current state, unsigned and never sent, and shows whether it would fill or revert.' }] },
      { h2: 'Limits belong in the agent\'s code', blocks: [{ p: 'An agent should not be able to talk itself past the limits you set. The guard holds them in the agent\'s own code: a token the issuer did not list is refused, and a check that cannot be made fails closed.' }] },
      { h2: 'What a check does not do', blocks: [{ p: 'It does not pick stocks, does not say a price is fair and does not trade. It answers whether this token and this buy are what the agent thinks they are. Not investment advice.' }] },
    ],
    sources: [
      { label: 'Robinhood Chain: stock tokens', url: RH_STOCK_TOKENS },
      { label: 'Base: list tokenized stocks', url: BASE_LIST_DOC },
      { label: 'Base: tokenized stocks on Base (B20)', url: BASE_B20_DOC },
    ],
    faq: [
      { q: 'Can an agent check on its own, without a service?', a: 'It can read the issuer\'s list itself; the guard does exactly that beside our answer. A check adds the price, the size, the dry run and the look-alikes in one answer.' },
      { q: 'What happens when a source is down?', a: 'The answer is unknown, with the reason, and an unknown is never an allow.' },
    ],
    related: [{ label: 'Tokenized stocks glossary', href: '/guides/tokenized-stocks-glossary' }, { label: 'Check before a buy', href: '/docs/how-to/check-before-buy.md' }],
  },
  {
    slug: 'who-needs-a-pre-trade-check',
    type: 'Article',
    checked: DAY_PRETRADE,
    title: 'Who uses a pre-trade check for tokenized stocks · Proof of Stock',
    h1: 'Who needs a pre-trade check',
    description: 'Agent builders, wallets, screeners, token lists and issuers: what each one asks Proof of Stock before a tokenized stock changes hands, and where to start.',
    answer: 'Anyone whose program, or whose users, may buy a tokenized stock without a person looking at the contract: people who build AI agents, wallets, screeners and token lists, trading bots, issuers, integrators and resellers.',
    sections: [
      { h2: 'People who build AI agents', blocks: [{ p: 'An agent that buys asks before it signs: is this the issuer\'s token, what does my size get, would the swap go through, and does it fit my limits. Start with [Connect an agent](/docs/tutorials/connect-an-agent.md) and the tool `check_before_buy`, then add the [guard](/docs/how-to/check-before-listing.md) so the limits live in the agent\'s own code.' }] },
      { h2: 'Wallets', blocks: [{ p: 'A wallet can warn before its user signs a swap into a look-alike. The [look-alike list](/denylist.json) and the [widget](/docs/how-to/embed-the-widget.md) show the issuer\'s verdict beside the token.' }] },
      { h2: 'Screeners and token lists', blocks: [{ p: 'A screener or a list that shows tokenized stocks can leave out tokens the issuers do not list. The [token list](/tokenlist.json) holds only issuer-listed tokens that trade in a pool; the impostor list is a blocklist to import.' }] },
      { h2: 'Trading bots', blocks: [{ p: 'A bot that routes a swap can dry-run it first and refuse a token whose transfers are paused. [Check before a buy](/docs/how-to/check-before-buy.md).' }] },
      { h2: 'Issuers', blocks: [{ p: 'An issuer can point its users to one page per share that shows its real contracts beside the look-alikes, such as [/token/NVDA](/token/NVDA), and to the [Impostor Report](/impostors).' }] },
      { h2: 'Integrators and resellers', blocks: [{ p: 'Serving our answers to other agents or users is welcome. [Integrators and resellers](/integrators) has the three rules and how to ask for a partner key at hello@proofofstock.com.' }] },
    ],
    sources: [
      { label: 'Coinbase tokenized stocks API', url: COINBASE_API },
      { label: 'Robinhood Chain: contracts', url: RH_CONTRACTS },
    ],
    faq: [
      { q: 'Do I need an account?', a: 'No. The MCP server and the HTTP API need no key and no account. Past the free limit, a call can be paid with x402; see /pricing.' },
      { q: 'Does Proof of Stock buy for my users?', a: 'No. It never trades or signs; your users buy in their own wallets.' },
    ],
    related: [{ label: 'Why an agent checks before a trade', href: '/guides/why-an-agent-checks-before-a-trade' }, { label: 'Integrators and resellers', href: '/integrators' }],
  },
])
