// The bundle a browser app ships must stay under 5.5 kB gzipped (unminified).
// Raised from 5 kB for the opt-in POST logout (logoutMethod).
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const LIMIT = 5.5 * 1024
let failed = false
for (const file of ['dist/index.js', 'dist/index.cjs']) {
  const size = gzipSync(readFileSync(file), { level: 9 }).length
  const ok = size <= LIMIT
  failed ||= !ok
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${file}: ${size} bytes gzipped (limit ${LIMIT})`)
}
process.exit(failed ? 1 : 0)
