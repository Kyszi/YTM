// Writes SHA256SUMS.txt ("<hash>  <file name>", compatible with `sha256sum -c`).
// Usage: node scripts/checksums.mjs <output file> <file>...
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

const [out, ...files] = process.argv.slice(2)
if (!out || files.length === 0) {
  console.error('Usage: node scripts/checksums.mjs <output file> <file>...')
  process.exit(1)
}

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject)
  })

const lines = []
for (const file of files) {
  if (!existsSync(file)) {
    console.error(`Missing file: ${file}`)
    process.exit(1)
  }
  lines.push(`${await sha256(file)}  ${basename(file)}`)
}
writeFileSync(out, lines.join('\n') + '\n', 'ascii')
console.log(lines.join('\n'))
console.log(`Wrote ${out}`)
