export function validSignatureImage(bytes: Uint8Array, type: string) {
  if (bytes.length > 1572864 || bytes.length < 12) return false;
  if (type === "image/png") {
    if (![137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b) || bytes.length < 45) return false;
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let offset = 8, header = false, imageData = false;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset), kind = String.fromCharCode(...bytes.slice(offset+4,offset+8));
      if (offset + 12 + length > bytes.length) return false;
      if (!header) {
        if (kind !== "IHDR" || length !== 13) return false;
        const width=view.getUint32(offset+8),height=view.getUint32(offset+12);
        if (!width || !height || width*height>16_000_000) return false;
        header=true;
      }
      if (kind === "IDAT" && length > 0) imageData=true;
      if (kind === "IEND") return length === 0 && imageData && offset+12 === bytes.length;
      offset += length+12;
    }
    return false;
  }
  if (type === "image/jpeg") return bytes.length>20 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes[bytes.length-2]===255 && bytes[bytes.length-1]===217;
  if (type === "image/webp") return bytes.length>20 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP" && new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)===bytes.length-8;
  return false;
}
