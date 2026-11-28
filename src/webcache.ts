// Decodes one value of the Claude app's web storage (one of its database's blob files) into a
// plain JS value, in memory, with no dependencies. Three layers: the storage's wrapper (FF 11 02
// means the rest is compressed), the page engine's header (FF 15, then a 13-byte trailer tag
// FE …), and the script engine's own serialization of values. docs/architecture.md names the
// formats. Every read is bounds-checked and the work is capped, so a damaged or hostile file
// throws instead of hanging the server or filling its memory. Only src/cloud.ts uses it.

export const MAX_FILE = 32 * 1024 * 1024; // a cache file larger than this isn't read
const MAX_OUT = 16 * 1024 * 1024; // nor one that says it decompresses to more
const MAX_VALUES = 2_000_000; // nor one that holds more values than this

const bad = (what: string, at: number) => new Error(`${what} at byte ${at}`);

export function unpack(src: Uint8Array): Uint8Array {
  let p = 0, len = 0, shift = 0;
  for (;;) {
    if (p >= src.length || shift > 28) throw bad("compressed length", p);
    const b = src[p++];
    len += (b & 0x7f) * 2 ** shift;
    if (b < 0x80) break;
    shift += 7;
  }
  if (len > MAX_OUT) throw bad("compressed length too large", 0);
  const out = new Uint8Array(len);
  let o = 0;
  const need = (n: number) => { if (p + n > src.length) throw bad("compressed past the end", p); };
  while (p < src.length) {
    const tag = src[p++], kind = tag & 3;
    if (kind === 0) {
      let n = tag >>> 2;
      if (n >= 60) {
        const bytes = n - 59;
        need(bytes);
        n = 0;
        for (let i = 0; i < bytes; i++) n += src[p++] * 2 ** (8 * i);
      }
      n += 1;
      need(n);
      if (o + n > len) throw bad("compressed literal past its length", p);
      out.set(src.subarray(p, p + n), o);
      o += n;
      p += n;
    } else {
      let n: number, off: number;
      if (kind === 1) { need(1); n = ((tag >>> 2) & 7) + 4; off = ((tag >>> 5) << 8) | src[p++]; }
      else if (kind === 2) { need(2); n = (tag >>> 2) + 1; off = src[p] | (src[p + 1] << 8); p += 2; }
      else { need(4); n = (tag >>> 2) + 1; off = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16)) + src[p + 3] * 2 ** 24; p += 4; }
      if (off === 0 || off > o || o + n > len) throw bad("compressed copy out of range", p);
      for (let i = 0; i < n; i++) out[o + i] = out[o - off + i];
      o += n;
    }
  }
  if (o !== len) throw bad("compressed short", p);
  return out;
}

// One-byte strings are Latin-1 (every byte is its own code point), not windows-1252.
function latin1(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

export function deserialize(buf: Uint8Array): unknown {
  let p = 0, version = 0, count = 0;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const refs: unknown[] = [];
  const need = (n: number) => { if (p + n > buf.length) throw bad("value past the end", p); };
  const byte = () => { need(1); return buf[p++]; };
  const varint = () => {
    let r = 0, s = 0;
    for (;;) {
      const b = byte();
      r += (b & 0x7f) * 2 ** s;
      if (b < 0x80) return r;
      s += 7;
      if (s > 63) throw bad("varint too long", p);
    }
  };
  const zig = () => { const u = varint(); return u % 2 ? -(u + 1) / 2 : u / 2; };
  const bytes = (n: number) => { need(n); const b = buf.subarray(p, p + n); p += n; return b; };
  const dec8 = new TextDecoder("utf-8"), dec16 = new TextDecoder("utf-16le");
  const peek = () => { need(1); return buf[p]; };
  // A key and its value, as a plain property: "__proto__" too, never an object's prototype. On an
  // array, never "length" or an index past what the file could hold, which would make the array
  // billions long and anything that walks it never end.
  const put = (o: object, k: unknown, v: unknown, array: boolean) => {
    const key = String(k);
    if (array && (key === "length" || (/^\d+$/.test(key) && Number(key) >= buf.length))) throw bad("array index", p);
    Object.defineProperty(o, key, { value: v, writable: true, enumerable: true, configurable: true });
  };
  const read = (): unknown => {
    if (++count > MAX_VALUES) throw bad("too many values", p);
    for (;;) {
      const t = byte();
      switch (t) {
        case 0x00: continue; // padding
        case 0xff: version = byte(); continue; // a version tag (the page engine's, then the script engine's)
        case 0xfe: need(12); p += 12; continue; // the page engine's trailer offset (8 bytes) and size (4)
        case 0x5f: return undefined; // _
        case 0x30: return null; // 0
        case 0x54: return true; // T
        case 0x46: return false; // F
        case 0x49: return zig(); // I
        case 0x55: return varint(); // U
        case 0x4e: { need(8); const v = dv.getFloat64(p, true); p += 8; return v; } // N
        case 0x44: { need(8); const v = dv.getFloat64(p, true); p += 8; const d = new Date(v); refs.push(d); return d; } // D
        case 0x22: return latin1(bytes(varint())); // " one-byte
        case 0x63: return dec16.decode(bytes(varint())); // c two-byte
        case 0x53: return dec8.decode(bytes(varint())); // S utf-8
        case 0x5e: { const i = varint(); if (i >= refs.length) throw bad("back reference", p); return refs[i]; } // ^
        case 0x6f: { // o object
          const obj: Record<string, unknown> = {};
          refs.push(obj);
          for (;;) {
            if (peek() === 0x7b) { p++; varint(); return obj; }
            const k = read();
            put(obj, k, read(), false);
          }
        }
        case 0x41: { // A dense array
          const n = varint();
          if (n > buf.length) throw bad("array length", p);
          const arr: unknown[] = [];
          refs.push(arr);
          for (let i = 0; i < n; i++) arr.push(read());
          for (;;) {
            if (peek() === 0x24) { p++; varint(); varint(); return arr; }
            const k = read();
            put(arr, k, read(), true);
          }
        }
        case 0x61: { // a sparse array
          const n = varint();
          if (n > buf.length) throw bad("array length", p);
          const arr: unknown[] = new Array(n);
          refs.push(arr);
          for (;;) {
            if (peek() === 0x40) { p++; varint(); varint(); return arr; }
            const k = read();
            put(arr, k, read(), true);
          }
        }
        case 0x3b: { const m = new Map(); refs.push(m); for (;;) { if (peek() === 0x3a) { p++; varint(); return m; } m.set(read(), read()); } } // ; Map
        case 0x27: { const st = new Set(); refs.push(st); for (;;) { if (peek() === 0x2c) { p++; varint(); return st; } st.add(read()); } } // ' Set
        case 0x42: { // B ArrayBuffer, and the view on it that may follow (V: its kind, offset and length, and flags
          // since version 14), which belongs to it and takes a reference of its own
          const b = bytes(varint()).slice();
          refs.push(b);
          if (p < buf.length && buf[p] === 0x56) { p++; byte(); varint(); varint(); if (version >= 14) varint(); refs.push(b); }
          return b;
        }
        case 0x5a: { const bits = varint(); bytes(Math.floor(bits / 2)); return null; } // Z BigInt, not needed
        default: throw bad(`tag 0x${t.toString(16)}`, p - 1);
      }
    }
  };
  return read();
}

export function decodeValue(raw: Uint8Array): unknown {
  if (raw.length > MAX_FILE) throw new Error("file too large");
  if (raw[0] === 0xff && raw[1] === 0x11 && raw[2] === 0x02) return deserialize(unpack(raw.subarray(3)));
  return deserialize(raw);
}
