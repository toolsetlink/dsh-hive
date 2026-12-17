import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const dist = resolve('dist')
await mkdir(dist, { recursive: true })
const stage = await mkdtemp(resolve(dist, 'pack-'))
try {
  const [pkg] = JSON.parse(execFileSync('npm', [
    'pack', '--ignore-scripts', '--json', '--pack-destination', stage,
  ], { encoding: 'utf8' }))
  const name = pkg.name + '-' + pkg.version
  const files = [pkg.filename, name + '.zip']
  execFileSync('tar', ['-xzf', files[0]], { cwd: stage })
  await rename(resolve(stage, 'package'), resolve(stage, pkg.name))
  execFileSync('zip', ['-Xqr', files[1], pkg.name], { cwd: stage })

  const sums = []
  for (const file of files) {
    const source = resolve(stage, file)
    const hash = createHash('sha256').update(await readFile(source)).digest('hex')
    sums.push(hash + '  ' + file)
    await rename(source, resolve(dist, file))
  }
  await writeFile(resolve(dist, 'SHA256SUMS'), sums.join('\n') + '\n')
  console.log(sums.join('\n'))
} finally {
  await rm(stage, { recursive: true, force: true })
}
