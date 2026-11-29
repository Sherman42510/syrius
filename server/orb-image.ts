import { inflateSync } from 'node:zlib';

export const MAX_ORB_IMAGE_BYTES = 5 * 1024 * 1024;
const signature = Buffer.from([137,80,78,71,13,10,26,10]);
const crcTable = Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
  return n>>>0;
});
function crc32(b:Buffer) {let c=0xffffffff;for(const x of b)c=(c>>>8)^crcTable[(c^x)&255]!;return (c^0xffffffff)>>>0;}
function invalid():never {throw new Error('PNG invalide ou non compatible (1024 pixels maximum).');}
// Canvas PNG only: no animation, interlace, external data or compressed metadata.
export function inspectOrbImage(b:Buffer) {
  if(b.length<45||b.length>MAX_ORB_IMAGE_BYTES||!b.subarray(0,8).equals(signature)) invalid();
  let pos=8,width=0,height=0,channels=0,ended=false,seenData=false,closedData=false;
  const data:Buffer[]=[];
  let chunks=0;
  while(pos+12<=b.length) {
    if(++chunks>4096) invalid();
    const len=b.readUInt32BE(pos), end=pos+12+len;
    if(end>b.length) invalid();
    const tag=b.toString('ascii',pos+4,pos+8), v=b.subarray(pos+8,end-4);
    if(crc32(b.subarray(pos+4,end-4))!==b.readUInt32BE(end-4)) invalid();
    if(pos===8&&tag!=='IHDR') invalid();
    if(tag==='IHDR') {
      if(pos!==8||len!==13) invalid();
      width=v.readUInt32BE(0);height=v.readUInt32BE(4);
      if(!width||!height||width>1024||height>1024||v[8]!==8||![2,6].includes(v[9]!)||v[10]||v[11]||v[12]) invalid();
      channels=v[9]===6?4:3;
    } else if(tag==='IDAT') {
      if(closedData) invalid();
      seenData=true;data.push(v);
    } else if(tag==='IEND') {
      if(len||!seenData||end!==b.length) invalid();
      ended=true;break;
    } else {
      if(!['sRGB','pHYs','gAMA','cHRM'].includes(tag)||len>32) invalid();
      if(seenData) closedData=true;
    }
    pos=end;
  }
  if(!ended) invalid();
  const stride=1+width*channels, expected=stride*height;
  const pixels=inflateSync(Buffer.concat(data),{maxOutputLength:expected});
  if(pixels.length!==expected) invalid();
  for(let y=0;y<height;y++) if(pixels[y*stride]!>4) invalid();
  return {bytes:b.length,width,height};
}
