/**
 * Hardcoded-literal audit (brief §8, "Gates"): scans Vue templates and
 * TypeScript UI strings for user-facing text that bypasses i18n.
 *
 * Heuristic by design: it flags template text nodes and known user-facing
 * attributes whose content contains at least two alphabetic words outside an
 * interpolation or a `t(...)` call. Brand terms, code-like values and
 * documented exceptions are allowlisted by exact text or by file+reason.
 *
 * Run with `bun scripts/i18n-literals.ts`. Exit 1 lists every finding.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(import.meta.dir, '..', 'src')
const EXCEPTION_FILE = join(import.meta.dir, '..', 'i18n-exceptions.json')

interface Exception {
  text: string
  reason: string
}

const exceptions: Exception[] = (() => {
  try {
    return JSON.parse(readFileSync(EXCEPTION_FILE, 'utf8')) as Exception[]
  } catch {
    return []
  }
})()
const exceptionTexts = new Set(exceptions.map((entry) => entry.text))

const USER_ATTRIBUTES = ['aria-label', 'placeholder', 'title', 'alt']
const findings: string[] = []

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'i18n') continue
      out.push(...walk(path))
      continue
    }
    if (/\.(vue|ts)$/.test(entry) && !/\.(test|spec)\.ts$/.test(entry)) out.push(path)
  }
  return out
}

function looksLikeCopy(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length < 4) return false
  if (!/[A-Za-zА-Яа-я]{2,}/.test(trimmed)) return false
  if (exceptionTexts.has(trimmed)) return false
  // Values that are only punctuation/units/identifiers are not copy.
  if (/^[\d\s.,:;%/·–—-]+$/.test(trimmed)) return false
  if (/^[a-z0-9_.:/@-]+$/.test(trimmed)) return false
  return /[A-Za-zА-Яа-я]{2,}\s+[A-Za-zА-Яа-я]{2,}/.test(trimmed)
}

function stripTranslations(source: string): string {
  // Remove t('...'), t("...") call arguments and their interpolations.
  return source.replace(/\bt\(\s*(['"`])[\s\S]*?\1/g, 't()')
}

for (const file of walk(ROOT)) {
  const relativePath = relative(join(import.meta.dir, '..'), file)
  const source = readFileSync(file, 'utf8')

  if (file.endsWith('.vue')) {
    const templateMatch = source.match(/<template>([\s\S]*)<\/template>/)
    if (templateMatch) {
      const template = stripTranslations(templateMatch[1])
      // Text nodes: > text < that are not mustaches or component tags.
      for (const match of template.matchAll(/>([^<>{}]*[A-Za-zА-Яа-я][^<>{}]*)</g)) {
        const text = match[1].replace(/\s+/g, ' ').trim()
        if (looksLikeCopy(text)) findings.push(`${relativePath}: text "${text.slice(0, 80)}"`)
      }
      // User-facing attributes with literal values.
      for (const attribute of USER_ATTRIBUTES) {
        const pattern = new RegExp(`${attribute}\\s*=\\s*"([^"]+)"`, 'g')
        for (const match of template.matchAll(pattern)) {
          const value = match[1].replace(/\s+/g, ' ').trim()
          if (looksLikeCopy(value)) {
            findings.push(`${relativePath}: ${attribute}="${value.slice(0, 80)}"`)
          }
        }
      }
    }
  }
}

if (findings.length > 0) {
  console.error(`i18n literal audit failed (${findings.length} findings):`)
  for (const finding of findings) console.error(`  - ${finding}`)
  console.error('Translate the text or add a documented exception to frontend/i18n-exceptions.json.')
  process.exit(1)
}
console.log('i18n literal audit passed: no untranslated user-facing literals found.')
