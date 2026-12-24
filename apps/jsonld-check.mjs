// @ts-check
// apps/jsonld-check.mjs: the site's JSON-LD held to what the structured-data validators ask (SEO, 23.12).
//
// Google's Rich Results Test and the Schema.org validator are web tools: a test cannot call them on every change. This
// is their rules for the types we write, kept here so a test can run them over every kind of page
// (apps/structured-data.test.mjs). It answers a list of problems, empty when the block passes:
//   - the context is https://schema.org, and every node has a type from the closed list below (a type we have never
//     checked is a problem until it is added here, with what it needs);
//   - each type has the properties its validator requires (Organization: name, url, logo; BreadcrumbList: items at
//     positions 1, 2, 3 ... each with a name and a URL; FAQPage: questions each with an accepted answer's text; ...);
//   - a node referred to by its @id alone is defined in the same block, and no @id is defined twice;
//   - no value is null or an empty string, every URL under a key that holds one (URL_KEYS: url, item, image, logo,
//     sameAs and the rest listed there) is absolute https on the site or one of the outside profiles it names, every
//     date is an ISO date, and a headline is 110 characters at most.

/** @typedef {Record<string, unknown>} Node */

/** The properties each type must carry, by type. A type not here is not one we have checked. */
export const REQUIRED = Object.freeze(/** @type {Record<string, readonly string[]>} */ ({
  Organization: ['name', 'url', 'logo'],
  WebSite: ['name', 'url'],
  WebApplication: ['name', 'url', 'applicationCategory', 'offers'],
  SoftwareApplication: ['name', 'url', 'applicationCategory', 'offers'],
  WebPage: ['name', 'url'],
  AboutPage: ['name', 'url'],
  TechArticle: ['headline', 'url', 'publisher'],
  Article: ['headline', 'url', 'publisher'],
  HowTo: ['name', 'step'],
  HowToStep: ['text'],
  BreadcrumbList: ['itemListElement'],
  ListItem: ['position', 'name'],
  FAQPage: ['mainEntity'],
  Question: ['name', 'acceptedAnswer'],
  Answer: ['text'],
  Offer: ['price', 'priceCurrency'],
  ImageObject: ['url'],
  ContactPoint: ['contactType'],
  CreativeWork: ['url'],
  Dataset: ['name', 'description'],
  DataDownload: ['contentUrl', 'encodingFormat'],
  DefinedTermSet: ['name', 'hasDefinedTerm'],
  DefinedTerm: ['name', 'description'],
}))

const URL_KEYS = new Set(['url', 'item', 'contentUrl', 'image', 'logo', 'sameAs', 'license', 'isBasedOn', 'codeRepository', 'downloadUrl', 'installUrl', 'mainEntityOfPage', 'thumbnailUrl'])
const DATE_KEYS = new Set(['dateModified', 'datePublished', 'dateCreated', 'temporalCoverage'])
const DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/
const isNode = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v)
/** Is it only a reference: an object with an @id and nothing else? */
const isRef = (/** @type {Node} */ v) => Object.keys(v).length === 1 && typeof v['@id'] === 'string'

/**
 * The problems in one JSON-LD block, as "where: what" lines; an empty list when it passes.
 * @param {unknown} doc     the parsed block
 * @param {{ site: string, outside?: readonly string[] }} p
 *   `site` is the public origin with its path; `outside` the other https origins a URL may point to (the profiles)
 * @returns {string[]}
 */
export function checkJsonLd (doc, { site, outside = [] }) {
  /** @type {string[]} */
  const problems = []
  if (!isNode(doc)) return ['the block is not an object']
  const top = /** @type {Node} */ (doc)
  if (top['@context'] !== 'https://schema.org') problems.push(`@context: ${JSON.stringify(top['@context'])}, not https://schema.org`)
  const roots = Array.isArray(top['@graph']) ? /** @type {unknown[]} */ (top['@graph']) : [top]
  /** @type {Set<string>} */
  const defined = new Set()
  /** @type {{ at: string, id: string }[]} */
  const refs = []
  const okUrl = (/** @type {string} */ u) => {
    if (!/^https:\/\//.test(u)) return false
    return u === site || u.startsWith(site + '/') || u.startsWith(site + '#') || u.startsWith(site + '?') || outside.some((o) => u === o || u.startsWith(o.replace(/\/$/, '') + '/'))
  }
  /**
   * @param {unknown} v
   * @param {string} at
   * @param {string} key
   */
  const value = (v, at, key) => {
    if (v === null || v === '') { problems.push(`${at}: empty`); return }
    if (Array.isArray(v)) { if (!v.length) problems.push(`${at}: an empty list`); v.forEach((x, i) => value(x, `${at}[${i}]`, key)); return }
    if (isNode(v)) { node(/** @type {Node} */ (v), at); return }
    if (typeof v === 'string') {
      if (URL_KEYS.has(key) && !okUrl(v)) problems.push(`${at}: ${JSON.stringify(v)} is not an https URL of the site or a profile it names`)
      if (DATE_KEYS.has(key) && !DATE_RE.test(v)) problems.push(`${at}: ${JSON.stringify(v)} is not an ISO date`)
      if (key === 'headline' && v.length > 110) problems.push(`${at}: a headline of ${v.length} characters (110 at most)`)
    }
    if (typeof v === 'number' && !Number.isFinite(v)) problems.push(`${at}: not a number`)
  }
  /**
   * @param {Node} n
   * @param {string} at
   */
  const node = (n, at) => {
    if (isRef(n)) { refs.push({ at, id: String(n['@id']) }); return }
    const type = n['@type']
    const types = Array.isArray(type) ? type : [type]
    if (!types.length || types.some((t) => typeof t !== 'string')) { problems.push(`${at}: no @type`); return }
    const here = `${at} ${types.join('+')}`
    for (const t of /** @type {string[]} */ (types)) {
      const need = REQUIRED[t]
      if (!need) { problems.push(`${here}: a type no check here knows (add it to REQUIRED with what it needs)`); continue }
      for (const k of need) if (n[k] === undefined) problems.push(`${here}: no ${k}`)
    }
    if (typeof n['@id'] === 'string') {
      if (defined.has(n['@id'])) problems.push(`${here}: @id ${n['@id']} is defined twice`)
      defined.add(n['@id'])
      if (!okUrl(n['@id'])) problems.push(`${here}: @id ${JSON.stringify(n['@id'])} is not a URL of the site`)
    }
    if (types.includes('BreadcrumbList')) {
      const items = Array.isArray(n.itemListElement) ? n.itemListElement : []
      if (!items.length) problems.push(`${here}: no items`)
      items.forEach((it, i) => {
        const li = isNode(it) ? /** @type {Node} */ (it) : {}
        if (li.position !== i + 1) problems.push(`${here} item ${i + 1}: position ${JSON.stringify(li.position)}`)
        if (typeof li.item !== 'string' && i < items.length - 1) problems.push(`${here} item ${i + 1}: no URL (only the last may go without)`)
      })
    }
    if (types.includes('FAQPage')) {
      const qs = Array.isArray(n.mainEntity) ? n.mainEntity : []
      if (!qs.length) problems.push(`${here}: no questions`)
      for (const q of qs) if (!isNode(q) || /** @type {Node} */ (q)['@type'] !== 'Question') problems.push(`${here}: a main entity that is not a Question`)
    }
    if (types.includes('Question')) {
      const a = n.acceptedAnswer
      if (!isNode(a) || /** @type {Node} */ (a)['@type'] !== 'Answer') problems.push(`${here}: the accepted answer is not an Answer`)
    }
    if (types.includes('HowTo')) {
      const steps = Array.isArray(n.step) ? n.step : []
      if (!steps.length) problems.push(`${here}: no steps`)
      for (const s of steps) if (!isNode(s) || /** @type {Node} */ (s)['@type'] !== 'HowToStep') problems.push(`${here}: a step that is not a HowToStep`)
    }
    for (const [k, v] of Object.entries(n)) if (k !== '@type' && k !== '@id' && k !== '@context') value(v, `${here}.${k}`, k)
  }
  roots.forEach((r, i) => { if (isNode(r)) node(/** @type {Node} */ (r), `#${i}`); else problems.push(`#${i}: not an object`) })
  for (const r of refs) if (!defined.has(r.id)) problems.push(`${r.at}: refers to ${r.id}, which this block does not define`)
  return problems
}

/** Every JSON-LD block of a page, parsed; a block that does not parse is a string with the reason. */
export function jsonLdBlocks (/** @type {string} */ html) {
  return [...String(html).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => {
    try { return /** @type {unknown} */ (JSON.parse(m[1])) } catch (e) { return `does not parse: ${e instanceof Error ? e.message : String(e)}` }
  })
}

/**
 * A page's heading outline as levels in order, and its problems: exactly one h1, first; no level skipped going down
 * (an h2 then an h4). Going back up any number of levels is fine.
 * @param {string} html
 * @returns {{ levels: number[], problems: string[] }}
 */
export function headingOutline (html) {
  const body = String(html).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<template[\s\S]*?<\/template>/g, '')
  const levels = [...body.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]))
  /** @type {string[]} */
  const problems = []
  const h1 = levels.filter((l) => l === 1).length
  if (h1 !== 1) problems.push(`${h1} h1 headings, not one`)
  if (levels.length && levels[0] !== 1) problems.push(`the first heading is an h${levels[0]}, not the h1`)
  levels.forEach((l, i) => { if (i && l > levels[i - 1] + 1) problems.push(`an h${l} right after an h${levels[i - 1]} (heading ${i + 1})`) })
  return { levels, problems }
}
