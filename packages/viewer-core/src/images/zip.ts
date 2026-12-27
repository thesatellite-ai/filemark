/**
 * A small ZIP writer: several images become one download. The files are stored
 * as they are, since PNG and JPEG are packed already.
 */
export interface ZipEntry {
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_RECORD = 0x06054b50;
const VERSION = 20;
/** The names are UTF-8. */
const UTF8_FLAG = 0x0800;
/** Without the ZIP64 extension, sizes and offsets have 32 bits and the count 16. */
const MAX_BYTES = 0xffffffff;
const MAX_FILES = 0xffff;

let table: Uint32Array | null = null;

export function crc32(data: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Date and time as DOS writes them: two 16-bit numbers. */
function dosTime(at: Date): { time: number; date: number } {
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date: ((Math.max(at.getFullYear(), 1980) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

export function zip(entries: ZipEntry[], at = new Date()): Blob {
  if (entries.length > MAX_FILES) throw new Error("Too many files for one zip file.");
  const { time, date } = dosTime(at);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = new TextEncoder().encode(name);
    /** What the local header and the central list both say about a file. */
    const about = (view: DataView, start: number): void => {
      view.setUint16(start, VERSION, true);
      view.setUint16(start + 2, UTF8_FLAG, true);
      view.setUint16(start + 4, 0, true); // stored, not packed
      view.setUint16(start + 6, time, true);
      view.setUint16(start + 8, date, true);
      view.setUint32(start + 10, crc, true);
      view.setUint32(start + 14, data.length, true);
      view.setUint32(start + 18, data.length, true);
      view.setUint16(start + 22, nameBytes.length, true);
    };
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, LOCAL_HEADER, true);
    about(l, 4);
    local.set(nameBytes, 30);

    const entry = new Uint8Array(46 + nameBytes.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, CENTRAL_HEADER, true);
    c.setUint16(4, VERSION, true);
    about(c, 6);
    c.setUint32(42, offset, true);
    entry.set(nameBytes, 46);

    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
    if (offset > MAX_BYTES) throw new Error("The images are too large for one zip file.");
  }

  const centralSize = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, END_RECORD, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, centralSize, true);
  e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
