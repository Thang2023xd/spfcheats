const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');
const { exec } = require('child_process');

let PORT = 8130;
const ROOT = __dirname;
const CHEAT_SWF = path.join(ROOT, 'sports_heads_football_championship_cheat.swf');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.swf': 'application/x-shockwave-flash',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
};

function encodeU30(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
}

function readAbcContext(swfPath) {
  const buf = fs.readFileSync(swfPath);
  const sig = buf.slice(0, 3).toString('ascii');
  const ver = buf[3];
  const data = Buffer.from(sig === 'CWS' ? zlib.inflateSync(buf.slice(8)) : buf.slice(8));
  const nbits = data[0] >> 3;
  let pos = Math.ceil((5 + nbits * 4) / 8) + 4;
  let tagStart = -1, hdrSize = 2, abcStart = -1, abcLen = -1;
  while (pos < data.length) {
    tagStart = pos;
    const th = data.readUInt16LE(pos);
    const code = th >> 6;
    let tlen = th & 0x3F;
    hdrSize = 2;
    if (tlen === 0x3F) { tlen = data.readUInt32LE(pos + 2); hdrSize = 6; }
    if (code === 82) { abcStart = pos + hdrSize; abcLen = tlen; break; }
    pos += hdrSize + tlen;
    if (code === 0) break;
  }
  const abc = data.subarray(abcStart, abcStart + abcLen);
  let p = 4; while (abc[p++] !== 0); p += 4;
  const u30 = () => {
    let r = 0, s = 0, b;
    do { b = abc[p++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80);
    return r >>> 0;
  };
  for (let k = 0; k < 2; k++) { const c = u30(); for (let i = 1; i < c; i++) u30(); }
  const dc = u30(); if (dc > 1) p += (dc - 1) * 8;
  const strPoolStart = p;
  const sc = u30();
  const strs = [''];
  for (let i = 1; i < sc; i++) {
    const l = u30();
    strs.push(abc.slice(p, p + l).toString('utf8'));
    p += l;
  }
  const strPoolEnd = p;
  return { ver, data, tagStart, abcStart, abcLen, abc, strPoolStart, strPoolEnd, strs };
}

function writeSwfWithAbc(ctx, newAbc, swfPath) {
  const newTagHdr = Buffer.alloc(6);
  newTagHdr.writeUInt16LE((82 << 6) | 0x3F, 0);
  newTagHdr.writeUInt32LE(newAbc.length, 2);
  const newData = Buffer.concat([
    ctx.data.subarray(0, ctx.tagStart),
    newTagHdr,
    newAbc,
    ctx.data.subarray(ctx.abcStart + ctx.abcLen)
  ]);
  const compressed = zlib.deflateSync(newData, { level: 9 });
  const swfHdr = Buffer.alloc(8);
  swfHdr.write('CWS', 0, 3, 'ascii');
  swfHdr[3] = ctx.ver;
  swfHdr.writeUInt32LE(newData.length + 8, 4);
  fs.writeFileSync(swfPath, Buffer.concat([swfHdr, compressed]));
}

function parseTeams(ctx) {
  const { abc, strs } = ctx;
  const patterns = new Set(['sleeves', 'halves', 'plain', 'stripe', 'hoops']);
  const teams = [];
  let q = 226000;
  while (q < 228500 && teams.length < 20) {
    if (abc[q] === 0x24 && abc[q + 2] === 0x2c) {
      const skillOff = q + 1;
      const skill = abc[skillOff];
      let k = q + 2;
      const strIdxOffs = [];
      const vals = [];
      let ok = true;
      for (let i = 0; i < 10; i++) {
        if (abc[k] !== 0x2c) { ok = false; break; }
        k++;
        const idxOff = k;
        let r = 0, s = 0, b, len = 0;
        do { b = abc[k++]; len++; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80);
        const idx = r >>> 0;
        if (i === 0 && !patterns.has(strs[idx])) { ok = false; break; }
        strIdxOffs.push({ off: idxOff, len, idx });
        vals.push(strs[idx]);
      }
      if (ok) {
        teams.push({
          index: teams.length,
          skillOff,
          skill,
          strIdxOffs,
          pattern: vals[0],
          name: vals[1],
          c1: vals[2],
          c2: vals[3],
          c3: vals[4],
          c4: vals[5],
          c5: vals[6],
          c6: vals[7],
          c7: vals[8],
          chant: vals[9]
        });
        q = k;
        continue;
      }
    }
    q++;
  }
  return teams;
}

function saveTeamEdit(body) {
  const ctx = readAbcContext(CHEAT_SWF);
  const teams = parseTeams(ctx);
  const t = teams[body.index];
  if (!t) throw new Error('Invalid team index');

  const abc = Buffer.from(ctx.abc);
  if (typeof body.skill === 'number') {
    abc[t.skillOff] = Math.max(1, Math.min(10, body.skill | 0));
  }

  const setExistingStr = (slotIdx, strVal) => {
    const info = t.strIdxOffs[slotIdx];
    const found = ctx.strs.indexOf(strVal);
    if (found >= 128 && found < 16384 && info.len === 2) {
      const enc = encodeU30(found);
      abc[info.off] = enc[0];
      abc[info.off + 1] = enc[1];
    }
  };

  if (body.pattern) setExistingStr(0, body.pattern);
  if (body.c1) {
    setExistingStr(2, body.c1);
    setExistingStr(5, body.c1);
    setExistingStr(6, body.c1);
  }
  if (body.c2) {
    setExistingStr(3, body.c2);
    setExistingStr(4, body.c2);
    setExistingStr(7, body.c2);
    setExistingStr(8, body.c2);
  }

  const nameIdx = t.strIdxOffs[1].idx;
  const chantIdx = t.strIdxOffs[9].idx;
  const newStrs = ctx.strs.slice();
  if (body.name && body.name.trim()) newStrs[nameIdx] = body.name.trim();
  if (body.chant && body.chant.trim()) newStrs[chantIdx] = body.chant.trim();

  const poolChunks = [encodeU30(newStrs.length)];
  for (let i = 1; i < newStrs.length; i++) {
    const b = Buffer.from(newStrs[i], 'utf8');
    poolChunks.push(encodeU30(b.length), b);
  }
  const newPool = Buffer.concat(poolChunks);
  const newAbc = Buffer.concat([
    abc.subarray(0, ctx.strPoolStart),
    newPool,
    abc.subarray(ctx.strPoolEnd)
  ]);

  writeSwfWithAbc(ctx, newAbc, CHEAT_SWF);
}

function getModsState(ctx) {
  const { abc } = ctx;
  const timerPrefix = Buffer.from('5ef60924', 'hex');
  const tOff = abc.indexOf(timerPrefix);
  const matchTime = tOff !== -1 ? abc[tOff + 4] : 60;

  const aiPrefix = Buffer.from('60b20924', 'hex');
  const aOff = abc.indexOf(aiPrefix);
  const botFrozen = aOff !== -1 ? abc[aOff + 4] === 0 : false;

  return { matchTime, botFrozen };
}

function saveModsState(body) {
  const ctx = readAbcContext(CHEAT_SWF);
  const abc = Buffer.from(ctx.abc);

  if (typeof body.matchTime === 'number') {
    const tOff = abc.indexOf(Buffer.from('5ef60924', 'hex'));
    if (tOff !== -1 && abc[tOff + 5] === 0x68 && abc[tOff + 6] === 0xf6 && abc[tOff + 7] === 0x09) {
      abc[tOff + 4] = Math.max(1, Math.min(255, body.matchTime | 0));
    }
  }

  if (typeof body.botFrozen === 'boolean') {
    const aOff = abc.indexOf(Buffer.from('60b20924', 'hex'));
    if (aOff !== -1) {
      abc[aOff + 4] = body.botFrozen ? 0x00 : 0x0a;
      // Also patch the second pushbyte in `if (aiLevel < 10)` -> 0 or 10
      const aOff2 = abc.indexOf(Buffer.from('60b20924', 'hex'), aOff + 5);
      if (aOff2 !== -1) abc[aOff2 + 4] = body.botFrozen ? 0x00 : 0x0a;
    }
  }

  writeSwfWithAbc(ctx, abc, CHEAT_SWF);
}

const LANG_PACKS = {
  en: [
    'Choose Team', 'You are playing as..', 'Goal to ', ' win !', 'Its a DRAW !',
    'Not enough cash !', '** Limit Reached **', 'Small Goal', 'Big Goal',
    'Super Speed', 'Slow Speed', 'Super Jump', 'Low Jump', 'Freeze', 'Bombs',
    'Big Ball', 'Bouncy Ball', 'Small Ball', 'Dead Ball',
    'First to score wins!', 'First to score SEVEN wins !', 'Enter Name',
    '** CLASSIC PLAYERS UNLOCKED **', 'World Cup Stars Unlocked in 2 Player !'
  ],
  'vi-ascii': [
    'Chon Doi', 'Ban dang choi doi..', 'Vaooo! ', ' thang !', 'Hoa roi !',
    'Khong du tien !', '** Dat Gioi Han **', 'Khung Thanh Nho', 'Khung Thanh To',
    'Sieu Toc Do', 'Cham Lai', 'Sieu Nhay', 'Nhay Thap', 'Dong Bang', 'Bom No',
    'Bong To', 'Bong Nay', 'Bong Nho', 'Bong Xit',
    'Ai ghi ban truoc thang!', 'Ai ghi 7 ban truoc thang!', 'Nhap Ten',
    '** DA MO KHOA HUYEN THOAI **', 'Da mo khoa World Cup Stars o che do 2 Nguoi!'
  ],
  vi: [
    'Chọn Đội', 'Bạn đang chơi đội..', 'Vàooo! ', ' thắng !', 'Hòa rồi !',
    'Không đủ tiền !', '** Đạt Giới Hạn **', 'Khung Thành Nhỏ', 'Khung Thành To',
    'Siêu Tốc Độ', 'Chậm Lại', 'Siêu Nhảy', 'Nhảy Thấp', 'Đóng Băng', 'Bom Nổ',
    'Bóng To', 'Bóng Nảy', 'Bóng Nhỏ', 'Bóng Xịt',
    'Ai ghi bàn trước thắng!', 'Ai ghi 7 bàn trước thắng!', 'Nhập Tên',
    '** ĐÃ MỞ KHÓA HUYỀN THOẠI **', 'Đã mở khóa World Cup Stars ở chế độ 2 Người!'
  ]
};

const EDITTEXT_PACKS = {
  en: [
    '<b>POINTS</b>', '<b>timed game</b>', '<b>Choose Players &amp; Ground</b>',
    '<b>Choose Player</b>', '<b>SELECT TEAM</b>', '<b>GOAL!</b>',
    '<b>1 minute timed game</b>', 'WARNING: Quitting out will lose you this match 3-0 !',
    '<b>Season&apos;s OVER!</b>', '<b>Finish first to unlock WORLD CUP STARS</b>'
  ],
  'vi-ascii': [
    '<b>DIEM</b>', '<b>tinh gio</b>', '<b>Chon Doi &amp; San Dau</b>',
    '<b>Chon Doi</b>', '<b>CHON DOI</b>', '<b>VAOOO!</b>',
    '<b>Tran dau tinh gio</b>', 'CANH BAO: Thoat giua tran se bi xu thua 0-3 !',
    '<b>HET MUA GIAI!</b>', '<b>Vo dich de mo khoa WORLD CUP STARS</b>'
  ],
  vi: [
    '<b>ĐIỂM</b>', '<b>tính giờ</b>', '<b>Chọn Đội &amp; Sân Đấu</b>',
    '<b>Chọn Đội</b>', '<b>CHỌN ĐỘI</b>', '<b>VÀOOO!</b>',
    '<b>Trận đấu tính giờ</b>', 'CẢNH BÁO: Thoát giữa trận sẽ bị xử thua 0-3 !',
    '<b>HẾT MÙA GIẢI!</b>', '<b>Vô địch để mở khóa WORLD CUP STARS</b>'
  ]
};

function rebuildSwfWithTagEdits(ctx, newAbc, editTextTarget, editTextAll, useSystemFont) {
  const nbits = ctx.data[0] >> 3;
  const hdrEnd = Math.ceil((5 + nbits * 4) / 8) + 4;
  const chunks = [ctx.data.subarray(0, hdrEnd)];
  let pos = hdrEnd;

  while (pos < ctx.data.length) {
    const th = ctx.data.readUInt16LE(pos);
    const code = th >> 6;
    let tlen = th & 0x3F;
    let hdrSize = 2;
    if (tlen === 0x3F) { tlen = ctx.data.readUInt32LE(pos + 2); hdrSize = 6; }
    let body = Buffer.from(ctx.data.subarray(pos + hdrSize, pos + hdrSize + tlen));

    if (code === 82) {
      body = newAbc;
    } else if (code === 37 && editTextTarget) {
      const textStart = Math.max(0, body.indexOf(0x3c) !== -1 ? body.indexOf(0x3c) : body.indexOf(Buffer.from('WARNING')));
      const binPrefix = body.subarray(0, textStart);
      let str = body.subarray(textStart).toString('utf8');
      let changed = false;
      for (const pack of editTextAll) {
        for (let i = 0; i < pack.length; i++) {
          if (str.includes(pack[i])) {
            str = str.split(pack[i]).join(editTextTarget[i]);
            changed = true;
          }
        }
      }
      if (changed) body = Buffer.concat([binPrefix, Buffer.from(str, 'utf8')]);
    }

    if (body.length >= 0x3F || hdrSize === 6) {
      const h = Buffer.alloc(6);
      h.writeUInt16LE((code << 6) | 0x3F, 0);
      h.writeUInt32LE(body.length, 2);
      chunks.push(h, body);
    } else {
      const h = Buffer.alloc(2);
      h.writeUInt16LE((code << 6) | body.length, 0);
      chunks.push(h, body);
    }
    pos += hdrSize + tlen;
    if (code === 0) break;
  }

  const newData = Buffer.concat(chunks);
  const compressed = zlib.deflateSync(newData, { level: 9 });
  const swfHdr = Buffer.alloc(8);
  swfHdr.write('CWS', 0, 3, 'ascii');
  swfHdr[3] = ctx.ver;
  swfHdr.writeUInt32LE(newData.length + 8, 4);
  fs.writeFileSync(CHEAT_SWF, Buffer.concat([swfHdr, compressed]));
}

function applyLanguage(lang) {
  // Use ASCII-safe Vietnamese inside SWF so embedded Flash fonts never drop glyphs;
  // HTML5 overlays in index.html render full accented Vietnamese.
  const swfLang = lang === 'vi' ? 'vi-ascii' : lang;
  const target = LANG_PACKS[swfLang];
  const etTarget = EDITTEXT_PACKS[swfLang];
  if (!target) throw new Error('Unsupported language: ' + lang);
  const ctx = readAbcContext(CHEAT_SWF);
  const newStrs = ctx.strs.slice();
  const allPacks = Object.values(LANG_PACKS);

  for (let i = 0; i < newStrs.length; i++) {
    for (const pack of allPacks) {
      const idx = pack.indexOf(newStrs[i]);
      if (idx !== -1) {
        newStrs[i] = target[idx];
        break;
      }
    }
  }

  const poolChunks = [encodeU30(newStrs.length)];
  for (let i = 1; i < newStrs.length; i++) {
    const b = Buffer.from(newStrs[i], 'utf8');
    poolChunks.push(encodeU30(b.length), b);
  }
  const newPool = Buffer.concat(poolChunks);
  const newAbc = Buffer.concat([
    ctx.abc.subarray(0, ctx.strPoolStart),
    newPool,
    ctx.abc.subarray(ctx.strPoolEnd)
  ]);
  writeSwfWithAbc(ctx, newAbc, CHEAT_SWF);
}

function createBitWriter() {
  const bytes = [];
  let cur = 0, bits = 0;
  return {
    writeBits(val, count) {
      for (let i = count - 1; i >= 0; i--) {
        cur = (cur << 1) | ((val >>> i) & 1);
        bits++;
        if (bits === 8) { bytes.push(cur); cur = 0; bits = 0; }
      }
    },
    writeSBits(val, count) {
      this.writeBits(val < 0 ? (1 << count) + val : val, count);
    },
    align() {
      if (bits > 0) { bytes.push(cur << (8 - bits)); cur = 0; bits = 0; }
    },
    toBuffer() { this.align(); return Buffer.from(bytes); }
  };
}

function buildRectBuf(xmin, xmax, ymin, ymax) {
  const maxAbs = Math.max(Math.abs(xmin), Math.abs(xmax), Math.abs(ymin), Math.abs(ymax));
  const nbits = Math.max(1, maxAbs === 0 ? 1 : Math.floor(Math.log2(maxAbs)) + 2);
  const bw = createBitWriter();
  bw.writeBits(nbits, 5);
  bw.writeSBits(xmin, nbits);
  bw.writeSBits(xmax, nbits);
  bw.writeSBits(ymin, nbits);
  bw.writeSBits(ymax, nbits);
  return bw.toBuffer();
}

function buildBitmapShapeTag(shapeId, bmpId) {
  // 64x64 JPEG -> 50x50 px (-500..500 twips) centered at (0, 0)
  const scale = Math.round((1000 / 64) * 65536); // 16.16 fixed point
  const matBw = createBitWriter();
  matBw.writeBits(1, 1); // HasScale
  matBw.writeBits(22, 5); // NScaleBits
  matBw.writeSBits(scale, 22);
  matBw.writeSBits(scale, 22);
  matBw.writeBits(0, 1); // HasRotate = 0
  matBw.writeBits(11, 5); // NTranslateBits
  matBw.writeSBits(-500, 11);
  matBw.writeSBits(-500, 11);
  const matBuf = matBw.toBuffer();

  const shapeBw = createBitWriter();
  // NumFillBits=1, NumLineBits=0
  shapeBw.writeBits(1, 4);
  shapeBw.writeBits(0, 4);
  // StyleChangeRecord: MoveTo(-500,-500) + FillStyle1=1
  shapeBw.writeBits(0, 1); // TypeFlag = 0 (non-edge)
  shapeBw.writeBits(0, 1); // StateNewStyles
  shapeBw.writeBits(0, 1); // StateLineStyle
  shapeBw.writeBits(1, 1); // StateFillStyle1
  shapeBw.writeBits(0, 1); // StateFillStyle0
  shapeBw.writeBits(1, 1); // StateMoveTo
  shapeBw.writeBits(11, 5); // MoveBits
  shapeBw.writeSBits(-500, 11);
  shapeBw.writeSBits(-500, 11);
  shapeBw.writeBits(1, 1); // FillStyle1 = 1
  // 4 StraightEdgeRecords: (+1000,0), (0,+1000), (-1000,0), (0,-1000)
  const edges = [[0, 1000], [1, 1000], [0, -1000], [1, -1000]];
  for (const [vert, delta] of edges) {
    shapeBw.writeBits(1, 1); // TypeFlag = 1 (edge)
    shapeBw.writeBits(1, 1); // StraightFlag = 1
    shapeBw.writeBits(10, 4); // NumBits - 2 = 10 -> 12 bits signed
    shapeBw.writeBits(0, 1); // GeneralLineFlag = 0
    shapeBw.writeBits(vert, 1); // VertLineFlag
    shapeBw.writeSBits(delta, 12);
  }
  shapeBw.writeBits(0, 6); // EndShapeRecord
  const shapeRecs = shapeBw.toBuffer();

  const idBuf = Buffer.alloc(2);
  idBuf.writeUInt16LE(shapeId, 0);
  const boundsBuf = buildRectBuf(-500, 500, -500, 500);
  const fillHdr = Buffer.alloc(4);
  fillHdr[0] = 1; // FillStyleCount = 1
  fillHdr[1] = 0x41; // Clipped bitmap fill
  fillHdr.writeUInt16LE(bmpId, 2);
  const lineHdr = Buffer.from([0]); // LineStyleCount = 0

  return Buffer.concat([idBuf, boundsBuf, fillHdr, matBuf, lineHdr, shapeRecs]);
}

function makeSwfTag(code, body) {
  if (body.length >= 0x3F) {
    const h = Buffer.alloc(6);
    h.writeUInt16LE((code << 6) | 0x3F, 0);
    h.writeUInt32LE(body.length, 2);
    return Buffer.concat([h, body]);
  }
  const h = Buffer.alloc(2);
  h.writeUInt16LE((code << 6) | body.length, 0);
  return Buffer.concat([h, body]);
}

function replaceTeamHead(teamIndex, jpegBase64) {
  const jpegBuf = Buffer.from(jpegBase64.replace(/^data:image\/\w+;base64,/, ''), 'base64');
  const ctx = readAbcContext(CHEAT_SWF);
  const nbits = ctx.data[0] >> 3;
  const hdrEnd = Math.ceil((5 + nbits * 4) / 8) + 4;

  // Find max CharacterID across SWF
  let maxId = 604;
  let pos = hdrEnd;
  while (pos < ctx.data.length) {
    const th = ctx.data.readUInt16LE(pos);
    const code = th >> 6;
    let tlen = th & 0x3F;
    let hdrSize = 2;
    if (tlen === 0x3F) { tlen = ctx.data.readUInt32LE(pos + 2); hdrSize = 6; }
    if ([2, 6, 11, 20, 21, 22, 32, 33, 35, 36, 37, 39, 46, 83].includes(code) && tlen >= 2) {
      const id = ctx.data.readUInt16LE(pos + hdrSize);
      if (id > maxId && id < 65535) maxId = id;
    }
    pos += hdrSize + tlen;
    if (code === 0) break;
  }

  const bmpId = maxId + 1;
  const shapeId = maxId + 2;
  const bmpBody = Buffer.concat([Buffer.alloc(2), jpegBuf]);
  bmpBody.writeUInt16LE(bmpId, 0);
  const shapeBody = buildBitmapShapeTag(shapeId, bmpId);

  const chunks = [ctx.data.subarray(0, hdrEnd)];
  pos = hdrEnd;
  const targetFrame = teamIndex + 1;

  while (pos < ctx.data.length) {
    const th = ctx.data.readUInt16LE(pos);
    const code = th >> 6;
    let tlen = th & 0x3F;
    let hdrSize = 2;
    if (tlen === 0x3F) { tlen = ctx.data.readUInt32LE(pos + 2); hdrSize = 6; }
    let body = Buffer.from(ctx.data.subarray(pos + hdrSize, pos + hdrSize + tlen));

    if (code === 39 && body.readUInt16LE(0) === 316) {
      // Insert DefineBitsJPEG2 + DefineShape right before Heads_46 (316)
      chunks.push(makeSwfTag(21, bmpBody), makeSwfTag(2, shapeBody));
      // Update PlaceObject2 on targetFrame inside Heads_46
      let p = 4, f = 1;
      while (p < body.length) {
        const ith = body.readUInt16LE(p);
        const ic = ith >> 6;
        let il = ith & 0x3F;
        let ihs = 2;
        if (il === 0x3F) { il = body.readUInt32LE(p + 2); ihs = 6; }
        if (ic === 1) f++;
        else if (ic === 26 && f === targetFrame) {
          const flags = body[p + ihs];
          if (flags & 0x02) {
            body.writeUInt16LE(shapeId, p + ihs + 3);
          }
        }
        p += ihs + il;
        if (ic === 0) break;
      }
    }

    chunks.push(makeSwfTag(code, body));
    pos += hdrSize + tlen;
    if (code === 0) break;
  }

  const newData = Buffer.concat(chunks);
  const compressed = zlib.deflateSync(newData, { level: 9 });
  const swfHdr = Buffer.alloc(8);
  swfHdr.write('CWS', 0, 3, 'ascii');
  swfHdr[3] = ctx.ver;
  swfHdr.writeUInt32LE(newData.length + 8, 4);
  fs.writeFileSync(CHEAT_SWF, Buffer.concat([swfHdr, compressed]));
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }

  if (urlPath === '/api/teams' && req.method === 'GET') {
    try {
      const ctx = readAbcContext(CHEAT_SWF);
      const teams = parseTeams(ctx).map(({ index, name, skill, pattern, c1, c2, chant }) => ({
        index, name, skill, pattern, c1, c2, chant
      }));
      res.writeHead(200, { 'Content-Type': MIME['.json'] });
      return res.end(JSON.stringify({ teams }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': MIME['.json'] });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  if (urlPath === '/api/teams' && req.method === 'POST') {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      try {
        saveTeamEdit(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (urlPath === '/api/mods' && req.method === 'GET') {
    try {
      const ctx = readAbcContext(CHEAT_SWF);
      res.writeHead(200, { 'Content-Type': MIME['.json'] });
      return res.end(JSON.stringify(getModsState(ctx)));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': MIME['.json'] });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  if (urlPath === '/api/mods' && req.method === 'POST') {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      try {
        saveModsState(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (urlPath === '/api/head' && req.method === 'POST') {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      try {
        const { index, jpeg } = JSON.parse(raw);
        replaceTeamHead(Number(index), jpeg);
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (urlPath === '/api/lang' && req.method === 'POST') {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      try {
        const { lang } = JSON.parse(raw);
        applyLanguage(lang);
        res.writeHead(200, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': MIME['.json'] });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  let filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (urlPath.startsWith('/node_modules/')) headers['Cache-Control'] = 'public, max-age=86400';
    res.writeHead(200, headers);
    res.end(data);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    PORT++;
    server.listen(PORT, '0.0.0.0');
  } else {
    throw err;
  }
});

server.on('listening', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`PC: ${url}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`Dien thoai (cung Wi-Fi): http://${net.address}:${PORT}`);
      }
    }
  }
  exec(`start "" "${url}"`);
});

server.listen(PORT, '0.0.0.0');
