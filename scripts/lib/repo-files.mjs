// scripts/lib/repo-files.mjs: the files of this repository that a hygiene rule must read, from a checkout and from a
// release alike (outside review, 12.12).
//
// In a git checkout: what is tracked, plus what is new and not ignored (`git ls-files --others --exclude-standard`),
// so a file is checked before it is committed, not after: on 12.12 a run before `git add` passed over the new files
// and the dashes in them reached main.
//
// Without git: a release is built from `git archive` (scripts/ship.sh, scripts/deploy.sh) and has no .git, and the
// deploy gate runs `npm test` there. `git ls-files` then lists nothing, and a rule over nothing passes every deploy.
// So the tree is walked instead, with the rules of the repository's own .gitignore (the host's files, such as the
// paid-pass module, are ignored there), node_modules, .git and any other checkout inside it left out. An empty walk is
// an error, never a pass.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

/** One .gitignore line as a test on a path relative to the root ('a/b/c.txt'), or null for a blank or a comment. */
export function gitignoreRule (line) {
  let s = line.replace(/\s+$/, '')
  if (!s || s.startsWith('#')) return null
  const negate = s.startsWith('!')
  if (negate) s = s.slice(1)
  const dirOnly = s.endsWith('/')
  if (dirOnly) s = s.slice(0, -1)
  const anchored = s.includes('/')
  if (s.startsWith('/')) s = s.slice(1)
  let re = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '*' && s[i + 1] === '*') {
      i++
      if (s[i + 1] === '/') { i++; re += '(?:.*/)?' } else re += '.*'
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  // A pattern with a slash is anchored at the root; without one it matches a name at any depth. A pattern matches
  // the path itself or any directory above it, and a directory-only one only such a directory.
  const base = anchored ? '^' + re : '(?:^|/)' + re
  const test = new RegExp(base + (dirOnly ? '/' : '(?:/|$)'))
  return { negate, test: (p) => test.test(p) }
}

/** Is `rel` ignored by these rules (the last rule that matches decides, as in git)? */
export function ignoredBy (rules, rel) {
  let out = false
  for (const r of rules) if (r.test(rel)) out = !r.negate
  return out
}

function walk (root) {
  const rules = fs.existsSync(path.join(root, '.gitignore'))
    ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n').map(gitignoreRule).filter(Boolean)
    : []
  const out = []
  const visit = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (e.name === '.git' || e.name === 'node_modules') continue
        if (fs.existsSync(path.join(dir, e.name, '.git'))) continue // another checkout inside this one
        if (ignoredBy(rules, r + '/')) continue
        visit(path.join(dir, e.name), r)
      } else if (e.isFile() && e.name !== '.git' && !ignoredBy(rules, r)) out.push(r)
    }
  }
  visit(root, '')
  return out.sort()
}

/**
 * @param {string} root  the repository's root
 * @returns {{ files: string[], source: 'git' | 'walk' }}  paths relative to root, with forward slashes
 */
export function repoFiles (root) {
  let tracked = null
  if (fs.existsSync(path.join(root, '.git'))) {
    const git = (...a) => execFileSync('git', ['-C', root, 'ls-files', '-z', ...a], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean)
    tracked = git()
    // A new directory git does not descend into (another checkout) is listed with a trailing slash: not a file.
    const fresh = git('--others', '--exclude-standard').filter((f) => !f.endsWith('/'))
    return { files: [...new Set([...tracked, ...fresh])].sort(), source: 'git' }
  }
  const files = walk(root)
  if (!files.length) throw new Error(`no files found under ${root}: neither a git checkout nor a release tree`)
  return { files, source: 'walk' }
}
