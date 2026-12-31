// @ts-check
// scripts/lib/workflows-free.mjs: no job of this private repository may run on a machine GitHub bills (B244). A job
// either names our own runner (runs-on: [self-hosted, ...]) or runs only in the public repository on a standard hosted
// runner, which costs nothing there; a larger runner is billed in a public repository too. The exported copy's
// workflows are held to the same list of standard labels. Not a YAML parser: it reads the one plain layout our workflows use and reports anything
// else as a problem, so an unusual spelling turns the test red instead of passing unread.

export const PUBLIC_ONLY = "github.repository == 'proofofstock/proof-of-stock'"

// Only the labels our workflows use. Another standard one is added here by name, never by a pattern: the larger
// runners carry the same prefixes (ubuntu-latest-8-cores, macos-15-xlarge).
export const STANDARD = ['ubuntu-latest', 'ubuntu-24.04', 'ubuntu-22.04']

/** @param {string} cond */
// Never with ${{ }} in it (text around an expression is a non-empty string, so always true) or with a # (what follows
// it would be read here as a comment and by GitHub, inside quotes, as part of the condition).
const publicOnly = (cond) => cond === PUBLIC_ONLY ||
  (cond.startsWith(PUBLIC_ONLY + ' && ') && !cond.includes('||') && !cond.includes('${{') && !cond.includes('#'))

/** @param {string} runsOn */
const ownRunner = (runsOn) => /^\[\s*self-hosted\s*(,[A-Za-z0-9_. -]+)*\]$/.test(runsOn)

/**
 * @param {string} text one workflow file
 * @param {{ exported?: boolean }} [where] exported: a workflow of the public copy, which runs only there
 * @returns {string[]} what is wrong with it; empty when no job of it can be billed
 */
export function billedJobs (text, { exported = false } = {}) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l))
  if (start < 0) return ['no plain "jobs:" block']
  if (lines.filter((l) => /^["']?jobs["']?\s*:/.test(l)).length > 1) return ['"jobs:" twice']
  /** @type {string[]} */
  const problems = []
  if (text.includes('\t')) problems.push('a tab character')
  /** @type {{ name: string, props: Map<string, string[]> }[]} */
  const jobs = []
  // An "if" or "runs-on" that has a value on its own line: YAML joins any deeper line to it, so none may follow.
  let closed = ''
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue
    const indent = line.length - line.trimStart().length
    // The jobs are last: a line at the margin after them could be the middle of a quoted value that hides a job.
    if (indent === 0) { problems.push('a line at the margin after the jobs: ' + line.trim()); break }
    const job = jobs[jobs.length - 1]
    if (indent > 4 && closed) { problems.push((job?.name || '?') + ': "' + closed + '" goes on over another line: ' + line.trim()); continue }
    closed = ''
    if (indent === 2) {
      const m = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(line)
      if (m) jobs.push({ name: m[1], props: new Map() })
      else problems.push('a job line this check cannot read: ' + line.trim())
    } else if (indent === 4 && job) {
      const m = /^ {4}([A-Za-z0-9_-]+):(?:\s+(.*?))?\s*$/.exec(line)
      if (!m) { problems.push(job.name + ': a line this check cannot read: ' + line.trim()); continue }
      const raw = m[2] || ''
      // A condition keeps its "comment": see publicOnly.
      const value = m[1] === 'if' ? raw : raw.replace(/\s+#.*$/, '')
      const open = { '"': '"', "'": "'", '[': ']', '{': '}' }[value.charAt(0)]
      if (open && (value.length < 2 || !value.endsWith(open))) problems.push(job.name + ': a value left open over lines: ' + line.trim())
      job.props.set(m[1], [...(job.props.get(m[1]) || []), value])
      if ((m[1] === 'if' || m[1] === 'runs-on') && value) closed = m[1]
    } else if (indent < 4 || !job) {
      problems.push('indentation this check cannot read: ' + line.trim())
    }
  }
  if (!jobs.length) problems.push('no job found')
  for (const { name, props } of jobs) {
    const conds = props.get('if') || []
    const runs = props.get('runs-on') || []
    if (props.has('uses')) { problems.push(name + ': calls another workflow, whose runners are not read here'); continue }
    if (conds.length > 1 || runs.length > 1) { problems.push(name + ': "if" or "runs-on" twice'); continue }
    const standard = runs.length > 0 && STANDARD.includes(runs[0])
    if (exported) {
      if (!standard) problems.push(name + ': not on a standard hosted runner')
      continue
    }
    if (runs.length && ownRunner(runs[0])) continue
    if (standard && conds.length && publicOnly(conds[0])) continue
    problems.push(name + ': can run on a billed machine (neither our own runner nor a standard one held to the public repository)')
  }
  return problems
}
