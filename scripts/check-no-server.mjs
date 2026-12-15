// The browser bundle must contain no server code and no unsafe patterns:
// it talks to the backend over HTTP only and never touches tokens. It must
// also import nothing but `vue`, so it works without vue-router installed.
import { readFileSync } from 'node:fs'

const FORBIDDEN = [
  [/@ssojet\/server-js/, 'imports @ssojet/server-js (server code in the browser)'],
  [/@ssojet\/(hono|node|express|nestjs|fastify)\b/, 'imports a server adapter'],
  [/from ['"]node:|require\(['"]node:/, 'imports a Node built-in'],
  [/innerHTML|v-html|outerHTML|insertAdjacentHTML/, 'writes raw HTML'],
  [/\beval\s*\(|new Function\s*\(/, 'evaluates strings as code'],
  [/localStorage/, 'touches localStorage'],
  [/document\.cookie/, 'reads or writes cookies'],
  [/client_secret|clientSecret/, 'mentions a client secret'],
  [/console\.(log|warn|error|info|debug)/, 'logs to the console'],
]

/** Every module specifier the bundle imports or requires. */
function imports(src) {
  const out = new Set()
  for (const re of [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]) {
    for (const m of src.matchAll(re)) out.add(m[1])
  }
  return [...out]
}

let failed = false
for (const file of ['dist/index.js', 'dist/index.cjs']) {
  const src = readFileSync(file, 'utf8')
  for (const [re, why] of FORBIDDEN) {
    if (re.test(src)) {
      console.log(`FAIL ${file}: ${why}`)
      failed = true
    }
  }
  const extra = imports(src).filter((s) => s !== 'vue')
  if (extra.length) {
    console.log(`FAIL ${file}: imports something other than vue: ${extra.join(', ')}`)
    failed = true
  }
}
const deps = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies ?? {})
if (deps.length) {
  console.log(`FAIL package.json has runtime dependencies: ${deps.join(', ')}`)
  failed = true
}
if (!failed)
  console.log(
    'OK: browser bundle imports only vue, and has no server code, secrets, raw HTML or console output',
  )
process.exit(failed ? 1 : 0)
