// @ts-check
// apps/landing-quiet.mjs: what counts as a request still in flight when apps/landing-rhythm-browser.test.mjs waits for the
// network to go quiet. ONE THING IS LEFT OUT: a 429 answer to our own visit counter, at exactly <site>/api/hit
// (apps/stocks-web/beacon.js; /stocks/api/hit), whatever its query. Nobody reads its body, so Chrome never says it
// finished. A refusal from any other address, or any other answer of the counter, stays in flight until it is done.

/** @typedef {{ method: string, params: any }} CdpEvent */

/**
 * Keeps the map of requests in flight by one DevTools Network event. True when the event was one, so the quiet starts anew.
 * @param {Map<string, string>} inFlight  requestId to address
 * @param {CdpEvent} msg
 * @param {string} counter  the visit counter's own address, without a query
 */
export function networkEvent (inFlight, msg, counter) {
  const { method, params } = msg
  if (method === 'Network.requestWillBeSent') inFlight.set(params.requestId, params.request.url)
  else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') inFlight.delete(params.requestId)
  else if (method === 'Network.responseReceived' && params.response.status === 429 && isCounter(params.response.url, counter)) inFlight.delete(params.requestId)
  else return false
  return true
}

/** @param {string} url @param {string} counter */
const isCounter = (url, counter) => { const u = new URL(url); return u.origin + u.pathname === counter }
