/**
 * SWF Cheat Patcher for sports_heads_football_championship.swf
 * Patches DoABC bytecode (uncompresses CWS -> edits DoABC -> recompresses CWS):
 *  1. Free Upgrades (bypass "Not enough cash !" check)
 *  2. Buying upgrades ADDS cash instead of subtracting
 *  3. Classic Players / World Cup Stars always unlocked
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const srcPath = path.join(__dirname, '..', 'sports_heads_football_championship.swf');
const outOrig = path.join(__dirname, '..', 'web', 'sports_heads_football_championship.swf');
const outCheat = path.join(__dirname, '..', 'web', 'sports_heads_football_championship_cheat.swf');

fs.mkdirSync(path.dirname(outOrig), { recursive: true });
fs.copyFileSync(srcPath, outOrig);

const buf = fs.readFileSync(srcPath);
const sig = buf.slice(0, 3).toString('ascii');
const ver = buf[3];
const rawData = sig === 'CWS' ? zlib.inflateSync(buf.slice(8)) : buf.slice(8);
const data = Buffer.from(rawData);

const nbits = data[0] >> 3;
let pos = Math.ceil((5 + nbits * 4) / 8) + 4;
let abcStart = -1, abcLen = -1;

while (pos < data.length) {
  const th = data.readUInt16LE(pos);
  const code = th >> 6;
  let tlen = th & 0x3F;
  let hdrSize = 2;
  if (tlen === 0x3F) {
    tlen = data.readUInt32LE(pos + 2);
    hdrSize = 6;
  }
  if (code === 82) {
    abcStart = pos + hdrSize;
    abcLen = tlen;
    break;
  }
  pos += hdrSize + tlen;
  if (code === 0) break;
}

if (abcStart < 0) throw new Error('DoABC tag not found');
const abc = data.subarray(abcStart, abcStart + abcLen);

// Patch 1: Bypass "Not enough cash !" (iflt +172 -> pop, pop, nop, nop)
const cashSig = Buffer.from('66dd155d1460a81346140166de15240166df15d366df15930eac0000', 'hex');
const cashOff = abc.indexOf(cashSig);
if (cashOff === -1) throw new Error('Cash check pattern not found');
// Replace last 4 bytes (0e ac 00 00) with 29 29 02 02 (pop, pop, nop, nop)
abc[cashOff + cashSig.length - 4] = 0x29;
abc[cashOff + cashSig.length - 3] = 0x29;
abc[cashOff + cashSig.length - 2] = 0x02;
abc[cashOff + cashSig.length - 1] = 0x02;

// Patch 2: Buying an upgrade ADDS cash instead of subtracting (a1 subtract -> a0 add)
const subSig = Buffer.from('66de15240166df15d366df15a161dd15', 'hex');
const subOff = abc.indexOf(subSig);
if (subOff === -1) throw new Error('Subtract cash pattern not found');
abc[subOff + 12] = 0xa0; // add

// Patch 3: Always unlock Classic Players / World Cup Stars (iffalse +45 -> pop, nop, nop, nop)
const classicSig = Buffer.from('668614122d00005ec108241c68c108', 'hex');
const classicOff = abc.indexOf(classicSig);
if (classicOff === -1) throw new Error('Classic unlock pattern not found');
abc[classicOff + 3] = 0x29; // pop
abc[classicOff + 4] = 0x02; // nop
abc[classicOff + 5] = 0x02; // nop
abc[classicOff + 6] = 0x02; // nop

// Patch 4: Embed Copyright DefineEditText directly on Frame 5 (menu) + RemoveObject2 on Frame 14 (levelSelect)
function createBitWriter() {
  const bytes = []; let cur = 0, bits = 0;
  return {
    writeBits(v, c) { for (let i = c - 1; i >= 0; i--) { cur = (cur << 1) | ((v >>> i) & 1); bits++; if (bits === 8) { bytes.push(cur); cur = 0; bits = 0; } } },
    writeSBits(v, c) { this.writeBits(v < 0 ? (1 << c) + v : v, c); },
    toBuffer() { if (bits > 0) bytes.push(cur << (8 - bits)); return Buffer.from(bytes); }
  };
}
function buildRect(xmin, xmax, ymin, ymax) {
  const m = Math.max(Math.abs(xmin), Math.abs(xmax), Math.abs(ymin), Math.abs(ymax));
  const nb = Math.max(1, m === 0 ? 1 : Math.floor(Math.log2(m)) + 2);
  const bw = createBitWriter();
  bw.writeBits(nb, 5); bw.writeSBits(xmin, nb); bw.writeSBits(xmax, nb); bw.writeSBits(ymin, nb); bw.writeSBits(ymax, nb);
  return bw.toBuffer();
}
function buildMatrix(tx, ty) {
  const bw = createBitWriter();
  bw.writeBits(0, 1); bw.writeBits(0, 1);
  const m = Math.max(Math.abs(tx), Math.abs(ty));
  const nb = Math.max(1, m === 0 ? 1 : Math.floor(Math.log2(m)) + 2);
  bw.writeBits(1, 5); bw.writeBits(nb, 5); bw.writeSBits(tx, nb); bw.writeSBits(ty, nb);
  // Wait: HasScale(0), HasRotate(0), NTranslateBits(nb)
  const bw2 = createBitWriter();
  bw2.writeBits(0, 1); bw2.writeBits(0, 1); bw2.writeBits(nb, 5); bw2.writeSBits(tx, nb); bw2.writeSBits(ty, nb);
  return bw2.toBuffer();
}
function makeTag(code, body) {
  if (body.length >= 0x3F) {
    const h = Buffer.alloc(6); h.writeUInt16LE((code << 6) | 0x3F, 0); h.writeUInt32LE(body.length, 2);
    return Buffer.concat([h, body]);
  }
  const h = Buffer.alloc(2); h.writeUInt16LE((code << 6) | body.length, 0);
  return Buffer.concat([h, body]);
}
function buildCopyrightEditText(charId, text) {
  const idBuf = Buffer.alloc(2); idBuf.writeUInt16LE(charId, 0);
  const bounds = buildRect(0, 6200, 0, 500);
  // Flags: HasText(0x80)|ReadOnly(0x08)|HasTextColor(0x04)|HasFont(0x01) = 0x8d; NoSelect(0x10)|UseOutlines(0x01) = 0x11
  const flags = Buffer.from([0x8d, 0x11]);
  const font = Buffer.alloc(4); font.writeUInt16LE(14, 0); font.writeUInt16LE(300, 2); // FontID 14, height 15pt
  const color = Buffer.from([255, 255, 0, 255]); // Yellow RGBA
  const varName = Buffer.from([0]);
  const initText = Buffer.from(text + '\0', 'utf8');
  return Buffer.concat([idBuf, bounds, flags, font, color, varName, initText]);
}

function buildShopEditText(charId, boundsRect, text, heightTwips, rgba) {
  const idBuf = Buffer.alloc(2); idBuf.writeUInt16LE(charId, 0);
  const bounds = buildRect(...boundsRect);
  const flags = Buffer.from([0x8d, 0x11]); // HasText|ReadOnly|HasTextColor|HasFont + NoSelect|UseOutlines
  const font = Buffer.alloc(4); font.writeUInt16LE(14, 0); font.writeUInt16LE(heightTwips, 2);
  const color = Buffer.from(rgba);
  const varName = Buffer.from([0]);
  const initText = Buffer.from(text + '\0', 'utf8');
  return Buffer.concat([idBuf, bounds, flags, font, color, varName, initText]);
}

const SHOP_VI_LABELS = {
  // Shop (shop_91)
  468: { bounds: [694, 2800, 43, 400], text: 'TIEN DOI', h: 300, color: [0, 0, 0, 255] },
  473: { bounds: [704, 3400, 43, 400], text: 'VO DICH DE MO', h: 240, color: [255, 255, 255, 255] },
  475: { bounds: [687, 2900, 52, 420], text: 'KHUNG NHO', h: 300, color: [255, 255, 255, 255] },
  478: { bounds: [678, 2600, 56, 440], text: 'NHAY', h: 300, color: [255, 255, 255, 255] },
  479: { bounds: [706, 2600, 52, 420], text: 'TOC DO', h: 300, color: [255, 255, 255, 255] },
  480: { bounds: [704, 2600, 43, 400], text: 'LUI LAI', h: 300, color: [255, 255, 255, 255] },
  484: { bounds: [706, 2600, 52, 420], text: 'LUC SUT', h: 300, color: [255, 255, 255, 255] },
  487: { bounds: [704, 2600, 43, 400], text: 'KHONG LO', h: 300, color: [255, 255, 255, 255] },
  488: { bounds: [696, 2700, 17, 360], text: "(PHIM 'B')", h: 220, color: [255, 255, 255, 255] },
  489: { bounds: [413, 3000, 241, 1176], text: 'CUA HANG', h: 520, color: [255, 255, 255, 255] },
  // Bottom 3 buttons & Play button
  436: { bounds: [200, 2600, 80, 560], text: 'TRANG CHU', h: 360, color: [14, 90, 38, 255] },
  358: { bounds: [200, 2600, 80, 560], text: 'HUONG DAN', h: 360, color: [14, 90, 38, 255] },
  429: { bounds: [200, 2600, 80, 560], text: 'THANH TUU', h: 360, color: [14, 90, 38, 255] },
  253: { bounds: [50, 2200, 124, 666], text: 'CHOI NGAY', h: 420, color: [14, 90, 38, 255] },
  // Instructions 18 power-ups
  240: { bounds: [567, 2500, 4, 260], text: 'TANG TOC DO', h: 200, color: [255, 255, 255, 255] },
  241: { bounds: [623, 2500, 4, 260], text: 'GIAM TOC DO', h: 200, color: [255, 255, 255, 255] },
  242: { bounds: [572, 2500, 6, 260], text: 'NHAY CAO HON', h: 200, color: [255, 255, 255, 255] },
  243: { bounds: [623, 2500, 6, 260], text: 'NHAY THAP DI', h: 200, color: [255, 255, 255, 255] },
  244: { bounds: [571, 2800, 6, 387], text: 'DONG BANG DOI THU', h: 190, color: [255, 255, 255, 255] },
  245: { bounds: [622, 2800, 6, 387], text: 'TU DONG BANG MINH', h: 190, color: [255, 255, 255, 255] },
  246: { bounds: [572, 2500, 4, 260], text: 'KHUNG THANH TO', h: 200, color: [255, 255, 255, 255] },
  247: { bounds: [618, 2500, 4, 260], text: 'KHUNG THANH NHO', h: 200, color: [255, 255, 255, 255] },
  251: { bounds: [572, 2500, 6, 260], text: 'HOA KHONG LO', h: 200, color: [255, 255, 255, 255] },
  248: { bounds: [623, 2500, 6, 260], text: 'THU NHO LAI', h: 200, color: [255, 255, 255, 255] },
  327: { bounds: [572, 2500, 6, 260], text: 'GAY CHAN MINH', h: 200, color: [255, 255, 255, 255] },
  328: { bounds: [623, 2600, 4, 260], text: 'DOI THU GAY CHAN', h: 200, color: [255, 255, 255, 255] },
  325: { bounds: [568, 2500, 4, 260], text: 'BOM NO', h: 200, color: [255, 255, 255, 255] },
  326: { bounds: [618, 2500, 4, 260], text: 'BONG XIT', h: 200, color: [255, 255, 255, 255] },
  329: { bounds: [618, 2500, 4, 260], text: 'BONG TO', h: 200, color: [255, 255, 255, 255] },
  250: { bounds: [623, 2500, 6, 260], text: 'BONG SIEU NAY', h: 200, color: [255, 255, 255, 255] },
  330: { bounds: [618, 2500, 4, 260], text: 'BONG NHO', h: 200, color: [255, 255, 255, 255] },
  249: { bounds: [623, 2500, 6, 260], text: 'CDV CHAY RONG', h: 200, color: [255, 255, 255, 255] },
  // Main menu buttons & Close button
  343: { bounds: [80, 3200, 60, 560], text: 'CHOI MOI', h: 380, color: [14, 90, 38, 255] },
  353: { bounds: [80, 3200, 60, 560], text: 'CHOI TIEP', h: 380, color: [14, 90, 38, 255] },
  360: { bounds: [80, 3200, 60, 560], text: '2 NGUOI', h: 380, color: [14, 90, 38, 255] },
  451: { bounds: [100, 2200, 60, 460], text: 'DONG', h: 340, color: [255, 255, 255, 255] },
  // 17 Achievements
  439: { bounds: [0, 11000, 0, 320], text: 'Cuu Thua Phut Chot - Can pha bong ngay vach voi', h: 220, color: [255, 255, 255, 255] },
  440: { bounds: [0, 11000, 0, 320], text: 'Nha Vo Dich! - Vo dich giai SPORTS HEADS!', h: 220, color: [255, 255, 255, 255] },
  441: { bounds: [0, 11000, 0, 320], text: 'Thu Chac - Thang tran khong thung luoi', h: 220, color: [255, 255, 255, 255] },
  442: { bounds: [0, 11000, 0, 320], text: 'Cau Bong Tu San Nha - Ghi ban tu phan san nha', h: 220, color: [255, 255, 255, 255] },
  443: { bounds: [0, 11000, 0, 320], text: 'Phan Luoi Nha - Ep doi thu tu da phan luoi', h: 220, color: [255, 255, 255, 255] },
  444: { bounds: [0, 11000, 0, 320], text: 'Phut Bu Gio - Ghi ban thang o 5 giay cuoi', h: 220, color: [255, 255, 255, 255] },
  445: { bounds: [0, 11000, 0, 320], text: 'Khoi Dau Nhu Mo - Ghi ban trong 5 giay dau', h: 220, color: [255, 255, 255, 255] },
  446: { bounds: [0, 11000, 0, 320], text: 'Cap Doi - Choi 1 tran che do 2 Nguoi', h: 220, color: [255, 255, 255, 255] },
  447: { bounds: [0, 11000, 0, 320], text: 'Sut Can Thanh - Sut ghi ban sat vach voi', h: 220, color: [255, 255, 255, 255] },
  448: { bounds: [0, 11000, 0, 320], text: 'Danh Dau Tren Khong - Dung tren dau doi thu ghi ban', h: 220, color: [255, 255, 255, 255] },
  453: { bounds: [0, 11000, 0, 320], text: 'Vua Nguoc Dong - Loi nguoc dong khi bi dan 3 ban', h: 220, color: [255, 255, 255, 255] },
  454: { bounds: [0, 11000, 0, 320], text: 'CDV Chay Rong - Ghi ban khi co CDV chay tren san', h: 220, color: [255, 255, 255, 255] },
  455: { bounds: [0, 11000, 0, 320], text: 'Vo Le Tren Khong - Vua nhay vua sut ghi ban', h: 220, color: [255, 255, 255, 255] },
  456: { bounds: [0, 11000, 0, 320], text: 'Ti Hon Ghi Ban - Ghi ban khi dang bi thu nho', h: 220, color: [255, 255, 255, 255] },
  457: { bounds: [0, 11000, 0, 320], text: 'Khung Thanh Nho - Ghi ban vao khung thanh thu nho', h: 220, color: [255, 255, 255, 255] },
  458: { bounds: [0, 11000, 0, 320], text: 'Dau Khong Lo - Ghi ban khi dang hoa khong lo', h: 220, color: [255, 255, 255, 255] },
  459: { bounds: [0, 11000, 0, 320], text: 'Sut Ca Nguoi - Da vang doi thu vao luoi nha', h: 220, color: [255, 255, 255, 255] }
};

function buildSolidRectShape(shapeId, wTwips, hTwips, rgba) {
  const idBuf = Buffer.alloc(2); idBuf.writeUInt16LE(shapeId, 0);
  const bounds = buildRect(0, wTwips, 0, hTwips);
  const fillHdr = Buffer.from([1, 0x00, rgba[0], rgba[1], rgba[2], rgba[3], 0]); // 1 solid fill, 0 line styles
  const bw = createBitWriter();
  bw.writeBits(1, 4); bw.writeBits(0, 4); // NumFillBits=1, NumLineBits=0
  bw.writeBits(0, 1); bw.writeBits(0, 1); bw.writeBits(0, 1); bw.writeBits(1, 1); bw.writeBits(0, 1); bw.writeBits(0, 1);
  bw.writeBits(1, 1); // FillStyle1 = 1
  for (const [vert, delta] of [[0, wTwips], [1, hTwips], [0, -wTwips], [1, -hTwips]]) {
    bw.writeBits(1, 1); bw.writeBits(1, 1); bw.writeBits(13, 4); // 15-bit signed (max 16383)
    bw.writeBits(0, 1); bw.writeBits(vert, 1); bw.writeSBits(delta, 15);
  }
  bw.writeBits(0, 6);
  return Buffer.concat([idBuf, bounds, fillHdr, bw.toBuffer()]);
}

const nbits2 = data[0] >> 3;
const hdrEnd = Math.ceil((5 + nbits2 * 4) / 8) + 4;
const chunks = [data.subarray(0, hdrEnd)];
let p2 = hdrEnd, frame = 1;
const copyId = 699;
const copyDepth = 999;

while (p2 < data.length) {
  const th = data.readUInt16LE(p2);
  const code = th >> 6;
  let tlen = th & 0x3F, hs = 2;
  if (tlen === 0x3F) { tlen = data.readUInt32LE(p2 + 2); hs = 6; }
  const body = data.subarray(p2 + hs, p2 + hs + tlen);
  if (code === 11 && tlen >= 2) {
    const cid = body.readUInt16LE(0);
    if (SHOP_VI_LABELS[cid]) {
      const cfg = SHOP_VI_LABELS[cid];
      chunks.push(makeTag(37, buildShopEditText(cid, cfg.bounds, cfg.text, cfg.h, cfg.color)));
      p2 += hs + tlen;
      continue;
    }
  }
  if (code === 26 && frame === 5 && tlen >= 5 && (body[0] & 0x02)) {
    // Remove Sports Heads Tennis (363) & Play More Games (419) from Main Menu
    const cid = body.readUInt16LE(3);
    if (cid === 363 || cid === 419) {
      p2 += hs + tlen;
      continue;
    }
  }
  if (code === 1 && frame === 4) {
    // Cover top English text on Instructions (Frame 4) at high depth (20000+) & add Vietnamese labels
    const covers = [
      { id: 710, depth: 20000, x: 2400, y: 0, w: 11200, h: 3000 },     // Center title + 2 lines
      { id: 717, depth: 20001, x: 300, y: 1280, w: 2100, h: 460 },     // OPPONENT label (below head)
      { id: 718, depth: 20002, x: 13600, y: 1280, w: 2100, h: 460 }    // YOU label (below head)
    ];
    for (const c of covers) {
      chunks.push(makeTag(32, buildSolidRectShape(c.id, c.w, c.h, [70, 114, 46, 255])));
      const po = Buffer.alloc(5); po[0] = 0x06; po.writeUInt16LE(c.depth, 1); po.writeUInt16LE(c.id, 3);
      chunks.push(makeTag(26, Buffer.concat([po, buildMatrix(c.x, c.y)])));
    }

    const instHdrs = [
      { id: 711, depth: 20011, x: 5200, y: 140, w: 5600, text: 'HUONG DAN', h: 640 },
      { id: 712, depth: 20012, x: 6700, y: 1200, w: 3000, text: '10 TRAN DAU', h: 240 },
      { id: 713, depth: 20013, x: 750, y: 1340, w: 2000, text: 'DOI THU', h: 240 },
      { id: 714, depth: 20014, x: 14200, y: 1340, w: 1600, text: 'BAN', h: 240 },
      { id: 715, depth: 20015, x: 2500, y: 1860, w: 11000, text: 'DI CHUYEN: MUI TEN | NHAY: MUI TEN LEN | SUT: SPACE', h: 250 },
      { id: 716, depth: 20016, x: 3100, y: 2420, w: 9800, text: 'SUT TRUNG VAT PHAM DE KICH HOAT HIEU UNG:', h: 250 }
    ];
    for (const h of instHdrs) {
      chunks.push(makeTag(37, buildShopEditText(h.id, [0, h.w, 0, h.h + 140], h.text, h.h, [255, 255, 255, 255])));
      const po = Buffer.alloc(5); po[0] = 0x06; po.writeUInt16LE(h.depth, 1); po.writeUInt16LE(h.id, 3);
      chunks.push(makeTag(26, Buffer.concat([po, buildMatrix(h.x, h.y)])));
    }
  }
  if (code === 1 && frame === 5) {
    // Clean up Instructions header overlays when entering Frame 5 (menu)
    for (const d of [20000, 20001, 20002, 20011, 20012, 20013, 20014, 20015, 20016]) {
      const rm = Buffer.alloc(2); rm.writeUInt16LE(d, 0);
      chunks.push(makeTag(28, rm));
    }
    // End of frame 5 (menu): place copyright at bottom-left (x=12px=240tw, y=506px=10120tw)
    chunks.push(makeTag(37, buildCopyrightEditText(copyId, 'MOD BY THANGSTX W/ LLMS')));
    const po = Buffer.alloc(5); po[0] = 0x06; po.writeUInt16LE(copyDepth, 1); po.writeUInt16LE(copyId, 3);
    chunks.push(makeTag(26, Buffer.concat([po, buildMatrix(240, 10120)])));
  }
  if (code === 1 && frame === 6) {
    // Remove when leaving menu frame
    const rm = Buffer.alloc(2); rm.writeUInt16LE(copyDepth, 0);
    chunks.push(makeTag(28, rm));
  }
  chunks.push(makeTag(code, body));
  if (code === 1) frame++;
  p2 += hs + tlen;
  if (code === 0) break;
}

const finalData = Buffer.concat(chunks);
// Re-pack CWS
const compressed = zlib.deflateSync(finalData, { level: 9 });
const header = Buffer.alloc(8);
header.write('CWS', 0, 3, 'ascii');
header[3] = ver;
header.writeUInt32LE(finalData.length + 8, 4);

fs.writeFileSync(outCheat, Buffer.concat([header, compressed]));
console.log('Generated:', outOrig);
console.log('Generated:', outCheat);
