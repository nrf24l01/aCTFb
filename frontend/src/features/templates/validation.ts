import { translate } from '@/shared/i18n'

/**
 * Relative package path only; no leading slash, backslash, NUL/control chars,
 * empty/./.. segments. Matches the Swagger path pattern closely and rejects
 * traversal before any file is sent to the server.
 */
export function validateRelativePath(path: string): string | null {
  if (!path || path.length > 255) return translate('admin.templateEditor.pathLength')
  if (path.startsWith('/') || path.includes('\\') || /[\x00-\x1f]/.test(path)) {
    return translate('admin.templateEditor.pathRelative')
  }
  const segments = path.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return translate('admin.templateEditor.pathSegments')
  }
  if (!segments.every((segment) => /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(segment))) {
    return translate('admin.templateEditor.pathChars')
  }
  return null
}