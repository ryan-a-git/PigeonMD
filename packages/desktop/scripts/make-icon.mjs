// Regenerate the Mac icon and web artwork from the hand-drawn SVG (requires librsvg).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const build = fileURLToPath(new URL('../build/', import.meta.url))
const temp = mkdtempSync(path.join(tmpdir(), 'pigeonmd-'))
const icons = path.join(temp, 'PigeonMD.iconset')
function resize(size, output) {
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', output, path.join(build, 'icon.svg')])
}

try {
  mkdirSync(icons)
  resize(1024, path.join(build, 'icon.png'))
  for (const size of [16, 32, 128, 256, 512]) {
    resize(size, path.join(icons, `icon_${size}x${size}.png`))
    resize(size * 2, path.join(icons, `icon_${size}x${size}@2x.png`))
  }
  execFileSync('iconutil', ['-c', 'icns', icons, '-o', path.join(build, 'icon.icns')])
  resize(128, path.resolve(build, '../../web/public/icon.png'))
} finally {
  rmSync(temp, { recursive: true, force: true })
}
