const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024;
const MAX_ENTRIES = 1002;

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safeName(value) {
  const name = String(value || '').replace(/\\/g, '/');
  if (!name || name.startsWith('/') || name.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Nome de arquivo inválido no pacote de exportação.');
  }
  return name;
}

function dosDateTime(date) {
  const value = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const year = Math.max(1980, value.getFullYear());
  const time = (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate();
  return { time, day };
}

function write16(view, offset, value) { view.setUint16(offset, value, true); }
function write32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

async function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof Blob !== 'undefined' && value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (typeof value === 'string') return new TextEncoder().encode(value);
  throw new Error('Conteúdo inválido no pacote de exportação.');
}

export async function buildEvidenceZip(entries, { createdAt = new Date(), maxBytes = MAX_ARCHIVE_BYTES } = {}) {
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_ENTRIES) {
    throw new Error('O pacote está vazio ou contém arquivos demais.');
  }
  const names = new Set();
  const prepared = [];
  let totalBytes = 0;
  for (const entry of entries) {
    const name = safeName(entry?.name);
    if (names.has(name)) throw new Error('O pacote contém nomes de arquivo duplicados.');
    names.add(name);
    const nameBytes = new TextEncoder().encode(name);
    const data = await toBytes(entry.data);
    if (nameBytes.length > 65535 || data.byteLength > 0xffffffff) throw new Error('Um arquivo excede o limite do formato ZIP.');
    totalBytes += data.byteLength;
    if (totalBytes > maxBytes) throw new Error('O pacote excede o limite de 120 MB. Exporte menos capturas por vez.');
    prepared.push({ nameBytes, data, crc: crc32(data) });
  }

  const stamp = dosDateTime(createdAt);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const item of prepared) {
    const local = new Uint8Array(30 + item.nameBytes.length);
    const localView = new DataView(local.buffer);
    write32(localView, 0, 0x04034b50);
    write16(localView, 4, 20);
    write16(localView, 6, 0x0800);
    write16(localView, 8, 0);
    write16(localView, 10, stamp.time);
    write16(localView, 12, stamp.day);
    write32(localView, 14, item.crc);
    write32(localView, 18, item.data.length);
    write32(localView, 22, item.data.length);
    write16(localView, 26, item.nameBytes.length);
    write16(localView, 28, 0);
    local.set(item.nameBytes, 30);
    localParts.push(local, item.data);

    const central = new Uint8Array(46 + item.nameBytes.length);
    const view = new DataView(central.buffer);
    write32(view, 0, 0x02014b50);
    write16(view, 4, 20);
    write16(view, 6, 20);
    write16(view, 8, 0x0800);
    write16(view, 10, 0);
    write16(view, 12, stamp.time);
    write16(view, 14, stamp.day);
    write32(view, 16, item.crc);
    write32(view, 20, item.data.length);
    write32(view, 24, item.data.length);
    write16(view, 28, item.nameBytes.length);
    write16(view, 30, 0);
    write16(view, 32, 0);
    write16(view, 34, 0);
    write16(view, 36, 0);
    write32(view, 38, 0);
    write32(view, 42, offset);
    central.set(item.nameBytes, 46);
    centralParts.push(central);
    offset += local.length + item.data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  if (offset + centralSize + 22 > 0xffffffff) throw new Error('O pacote excede o limite ZIP clássico.');
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  write32(endView, 0, 0x06054b50);
  write16(endView, 4, 0);
  write16(endView, 6, 0);
  write16(endView, 8, prepared.length);
  write16(endView, 10, prepared.length);
  write32(endView, 12, centralSize);
  write32(endView, 16, offset);
  write16(endView, 20, 0);

  return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' });
}

export const evidenceZipLimits = Object.freeze({ maxArchiveBytes: MAX_ARCHIVE_BYTES, maxEntries: MAX_ENTRIES });
