import { inflateRawSync } from 'node:zlib';

export const MAX_ORB_ARCHIVE_BYTES = 21 * 1024 * 1024;
const limits = new Map<string, number>([
  ['manifest.json', 65536], ['model.glb', 20 * 1024 * 1024], ['image.png',5*1024*1024],
  ['graphics.json', 65536], ['effects.json', 65536], ['states.json', 65536],
]);
const crcTable = Uint32Array.from({length: 256}, (_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n >>> 0;
});
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}
function invalid(): never { throw new Error('Archive ZIP invalide ou non prise en charge.'); }
function checkEntry(name: string, size: number) {
  const limit = limits.get(name);
  if (limit === undefined || size < 1 || size > limit) invalid();
}

function checkSet(entries:Map<string,Buffer>) {
  if(entries.size!==5 || !['manifest.json','graphics.json','effects.json','states.json'].every(n=>entries.has(n)) || entries.has('model.glb')===entries.has('image.png')) invalid();
}

// ZIP classique, sans ZIP64, chiffrement, liens, chemins ni extraction sur disque.
// Lecture des entrées stockées (0) et DEFLATE (8), avec taille bornée et CRC.
export function readOrbZip(zip: Buffer): Map<string, Buffer> {
  if (zip.length < 22 || zip.length > MAX_ORB_ARCHIVE_BYTES) invalid();
  const end = zip.length - 22;
  if (zip.readUInt32LE(end) !== 0x06054b50 ||
      zip.readUInt16LE(end+4) !== 0 || zip.readUInt16LE(end+6) !== 0 ||
      zip.readUInt16LE(end+8) !== 5 || zip.readUInt16LE(end+10) !== 5 ||
      zip.readUInt16LE(end+20) !== 0) invalid();
  const cdSize = zip.readUInt32LE(end+12), cdStart = zip.readUInt32LE(end+16);
  if (cdStart + cdSize !== end) invalid();
  const result = new Map<string, Buffer>();
  const intervals: [number, number][] = [];
  let pos = cdStart;
  for (let i=0; i<5; i++) {
    if (pos+46 > end || zip.readUInt32LE(pos) !== 0x02014b50) invalid();
    const flags=zip.readUInt16LE(pos+8), method=zip.readUInt16LE(pos+10);
    const crc=zip.readUInt32LE(pos+16), packed=zip.readUInt32LE(pos+20), size=zip.readUInt32LE(pos+24);
    const nl=zip.readUInt16LE(pos+28), el=zip.readUInt16LE(pos+30), cl=zip.readUInt16LE(pos+32);
    const offset=zip.readUInt32LE(pos+42);
    if ((flags & ~0x800) !== 0 || (method !== 0 && method !== 8) ||
        zip.readUInt16LE(pos+34) !== 0 || pos+46+nl+el+cl > end ||
        ((zip.readUInt32LE(pos+38) >>> 16) & 0xf000) === 0xa000) invalid();
    const nameBytes=zip.subarray(pos+46,pos+46+nl), name=nameBytes.toString('utf8');
    checkEntry(name,size);
    if (result.has(name) || offset+30 > cdStart || zip.readUInt32LE(offset) !== 0x04034b50) invalid();
    const localName=zip.readUInt16LE(offset+26), localExtra=zip.readUInt16LE(offset+28);
    const start=offset+30+localName+localExtra, stop=start+packed;
    if (stop>cdStart || localName!==nl || !zip.subarray(offset+30,offset+30+localName).equals(nameBytes) ||
        zip.readUInt16LE(offset+6)!==flags || zip.readUInt16LE(offset+8)!==method ||
        zip.readUInt32LE(offset+14)!==crc || zip.readUInt32LE(offset+18)!==packed ||
        zip.readUInt32LE(offset+22)!==size || (method===0 && packed!==size)) invalid();
    const compressed=zip.subarray(start,stop);
    const bytes=method===0 ? Buffer.from(compressed) : inflateRawSync(compressed,{maxOutputLength:size});
    if (bytes.length!==size || crc32(bytes)!==crc) invalid();
    result.set(name,bytes);
    intervals.push([offset,stop]);
    pos+=46+nl+el+cl;
  }
  if (pos!==end) invalid();
  let cursor=0;
  for (const [start,stop] of intervals.sort((a,b)=>a[0]-b[0])) {
    if (start!==cursor) invalid();
    cursor=stop;
  }
  if (cursor!==cdStart) invalid();
  checkSet(result);
  return result;
}

// Format ZIP standard sans compression : export rapide, aucune dépendance.
export function writeOrbZip(entries: Map<string,Buffer>): Buffer {
  checkSet(entries);
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset=0;
  for (const [name,data] of entries) {
    checkEntry(name,data.length);
    const filename=Buffer.from(name,'utf8'), crc=crc32(data);
    const h=Buffer.alloc(30), c=Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20,4); h.writeUInt16LE(0x800,6);
    h.writeUInt16LE(33,12); h.writeUInt32LE(crc,14); h.writeUInt32LE(data.length,18);
    h.writeUInt32LE(data.length,22); h.writeUInt16LE(filename.length,26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20,4); c.writeUInt16LE(20,6); c.writeUInt16LE(0x800,8);
    c.writeUInt16LE(33,14); c.writeUInt32LE(crc,16); c.writeUInt32LE(data.length,20);
    c.writeUInt32LE(data.length,24); c.writeUInt16LE(filename.length,28); c.writeUInt32LE(offset,42);
    local.push(h,filename,data); central.push(c,filename);
    offset+=h.length+filename.length+data.length;
  }
  const dir=Buffer.concat(central), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.size,8); end.writeUInt16LE(entries.size,10);
  end.writeUInt32LE(dir.length,12); end.writeUInt32LE(offset,16);
  const archive=Buffer.concat([...local,dir,end]);
  if (archive.length>MAX_ORB_ARCHIVE_BYTES) invalid();
  return archive;
}
