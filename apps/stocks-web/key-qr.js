// QR Model 2, byte mode, error correction L, mask 0. Version 4 fits ordinary
// URLs. Version 11 also fits a full-length hostname and the card path.
function drawKeyQr (canvas, url) {
  const bytes = new TextEncoder().encode(url)
  const version = bytes.length <= 78 ? 4 : 11
  const blocks = version === 4 ? 1 : 4
  const blockSize = version === 4 ? 80 : 81
  const dataSize = blocks * blockSize
  const paritySize = 20
  const bits = []
  function append (value, width) {
    for (let bit = width - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1)
  }
  const countWidth = version === 4 ? 8 : 16
  const used = 4 + countWidth + bytes.length * 8
  if (used > dataSize * 8) return false
  append(4, 4)
  append(bytes.length, countWidth)
  for (const byte of bytes) append(byte, 8)
  append(0, Math.min(4, dataSize * 8 - bits.length))
  append(0, (8 - bits.length % 8) % 8)
  for (let pad = 0; bits.length < dataSize * 8; pad++) append(pad % 2 ? 0x11 : 0xec, 8)

  const data = new Uint8Array(dataSize)
  for (let i = 0; i < bits.length; i++) data[i >>> 3] = (data[i >>> 3] << 1) | bits[i]

  // Reed-Solomon parity in GF(256), using the QR field polynomial.
  function multiply (a, b) {
    let product = 0
    for (; b; b >>>= 1) {
      if (b & 1) product ^= a
      a = (a << 1) ^ ((a & 0x80) ? 0x11d : 0)
    }
    return product
  }
  const divisor = new Uint8Array(paritySize)
  divisor[paritySize - 1] = 1
  for (let root = 1, i = 0; i < paritySize; i++, root = multiply(root, 2)) {
    for (let j = 0; j < paritySize; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] || 0)
  }
  const parity = []
  for (let block = 0; block < blocks; block++) {
    const remainder = new Uint8Array(paritySize)
    for (const byte of data.subarray(block * blockSize, (block + 1) * blockSize)) {
      const factor = byte ^ remainder[0]
      remainder.copyWithin(0, 1)
      remainder[paritySize - 1] = 0
      for (let j = 0; j < paritySize; j++) remainder[j] ^= multiply(divisor[j], factor)
    }
    parity.push(remainder)
  }
  const codewords = []
  for (let i = 0; i < blockSize; i++) {
    for (let block = 0; block < blocks; block++) codewords.push(data[block * blockSize + i])
  }
  for (let i = 0; i < paritySize; i++) {
    for (const remainder of parity) codewords.push(remainder[i])
  }

  const size = 17 + 4 * version
  const modules = Array.from({ length: size }, () => new Int8Array(size).fill(-1))
  function set (x, y, dark) {
    if (x >= 0 && y >= 0 && x < size && y < size) modules[y][x] = Number(dark)
  }
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy))
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4)
      }
    }
  }
  const centers = version === 4 ? [[26, 26]] : [[30, 6], [6, 30], [30, 30], [54, 30], [30, 54], [54, 54]]
  for (const [cx, cy] of centers) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }
  }

  // Format bits for level L and mask 0, including BCH parity.
  const format = 0x77c4
  for (let i = 0; i < 15; i++) {
    const bit = (format >>> i) & 1
    if (i < 8) {
      set(8, i >= 6 ? i + 1 : i, bit)
      set(size - 1 - i, 8, bit)
    } else {
      set(i === 8 ? 7 : 14 - i, 8, bit)
      set(8, size - 15 + i, bit)
    }
  }
  set(8, size - 8, true)
  if (version >= 7) {
    let remainder = version
    for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25)
    const info = (version << 12) | remainder
    for (let i = 0; i < 18; i++) {
      const x = size - 11 + i % 3
      const y = Math.floor(i / 3)
      const bit = (info >>> i) & 1
      set(x, y, bit)
      set(y, x, bit)
    }
  }

  let bitIndex = 0
  let up = true
  for (let right = size - 1; right > 0; right -= 2, up = !up) {
    if (right === 6) right--
    for (let row = 0; row < size; row++) {
      const y = up ? size - 1 - row : row
      for (let x = right; x >= right - 1; x--) {
        if (modules[y][x] !== -1) continue
        const bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex % 8))) & 1
        set(x, y, bit ^ ((x + y) % 2 === 0))
        bitIndex++
      }
    }
  }

  const context = canvas.getContext('2d')
  if (!context) return false
  const quiet = 4
  const scale = 4
  canvas.width = canvas.height = (size + quiet * 2) * scale
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#000'
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) context.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale)
    }
  }
  return true
}
