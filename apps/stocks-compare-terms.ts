// apps/stocks-compare-terms.ts: what a holder of each issuer's token holds, in the words of a person, for the terms
// table of /compare/<TICKER>. The one place these facts are written.
//
// ⚠ EVERY FILLED CELL NAMES ITS DOCUMENT, WHERE IN IT, AND THE DAY IT WAS READ. The type asks for at least one source, and
//   apps/compare-page.test.mjs asks for its address and its dates.
// ⚠ A FACT NOT FOUND IS A CELL OF ITS OWN (`found: false`), with the document it was looked for in. It is shown empty, as
//   "not found", never filled with a guess and never left out.
// ⚠ ONE OR TWO SHORT SENTENCES A CELL, but never without what would mislead if missing: a claim limited to the token's own
//   property, checks that not every buyer passes, who gets a dividend.
// ⚠ A DRAWBACK STANDS ON BOTH SIDES OR ON NEITHER. Before a cell says what an issuer may do to its holders, the other
//   issuer's document is read for the same thing: a page that ranks nobody in words can still do it by leaving one out.
//   What both say is written once, in `both`.
// ⚠ PARAPHRASE ONLY, from the issuer's own document: never a news article, never a quotation, never a ranking.
// ⚠ `readFor` IS THE STOCK THE DOCUMENT WAS READ FOR. Coinbase publishes one prospectus per stock and Robinhood one set
//   of final terms per stock; only NVIDIA's were read. On any other stock's page those cells say so.

/** The two issuers the page compares. */
export type IssuerId = 'coinbase' | 'robinhood'

/** A document of an issuer, as it was read. */
export interface Doc {
  /** What it is, for a reader. */
  title: string
  /** Its address on the issuer's own site. */
  url: string
  /** The document's own date (YYYY-MM-DD), or null when it carries none. */
  dated: string | null
  /** The day it was read (YYYY-MM-DD). */
  read: string
  /** The ticker it was read for, when the issuer publishes one per stock; null when it covers every stock. */
  readFor: string | null
}
/** A document and the place in it: "PDF pages", because the numbers printed on Robinhood's pages differ from the file's. */
export interface Source { doc: Doc, where: string }
/** A fact, with at least one source. */
export interface Fact { found: true, text: string, sources: readonly [Source, ...Source[]] }
/** A fact looked for and not found: where it was looked for. */
export interface NotFound { found: false, lookedIn: readonly [Doc, ...Doc[]] }
export type Cell = Fact | NotFound
/** One line of the table: the question, and each issuer's answer. */
export interface TermsRow {
  id: string
  label: string
  /** The answer in a few words, for the top of the page. */
  short?: Readonly<Record<IssuerId, string>>
  /** What both documents say, said once over the two cells; each cell's own sources back it. */
  both?: string
  cells: Readonly<Record<IssuerId, Cell>>
}

const READ = '2026-12-27'

export const DOCS = {
  coinbaseProspectus: {
    title: 'Prospectus for the NVIDIA token', dated: '2026-08-04', read: READ, readFor: 'NVDA',
    url: 'https://assets.ctfassets.net/o10es7wu5gm1/7N224uw3q8ouQcHhuzs9rx/c0326c67068da144f47db1c4b66a1ee5/Coinbase_Onchain_SPV_Ltd_-_Prospectus__NVDA__-_FSRA_VERSION.pdf',
  },
  coinbasePage: { title: 'Coinbase\'s tokenize page', dated: null, read: READ, readFor: null, url: 'https://www.coinbase.com/tokenize' },
  robinhoodProspectus: {
    title: 'Base prospectus with supplement', dated: '2026-11-09', read: READ, readFor: null,
    url: 'https://cdn.robinhood.com/assets/robinhood/legal/rhj_base_prospectus_supplement_09_november_2026.pdf',
  },
  robinhoodFinalTerms: {
    title: 'Final terms for the NVIDIA token', dated: '2026-06-25', read: READ, readFor: 'NVDA',
    url: 'https://cdn.robinhood.com/assets/robinhood/legal/rhj_final_terms_for_tokenised_debt_securities_linked_to_nvidia.pdf',
  },
} as const satisfies Record<string, Doc>

const fact = (text: string, ...sources: [Source, ...Source[]]): Fact => ({ found: true, text, sources })
const notFound = (...lookedIn: [Doc, ...Doc[]]): NotFound => ({ found: false, lookedIn })
const cbp = (where: string): Source => ({ doc: DOCS.coinbaseProspectus, where })
const rhp = (where: string): Source => ({ doc: DOCS.robinhoodProspectus, where })
const rhf = (where: string): Source => ({ doc: DOCS.robinhoodFinalTerms, where })

/**
 * The table's rows. `short` is the row's answer in a few words, for the short answer at the top of the page: it says
 * nothing its cell does not, and it ranks nobody.
 */
export const TERMS: readonly TermsRow[] = [
  {
    id: 'hold', label: 'What you hold',
    short: { coinbase: 'A part of a trust that holds the shares', robinhood: 'The issuer\'s debt to you, backed by shares' },
    both: 'It is not the share itself, and it is not for US persons.',
    cells: {
      coinbase: fact('A part of a trust that holds the shares. It is not a debt. The firm that keeps the shares may not lend them.', cbp('PDF pages 14, 16, 18, 39, 51, 72 and 106')),
      robinhood: fact('The issuer\'s debt to you, backed by shares. It follows their price and gives no right in them. The issuer may lend them out and hold other assets instead.', rhp('PDF pages 96, 97, 100 and 152'), rhf('PDF page 5')),
    },
  },
  {
    id: 'claim', label: 'The issuer, and what you can claim',
    both: 'You can claim only what the issuer holds for this token, after taxes and costs, and nothing else it owns.',
    cells: {
      coinbase: fact('Coinbase Onchain SPV Ltd, Abu Dhabi. If it goes bankrupt, its creditors may ask a court for that too.', cbp('PDF pages 12, 17, 33, 39, 47, 90 and 106')),
      robinhood: fact('Robinhood Assets (Jersey) Limited. You carry the risk that it fails; the shares set aside for you lower that risk.', rhp('PDF pages 54, 55, 77, 96, 152, 171 and 172')),
    },
  },
  {
    id: 'dividends', label: 'Dividends',
    short: { coinbase: 'Normally reinvested, not paid in cash', robinhood: 'Reinvested, not paid in cash' },
    both: 'What is left after tax, fees and costs buys more shares for each token. No time is promised.',
    cells: {
      coinbase: fact('Normally no cash. The issuer may set the day that decides who gets it.', cbp('PDF pages 18, 87, 88 and 89')),
      robinhood: fact('No cash. Sell before it is passed on and you get none of it.', rhp('PDF pages 81, 82 and 163'), rhf('PDF page 5')),
    },
  },
  {
    id: 'dividend-tax', label: 'Taken off a dividend first',
    both: 'US tax, and the issuer does not make up for it.',
    cells: {
      coinbase: fact('Currently 30% for holders outside the US unless a treaty lowers it. Then a fee: 5% of the dividend before tax.', cbp('PDF pages 18, 66 and 94')),
      robinhood: fact('Generally 30%, whatever treaty your country has. Then fees and costs: we found no figure.', rhf('PDF pages 5, 7 and 8')),
    },
  },
  {
    id: 'votes', label: 'Votes',
    short: { coinbase: 'Only on request, for holders it approved', robinhood: 'None' },
    cells: {
      coinbase: fact('Only for holders who passed its checks, on a written request in time and at their cost. The issuer says it will try, and does not promise it.', cbp('PDF pages 15, 57, 58 and 89')),
      robinhood: fact('None.', rhp('PDF pages 81, 96 and 152')),
    },
  },
  {
    id: 'redemption', label: 'Getting money back from the issuer',
    short: { coinbase: 'Only for holders it approved', robinhood: 'Normally only through a firm it approved' },
    both: 'Only after checks, and nobody promises that you will pass them.',
    cells: {
      coinbase: fact('The prospectus: holders who passed the issuer\'s checks. Coinbase\'s page: only approved institutions.', cbp('PDF pages 15 to 18, 22, 85 and 86'), { doc: DOCS.coinbasePage, where: 'on the page itself' }),
      robinhood: fact('Normally only through a firm the issuer approved. Directly only if no such firm is left or the issuer announces it.', rhp('PDF pages 71, 97, 98, 148, 159 and 160')),
    },
  },
  {
    id: 'fees', label: 'How you are paid, and the fees',
    both: '0.05% to cash in, and no yearly fee named now. The issuer can raise or add fees with 30 days\' notice.',
    cells: {
      coinbase: fact('Shares, US dollars or a stablecoin. We found no upper limit for the fees. Costs can lower how many shares stand behind each token.', cbp('PDF pages 18, 46, 66, 85 and 86')),
      robinhood: fact('Cash: a holder cannot ask for shares. At most 2.50% to cash in and 0.50% a year. The firm may add its own fee. Costs can lower how many tokens you hold.', rhp('PDF pages 75, 98, 152 and 153'), rhf('PDF pages 2 and 3')),
    },
  },
  {
    id: 'smallest', label: 'Smallest amount you can cash in',
    cells: {
      coinbase: notFound(DOCS.coinbaseProspectus),
      robinhood: notFound(DOCS.robinhoodProspectus, DOCS.robinhoodFinalTerms),
    },
  },
  {
    id: 'ending', label: 'If the issuer ends the token',
    both: 'It may choose to, with at least 30 days\' notice, for example if the share leaves the stock exchange. It pays those who pass its checks in time.',
    cells: {
      coinbase: fact('You get your part of what is left after costs. Late, you may lose it.', cbp('PDF pages 17, 26, 27, 84 and 89 to 91')),
      robinhood: fact('In some cases it must, and then no notice ahead is promised. The issuer works out the payout. Late, you lose it.', rhp('PDF pages 72, 73, 98 and 158 to 161')),
    },
  },
]
