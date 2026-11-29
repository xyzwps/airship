import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Binding check between spec books and test cases (`just casecov`, mirroring wslc-desktop's `just casecov`).
 *
 * Books and cases both **live next to the code they govern**:
 *
 *   src/runtime/specs/runtime.md ↔  src/runtime/tests/*.test.ts
 *   src/apps/airship-ffmpeg/specs/airship-ffmpeg.md  ↔  src/apps/airship-ffmpeg/tests/*.test.ts
 *   src/shared/library/specs/… ↔  src/shared/library/tests/*.test.ts
 *
 * So no area path is hardcoded here: `specs/*.md` and `*.test.ts(x)` are found recursively.
 * Three things are pinned:
 *   1. no id in a book may lack a test case;
 *   2. no id in a test case may be missing from a book (private tests are forbidden);
 *   3. the book format itself (four-tier structure, ascending ids, one scenario no longer
 *      than five lines, complete index registration).
 *
 * Gated cases (needing a real environment) still carry their id in the title, and the
 * static scan counts them as implemented — whether they run is that env var's call.
 */

const ROOT = join(__dirname, '..', '..', '..')
// templates/ is the sample for others to copy: its books and cases are not yet attached to
// any real app, and applying the two-way diff to it would only light up red. Only after
// being copied into src/apps/<id>/ do they fall under these rules.
const SKIP = new Set(['node_modules', 'out', 'dist', 'dist-apps', 'shots', 'fixtures', '.git', '.tmp', 'bin', 'obj', 'templates'])

interface Scenario {
  id: string
  title: string
  lines: number
  requirement: string
  missing: string[]
}

interface Book {
  /** File name without .md */
  name: string
  /** Path relative to the repo root, so errors can name the exact book */
  at: string
  prefix: string
  scenarios: Scenario[]
  problems: string[]
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (SKIP.has(name)) continue
      walk(p, out)
    } else {
      out.push(p)
    }
  }
  return out
}

const allFiles = walk(ROOT)

/** All area books: a .md whose path has a `specs` segment (the index index.md is excluded) */
function findBooks(): Book[] {
  return allFiles
    .filter((p) => p.endsWith('.md') && basename(dirname(p)) === 'specs' && basename(p) !== 'index.md')
    .sort()
    .map((file) => {
      const text = readFileSync(file, 'utf8')
      const lines = text.split(/\r?\n/)
      const book: Book = {
        name: basename(file, '.md'),
        at: relative(ROOT, file).split(sep).join('/'),
        prefix: '',
        scenarios: [],
        problems: []
      }

      if (!lines[0]?.startsWith('# ')) book.problems.push('first line must be `# <book name>`')
      if (!lines.some((l) => l.startsWith('## Purpose'))) book.problems.push('missing the `## Purpose` section')

      let requirement = ''
      let collecting = false
      let body = 0
      let hasWhen = false
      let hasThen = false
      let pending: Scenario | null = null

      const flush = (): void => {
        if (!pending) return
        const missing: string[] = []
        if (!hasWhen) missing.push('WHEN')
        if (!hasThen) missing.push('THEN')
        if (missing.length) pending.missing = missing
        if (pending.lines > 5) book.problems.push(`${pending.id} has ${pending.lines} lines; one scenario must not exceed 5 lines`)
        book.scenarios.push(pending)
        pending = null
        hasWhen = false
        hasThen = false
        body = 0
      }

      for (const raw of lines.slice(1)) {
        const line = raw.trimEnd()
        if (line.startsWith('### Requirement:')) {
          flush()
          requirement = line.replace('### Requirement:', '').trim()
          continue
        }
        const hit = /^#### Scenario:\s*([A-Z]{2,3}-\d{3})\s+(.*)$/.exec(line)
        if (hit) {
          flush()
          collecting = true
          const id = hit[1]!
          const prefix = id.split('-')[0]!
          if (!book.prefix) book.prefix = prefix
          else if (prefix !== book.prefix) book.problems.push(`${id}'s prefix differs from this book's ${book.prefix}`)
          pending = { id, title: hit[2] ?? '', lines: 0, requirement, missing: [] }
          continue
        }
        if (!collecting) continue
        if (line.startsWith('## ') || line.startsWith('### ')) {
          flush()
          collecting = false
          continue
        }
        const t = line.trim()
        if (t === '') continue
        if (/^- \*\*(WHEN|THEN|AND)\*\*/.test(t)) {
          body += 1
          if (t.startsWith('- **WHEN**')) hasWhen = true
          if (t.startsWith('- **THEN**')) hasThen = true
          if (pending) pending.lines = body
        }
      }
      flush()

      if (!book.prefix) book.problems.push('not a single Scenario — this book is empty')
      return book
    })
}

/** Test files: *.test.ts(x) under a directory named `tests` (or the legacy __tests__) */
function findTestFiles(): string[] {
  return allFiles.filter(
    (p) =>
      /\.test\.tsx?$/.test(p) &&
      (basename(dirname(p)) === 'tests' || basename(dirname(p)) === '__tests__' || dirname(p).split(sep).includes('tests'))
  )
}

function boundIds(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const file of findTestFiles()) {
    const text = readFileSync(file, 'utf8')
    // Only the first argument of it/test (the title string) counts; ids mentioned in comments are not bindings
    const titleRe = /(?:^|\s)(?:it|test)(?:\.\w+)*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g
    for (let m = titleRe.exec(text); m !== null; m = titleRe.exec(text)) {
      for (const id of m[2]!.match(/\b[A-Z]{2,3}-\d{3}\b/g) ?? []) {
        const list = out.get(id) ?? []
        list.push(relative(ROOT, file).split(sep).join('/'))
        out.set(id, list)
      }
    }
  }
  return out
}

function indexRows(): Array<{ prefix: string; book: string }> {
  const file = join(ROOT, 'docs', 'specs', 'index.md')
  if (!existsSync(file)) return []
  const rows: Array<{ prefix: string; book: string }> = []
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\|\s*([A-Z]{2,3})\s*\|[^|]+\|\s*`([^`]+)\.md`\s*\|/.exec(line.trim())
    if (m) rows.push({ prefix: m[1]!, book: m[2]! })
  }
  return rows
}

const books = findBooks()
const bound = boundIds()

describe('the spec books follow their own format rules', () => {
  it('every book is well-formed: title, Purpose, four-tier structure, one scenario no longer than five lines', () => {
    const problems = books.flatMap((b) => b.problems.map((p) => `${b.at}: ${p}`))
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('every Scenario has WHEN and THEN', () => {
    const bad = books.flatMap((b) =>
      b.scenarios.filter((s) => s.missing.length > 0).map((s) => `${b.at} ${s.id} missing ${s.missing.join(' and ')}`)
    )
    expect(bad, bad.join('\n')).toEqual([])
  })

  it('ids ascend within each Requirement and are unique across the repo', () => {
    const seen = new Map<string, string>()
    const problems: string[] = []
    for (const book of books) {
      const byRequirement = new Map<string, string[]>()
      for (const s of book.scenarios) {
        const dup = seen.get(s.id)
        if (dup) problems.push(`${s.id} appears once in each of ${dup} and ${book.at}`)
        seen.set(s.id, book.at)
        const list = byRequirement.get(s.requirement) ?? []
        list.push(s.id)
        byRequirement.set(s.requirement, list)
      }
      for (const [req, ids] of byRequirement) {
        const nums = ids.map((id) => Number(id.split('-')[1]))
        for (let i = 1; i < nums.length; i++) {
          if (nums[i]! <= nums[i - 1]!) problems.push(`${ids[i]} is not greater than ${ids[i - 1]} under "${req}" in ${book.at}`)
        }
      }
    }
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('the index table lists exactly the books that exist, one to one', () => {
    const rows = indexRows()
    const onDisk = books.map((b) => b.name).sort()
    const listed = rows.map((r) => r.book).sort()
    expect(onDisk.filter((n) => !listed.includes(n)), 'on disk but not registered in the index').toEqual([])
    const notWritten = listed.filter((n) => !onDisk.includes(n))
    expect(notWritten, `registered in the index but the book does not exist yet (not written = not implemented, keep it out of the index): ${notWritten.join(', ')}`).toEqual([])
    const mismatch = rows
      .map((r) => {
        const book = books.find((b) => b.name === r.book)
        return book && book.prefix && book.prefix !== r.prefix ? `the index says ${r.prefix} → ${r.book}.md, the book uses ${book.prefix}` : ''
      })
      .filter(Boolean)
    expect(mismatch, mismatch.join('\n')).toEqual([])
  })
})

describe('two-way diff between books and cases', () => {
  it('every Scenario in a book has a case bound to it (no unimplemented contracts)', () => {
    const unbound = books.flatMap((b) =>
      b.scenarios.filter((s) => !bound.has(s.id)).map((s) => `${b.at} ${s.id} ${s.title}`)
    )
    expect(unbound, `these contracts have no test case yet:\n${unbound.join('\n')}`).toEqual([])
  })

  it('every id used in a case exists in a book (no private tests)', () => {
    const all = new Set(books.flatMap((b) => b.scenarios.map((s) => s.id)))
    const orphans = [...bound.keys()]
      .filter((id) => !all.has(id))
      .map((id) => `${id} (${bound.get(id)!.join(', ')})`)
    expect(orphans, `these ids appear in cases but in no book:\n${orphans.join('\n')}`).toEqual([])
  })
})
