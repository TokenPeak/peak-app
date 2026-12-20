// Synthetic opaque patterns only. No disk assets, provider input or credentials.
import { crc32, deflateSync } from 'node:zlib'

export function chunk(name, bytes = Buffer.alloc(0)) {
  const out = Buffer.alloc(12 + bytes.length)
  out.writeUInt32BE(bytes.length)
  out.write(name, 4, 4, 'ascii')
  bytes.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}

export function pattern(size, seed = 0) {
  const pixels = Buffer.alloc(size * size * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = i + seed
    pixels[i + 1] = i * 3 + 42
    pixels[i + 2] = (i >>> 3) + 16
    pixels[i + 3] = 255
  }
  return pixels
}

export function png(size = 8, { pixels = pattern(size), extra = [], level = 6, rows, compressed, split = false } = {}) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  const raw = rows ?? Buffer.concat(Array.from({ length: size }, (_, i) =>
    Buffer.concat([Buffer.of(0), pixels.subarray(i * size * 4, (i + 1) * size * 4)])))
  const stream = compressed ?? deflateSync(raw, { level })
  const data = split ? [stream.subarray(0, 4), stream.subarray(4)] : [stream]
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    ...extra, ...data.map(part => chunk('IDAT', part)), chunk('IEND')])
}

export function dib(size, pixels = pattern(size)) {
  const out = Buffer.alloc(40 + 4 * size * size + 4 * Math.ceil(size / 32) * size)
  out.writeUInt32LE(40)
  out.writeUInt32LE(size, 4)
  out.writeUInt32LE(size * 2, 8)
  out.writeUInt16LE(1, 12)
  out.writeUInt16LE(32, 14)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4
      const pos = 40 + ((size - 1 - y) * size + x) * 4
      out.writeUInt32LE((pixels[index + 3] * 0x1000000) + (pixels[index] << 16) +
        (pixels[index + 1] << 8) + pixels[index + 2], pos)
    }
  }
  return out
}

export function ico(frames = [48, 32, 16].map(size => [size, dib(size)])) {
  const table = Buffer.alloc(6 + 16 * frames.length)
  table.writeUInt16LE(1, 2)
  table.writeUInt16LE(frames.length, 4)
  let offset = table.length
  frames.forEach(([size, bytes], i) => {
    const pos = 6 + i * 16
    table[pos] = table[pos + 1] = size % 256
    table.writeUInt16LE(1, pos + 4)
    table.writeUInt16LE(32, pos + 6)
    table.writeUInt32LE(bytes.length, pos + 8)
    table.writeUInt32LE(offset, pos + 12)
    offset += bytes.length
  })
  return Buffer.concat([table, ...frames.map(([, bytes]) => bytes)])
}
