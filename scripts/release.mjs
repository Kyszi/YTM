// `npm run release` - tags the current package.json version and pushes the tag, which starts
// .github/workflows/release.yml (builds the Windows installer + portable exe and publishes a GitHub Release).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const tag = `v${version}`

if (git('status', '--porcelain')) {
  console.error('Working tree is not clean: commit or stash your changes first.')
  process.exit(1)
}
if (git('tag', '--list', tag)) {
  console.error(`Tag ${tag} already exists. Bump "version" in package.json (and the Stream Deck manifest) first.`)
  process.exit(1)
}

git('tag', tag)
console.log(`Created ${tag}. Pushing it to origin...`)
execFileSync('git', ['push', 'origin', 'HEAD', tag], { stdio: 'inherit' })
console.log(`Done. Watch the build at https://github.com/Kyszi/YTM/actions`)
