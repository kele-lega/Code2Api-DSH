import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const desktop = createRequire(new URL('../../apps/desktop/package.json', import.meta.url))

// Smaller ICO images use bottom-up bitmaps so the installer and older shell views can read them.
function bitmap(rgba, size) {
  const data = Buffer.alloc(40 + rgba.length + 4 * Math.ceil(size / 32) * size)
  data.writeUInt32LE(40)
  data.writeUInt32LE(size, 4)
  data.writeUInt32LE(size * 2, 8)
  data.writeUInt16LE(1, 12)
  data.writeUInt16LE(32, 14)
  data.writeUInt32LE(rgba.length, 20)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const offset = 4 * (y * size + x)
    const dest = 40 + 4 * ((size - y - 1) * size + x)
    data[dest] = rgba[offset + 2]
    data[dest + 1] = rgba[offset + 1]
    data[dest + 2] = rgba[offset]
    data[dest + 3] = rgba[offset + 3]
  }
  return data
}

function chunk(name, bytes) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32BE(bytes.length + 8, 4)
  return Buffer.concat([header, bytes])
}

/** Render the workbench mark with the upstream desktop build's pinned sharp. */
export async function icons(out, os) {
  const sharp = desktop('sharp')
  const seal = readFileSync(new URL('../public/seal.webp', import.meta.url))
  // The website uses the seal's alpha channel as a vermilion mask.
  const frame = size => sharp(seal).resize(size, size, { fit: 'fill' }).ensureAlpha()
    .linear([0, 0, 0, 1], [193, 53, 31, 0])
  const png = size => frame(size).png().toBuffer()
  writeFileSync(join(out, 'mark.png'), await png(128))
  if (os === 'win') {
    const sizes = [16, 32, 48, 64, 256]
    const header = Buffer.alloc(6 + 16 * sizes.length)
    header.writeUInt16LE(1, 2)
    header.writeUInt16LE(sizes.length, 4)
    const parts = [header]
    let offset = header.length
    for (const [i, size] of sizes.entries()) {
      const bytes = size === 256 ? await png(size) : bitmap(await frame(size).raw().toBuffer(), size)
      const at = 6 + 16 * i
      header[at] = header[at + 1] = size & 255
      header.writeUInt16LE(1, at + 4)
      header.writeUInt16LE(32, at + 6)
      header.writeUInt32LE(bytes.length, at + 8)
      header.writeUInt32LE(offset, at + 12)
      parts.push(bytes)
      offset += bytes.length
    }
    writeFileSync(join(out, 'app.ico'), Buffer.concat(parts))
  } else if (os === 'darwin') {
    const parts = []
    for (const [n, size] of Object.entries({ icp4:16, icp5:32, icp6:64, ic07:128, ic08:256, ic09:512, ic10:1024 })) {
      parts.push(chunk(n, await png(size)))
    }
    writeFileSync(join(out, 'app.icns'), chunk('icns', Buffer.concat(parts)))
  } else writeFileSync(join(out, 'code2api-dsh.png'), await png(256))
}
