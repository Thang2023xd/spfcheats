/**
 * Client-side SWF Binary Modder (no backend required).
 * Uses native browser DecompressionStream / CompressionStream ('deflate' = zlib).
 */
window.SwfModder = (() => {
  const te = new TextEncoder();
  const td = new TextDecoder('utf-8');

  async function streamTransform(bytes, stream) {
    const writer = stream.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  async function inflateSwf(swfBytes) {
    const sig = String.fromCharCode(swfBytes[0], swfBytes[1], swfBytes[2]);
    const ver = swfBytes[3];
    const body = swfBytes.slice(8);
    const data = sig === 'CWS' ? await streamTransform(body, new DecompressionStream('deflate')) : body;
    return { ver, data };
  }

  async function deflateSwf(ver, data) {
    const compressed = await streamTransform(data, new CompressionStream('deflate'));
    const out = new Uint8Array(8 + compressed.length);
    out[0] = 67; out[1] = 87; out[2] = 83; // 'CWS'
    out[3] = ver;
    const dv = new DataView(out.buffer);
    dv.setUint32(4, data.length + 8, true);
    out.set(compressed, 8);
    return out;
  }

  function concatU8(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) { out.set(a, off); off += a.length; }
    return out;
  }

  function encodeU30(n) {
    const out = [];
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n) b |= 0x80;
      out.push(b);
    } while (n);
    return new Uint8Array(out);
  }

  function indexOfBytes(hay, needle, from = 0) {
    outer: for (let i = from; i <= hay.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (hay[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  async function readAbcContext(swfBytes) {
    const { ver, data } = await inflateSwf(swfBytes);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const nbits = data[0] >> 3;
    let pos = Math.ceil((5 + nbits * 4) / 8) + 4;
    let tagStart = -1, hdrSize = 2, abcStart = -1, abcLen = -1;
    while (pos < data.length) {
      tagStart = pos;
      const th = dv.getUint16(pos, true);
      const code = th >> 6;
      let tlen = th & 0x3F;
      hdrSize = 2;
      if (tlen === 0x3F) { tlen = dv.getUint32(pos + 2, true); hdrSize = 6; }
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
      strs.push(td.decode(abc.subarray(p, p + l)));
      p += l;
    }
    const strPoolEnd = p;
    return { ver, data, tagStart, abcStart, abcLen, abc, strPoolStart, strPoolEnd, strs };
  }

  async function writeSwfWithAbc(ctx, newAbc) {
    const newTagHdr = new Uint8Array(6);
    const dv = new DataView(newTagHdr.buffer);
    dv.setUint16(0, (82 << 6) | 0x3F, true);
    dv.setUint32(2, newAbc.length, true);
    const newData = concatU8([
      ctx.data.subarray(0, ctx.tagStart),
      newTagHdr,
      newAbc,
      ctx.data.subarray(ctx.abcStart + ctx.abcLen)
    ]);
    return deflateSwf(ctx.ver, newData);
  }

  function parseTeamsFromCtx(ctx) {
    const { abc, strs, strPoolEnd } = ctx;
    const patterns = new Set(['sleeves', 'halves', 'plain', 'stripe', 'hoops']);
    const teams = [];
    // Scan dynamically from after the string pool so string-pool resizing never shifts/cuts off teams
    let q = strPoolEnd;
    while (q < abc.length - 30 && teams.length < 20) {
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
            index: teams.length, skillOff, skill, strIdxOffs,
            pattern: vals[0], name: vals[1],
            c1: vals[2], c2: vals[3], c3: vals[4], c4: vals[5], c5: vals[6], c6: vals[7], c7: vals[8],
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

  async function getTeams(swfBytes) {
    const ctx = await readAbcContext(swfBytes);
    return parseTeamsFromCtx(ctx).map(({ index, name, skill, pattern, c1, c2, chant }) => ({
      index, name, skill, pattern, c1, c2, chant
    }));
  }

  async function saveTeamEdit(swfBytes, body) {
    const ctx = await readAbcContext(swfBytes);
    const teams = parseTeamsFromCtx(ctx);
    const t = teams[body.index];
    if (!t) throw new Error('Invalid team index');

    const abc = new Uint8Array(ctx.abc);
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
    if (body.c1) { setExistingStr(2, body.c1); setExistingStr(5, body.c1); setExistingStr(6, body.c1); }
    if (body.c2) { setExistingStr(3, body.c2); setExistingStr(4, body.c2); setExistingStr(7, body.c2); setExistingStr(8, body.c2); }

    const newStrs = ctx.strs.slice();
    if (body.name && body.name.trim()) newStrs[t.strIdxOffs[1].idx] = body.name.trim();
    if (body.chant && body.chant.trim()) newStrs[t.strIdxOffs[9].idx] = body.chant.trim();

    const poolChunks = [encodeU30(newStrs.length)];
    for (let i = 1; i < newStrs.length; i++) {
      const b = te.encode(newStrs[i]);
      poolChunks.push(encodeU30(b.length), b);
    }
    const newPool = concatU8(poolChunks);
    const newAbc = concatU8([abc.subarray(0, ctx.strPoolStart), newPool, abc.subarray(ctx.strPoolEnd)]);
    return writeSwfWithAbc(ctx, newAbc);
  }

  async function getMods(swfBytes) {
    const ctx = await readAbcContext(swfBytes);
    const tOff = indexOfBytes(ctx.abc, new Uint8Array([0x5e, 0xf6, 0x09, 0x24]));
    const matchTime = tOff !== -1 ? ctx.abc[tOff + 4] : 60;
    const aOff = indexOfBytes(ctx.abc, new Uint8Array([0x60, 0xb2, 0x09, 0x24]));
    const botFrozen = aOff !== -1 ? ctx.abc[aOff + 4] === 0 : false;
    return { matchTime, botFrozen };
  }

  async function saveMods(swfBytes, body) {
    const ctx = await readAbcContext(swfBytes);
    const abc = new Uint8Array(ctx.abc);
    if (typeof body.matchTime === 'number') {
      const tOff = indexOfBytes(abc, new Uint8Array([0x5e, 0xf6, 0x09, 0x24]));
      if (tOff !== -1 && abc[tOff + 5] === 0x68 && abc[tOff + 6] === 0xf6 && abc[tOff + 7] === 0x09) {
        abc[tOff + 4] = Math.max(1, Math.min(255, body.matchTime | 0));
      }
    }
    if (typeof body.botFrozen === 'boolean') {
      const aOff = indexOfBytes(abc, new Uint8Array([0x60, 0xb2, 0x09, 0x24]));
      if (aOff !== -1) {
        abc[aOff + 4] = body.botFrozen ? 0x00 : 0x0a;
        const aOff2 = indexOfBytes(abc, new Uint8Array([0x60, 0xb2, 0x09, 0x24]), aOff + 5);
        if (aOff2 !== -1) abc[aOff2 + 4] = body.botFrozen ? 0x00 : 0x0a;
      }
    }
    return writeSwfWithAbc(ctx, abc);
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
    ]
  };

  async function applyLanguage(swfBytes, lang) {
    const swfLang = lang === 'vi' ? 'vi-ascii' : lang;
    const target = LANG_PACKS[swfLang];
    if (!target) throw new Error('Unsupported language: ' + lang);
    const ctx = await readAbcContext(swfBytes);
    const newStrs = ctx.strs.slice();
    const allPacks = Object.values(LANG_PACKS);
    for (let i = 0; i < newStrs.length; i++) {
      for (const pack of allPacks) {
        const idx = pack.indexOf(newStrs[i]);
        if (idx !== -1) { newStrs[i] = target[idx]; break; }
      }
    }
    const poolChunks = [encodeU30(newStrs.length)];
    for (let i = 1; i < newStrs.length; i++) {
      const b = te.encode(newStrs[i]);
      poolChunks.push(encodeU30(b.length), b);
    }
    const newPool = concatU8(poolChunks);
    const newAbc = concatU8([ctx.abc.subarray(0, ctx.strPoolStart), newPool, ctx.abc.subarray(ctx.strPoolEnd)]);
    return writeSwfWithAbc(ctx, newAbc);
  }

  function createBitWriter() {
    const bytes = []; let cur = 0, bits = 0;
    return {
      writeBits(val, count) {
        for (let i = count - 1; i >= 0; i--) {
          cur = (cur << 1) | ((val >>> i) & 1);
          bits++;
          if (bits === 8) { bytes.push(cur); cur = 0; bits = 0; }
        }
      },
      writeSBits(val, count) { this.writeBits(val < 0 ? (1 << count) + val : val, count); },
      toBuffer() { if (bits > 0) bytes.push(cur << (8 - bits)); return new Uint8Array(bytes); }
    };
  }

  function buildRectBuf(xmin, xmax, ymin, ymax) {
    const maxAbs = Math.max(Math.abs(xmin), Math.abs(xmax), Math.abs(ymin), Math.abs(ymax));
    const nbits = Math.max(1, maxAbs === 0 ? 1 : Math.floor(Math.log2(maxAbs)) + 2);
    const bw = createBitWriter();
    bw.writeBits(nbits, 5); bw.writeSBits(xmin, nbits); bw.writeSBits(xmax, nbits);
    bw.writeSBits(ymin, nbits); bw.writeSBits(ymax, nbits);
    return bw.toBuffer();
  }

  function buildBitmapShapeTag(shapeId, bmpId) {
    // 64x64 image -> 68x68 px (-680..680 twips) centered at (0, 0) for clear visibility
    const scale = Math.round((1360 / 64) * 65536);
    const matBw = createBitWriter();
    matBw.writeBits(1, 1); matBw.writeBits(22, 5); matBw.writeSBits(scale, 22); matBw.writeSBits(scale, 22);
    matBw.writeBits(0, 1); matBw.writeBits(11, 5); matBw.writeSBits(-680, 11); matBw.writeSBits(-680, 11);
    const matBuf = matBw.toBuffer();

    const shapeBw = createBitWriter();
    shapeBw.writeBits(1, 4); shapeBw.writeBits(0, 4);
    shapeBw.writeBits(0, 1); shapeBw.writeBits(0, 1); shapeBw.writeBits(0, 1);
    shapeBw.writeBits(1, 1); shapeBw.writeBits(0, 1); shapeBw.writeBits(1, 1);
    shapeBw.writeBits(11, 5); shapeBw.writeSBits(-680, 11); shapeBw.writeSBits(-680, 11);
    shapeBw.writeBits(1, 1);
    for (const [vert, delta] of [[0, 1360], [1, 1360], [0, -1360], [1, -1360]]) {
      shapeBw.writeBits(1, 1); shapeBw.writeBits(1, 1); shapeBw.writeBits(10, 4);
      shapeBw.writeBits(0, 1); shapeBw.writeBits(vert, 1); shapeBw.writeSBits(delta, 12);
    }
    shapeBw.writeBits(0, 6);
    const shapeRecs = shapeBw.toBuffer();

    const idBuf = new Uint8Array(2);
    new DataView(idBuf.buffer).setUint16(0, shapeId, true);
    const fillHdr = new Uint8Array(4);
    fillHdr[0] = 1; fillHdr[1] = 0x41;
    new DataView(fillHdr.buffer).setUint16(2, bmpId, true);
    return concatU8([idBuf, buildRectBuf(-680, 680, -680, 680), fillHdr, matBuf, new Uint8Array([0]), shapeRecs]);
  }

  function makeSwfTag(code, body) {
    if (body.length >= 0x3F) {
      const h = new Uint8Array(6);
      const dv = new DataView(h.buffer);
      dv.setUint16(0, (code << 6) | 0x3F, true);
      dv.setUint32(2, body.length, true);
      return concatU8([h, body]);
    }
    const h = new Uint8Array(2);
    new DataView(h.buffer).setUint16(0, (code << 6) | body.length, true);
    return concatU8([h, body]);
  }

  async function buildLossless2Body(bmpId, rgbaBytes, w = 64, h = 64) {
    const raw = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const r = rgbaBytes[i * 4], g = rgbaBytes[i * 4 + 1], b = rgbaBytes[i * 4 + 2], a = rgbaBytes[i * 4 + 3];
      const k = a / 255;
      raw[i * 4] = a;
      raw[i * 4 + 1] = Math.round(r * k);
      raw[i * 4 + 2] = Math.round(g * k);
      raw[i * 4 + 3] = Math.round(b * k);
    }
    const zdata = await streamTransform(raw, new CompressionStream('deflate'));
    const body = new Uint8Array(7 + zdata.length);
    const dv = new DataView(body.buffer);
    dv.setUint16(0, bmpId, true);
    body[2] = 5;
    dv.setUint16(3, w, true);
    dv.setUint16(5, h, true);
    body.set(zdata, 7);
    return body;
  }

  async function replaceTeamHead(swfBytes, teamIndex, headInput) {
    const isRgba = headInput && headInput.rgba;
    let jpegBuf = null;
    if (!isRgba) {
      const b64 = String(headInput).replace(/^data:image\/\w+;base64,/, '');
      const bin = atob(b64);
      jpegBuf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) jpegBuf[i] = bin.charCodeAt(i);
    }

    const { ver, data } = await inflateSwf(swfBytes);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const nbits = data[0] >> 3;
    const hdrEnd = Math.ceil((5 + nbits * 4) / 8) + 4;

    let maxId = 604;
    let pos = hdrEnd;
    while (pos < data.length) {
      const th = dv.getUint16(pos, true);
      const code = th >> 6;
      let tlen = th & 0x3F, hdrSize = 2;
      if (tlen === 0x3F) { tlen = dv.getUint32(pos + 2, true); hdrSize = 6; }
      if ([2, 6, 11, 20, 21, 22, 32, 33, 35, 36, 37, 39, 46, 83].includes(code) && tlen >= 2) {
        const id = dv.getUint16(pos + hdrSize, true);
        if (id > maxId && id < 65535) maxId = id;
      }
      pos += hdrSize + tlen;
      if (code === 0) break;
    }

    const bmpId = maxId + 1;
    const shapeId = maxId + 2;
    let tagCode = 21, bmpBody;
    if (isRgba) {
      tagCode = 36;
      bmpBody = await buildLossless2Body(bmpId, headInput.rgba, 64, 64);
    } else {
      bmpBody = new Uint8Array(2 + jpegBuf.length);
      new DataView(bmpBody.buffer).setUint16(0, bmpId, true);
      bmpBody.set(jpegBuf, 2);
    }
    const shapeBody = buildBitmapShapeTag(shapeId, bmpId);

    const chunks = [data.subarray(0, hdrEnd)];
    pos = hdrEnd;
    const targetFrame = teamIndex + 1;

    while (pos < data.length) {
      const th = dv.getUint16(pos, true);
      const code = th >> 6;
      let tlen = th & 0x3F, hdrSize = 2;
      if (tlen === 0x3F) { tlen = dv.getUint32(pos + 2, true); hdrSize = 6; }
      const body = new Uint8Array(data.subarray(pos + hdrSize, pos + hdrSize + tlen));
      const bdv = new DataView(body.buffer);

      if (code === 39 && bdv.getUint16(0, true) === 316) {
        chunks.push(makeSwfTag(tagCode, bmpBody), makeSwfTag(2, shapeBody));
        let p = 4, f = 1;
        while (p < body.length) {
          const ith = bdv.getUint16(p, true);
          const ic = ith >> 6;
          let il = ith & 0x3F, ihs = 2;
          if (il === 0x3F) { il = bdv.getUint32(p + 2, true); ihs = 6; }
          if (ic === 1) f++;
          else if (ic === 26 && f === targetFrame && (body[p + ihs] & 0x02)) {
            bdv.setUint16(p + ihs + 3, shapeId, true);
          }
          p += ihs + il;
          if (ic === 0) break;
        }
      }

      chunks.push(makeSwfTag(code, body));
      pos += hdrSize + tlen;
      if (code === 0) break;
    }

    return deflateSwf(ver, concatU8(chunks));
  }

  const FIXTURE_RE = /^(\d{2} [A-Z][a-z]{2} \d{4}) ((?:\d{2}v\d{2})+)$/;

  async function getSchedule(swfBytes) {
    const ctx = await readAbcContext(swfBytes);
    const days = [];
    ctx.strs.forEach((s, strIdx) => {
      const m = s.match(FIXTURE_RE);
      if (m) {
        const matches = [];
        for (let i = 0; i < m[2].length; i += 5) {
          matches.push({ home: Number(m[2].slice(i, i + 2)), away: Number(m[2].slice(i + 3, i + 5)) });
        }
        days.push({ strIdx, date: m[1], matches });
      }
    });
    return days;
  }

  async function saveSchedule(swfBytes, edits) {
    const ctx = await readAbcContext(swfBytes);
    const newStrs = ctx.strs.slice();
    const pad2 = n => String(Math.max(1, Math.min(20, n | 0))).padStart(2, '0');
    for (const item of edits) {
      if (!newStrs[item.strIdx]) continue;
      const pairStr = item.matches.map(m => `${pad2(m.home)}v${pad2(m.away)}`).join('');
      newStrs[item.strIdx] = `${item.date.trim()} ${pairStr}`;
    }
    const poolChunks = [encodeU30(newStrs.length)];
    for (let i = 1; i < newStrs.length; i++) {
      const b = te.encode(newStrs[i]);
      poolChunks.push(encodeU30(b.length), b);
    }
    const newPool = concatU8(poolChunks);
    const newAbc = concatU8([ctx.abc.subarray(0, ctx.strPoolStart), newPool, ctx.abc.subarray(ctx.strPoolEnd)]);
    return writeSwfWithAbc(ctx, newAbc);
  }

  async function bulkRenameTeams(swfBytes, entries) {
    const ctx = await readAbcContext(swfBytes);
    const teams = parseTeamsFromCtx(ctx);
    const newStrs = ctx.strs.slice();
    for (const e of entries) {
      let t = null;
      if (typeof e.index === 'number') t = teams[e.index];
      else if (e.oldName) t = teams.find(x => x.name.toLowerCase() === e.oldName.toLowerCase());
      if (t && e.newName && e.newName.trim()) {
        newStrs[t.strIdxOffs[1].idx] = e.newName.trim();
      }
    }
    const poolChunks = [encodeU30(newStrs.length)];
    for (let i = 1; i < newStrs.length; i++) {
      const b = te.encode(newStrs[i]);
      poolChunks.push(encodeU30(b.length), b);
    }
    const newPool = concatU8(poolChunks);
    const newAbc = concatU8([ctx.abc.subarray(0, ctx.strPoolStart), newPool, ctx.abc.subarray(ctx.strPoolEnd)]);
    return writeSwfWithAbc(ctx, newAbc);
  }

  async function bulkShiftScheduleYear(swfBytes, startYear) {
    const ctx = await readAbcContext(swfBytes);
    const newStrs = ctx.strs.slice();
    let baseYear = null;
    for (let i = 1; i < newStrs.length; i++) {
      const m = newStrs[i].match(FIXTURE_RE);
      if (m) {
        const parts = m[1].split(' ');
        const y = Number(parts[2]);
        if (baseYear === null) baseYear = y;
        const shifted = startYear + (y - baseYear);
        newStrs[i] = `${parts[0]} ${parts[1]} ${shifted} ${m[2]}`;
      }
    }
    const poolChunks = [encodeU30(newStrs.length)];
    for (let i = 1; i < newStrs.length; i++) {
      const b = te.encode(newStrs[i]);
      poolChunks.push(encodeU30(b.length), b);
    }
    const newPool = concatU8(poolChunks);
    const newAbc = concatU8([ctx.abc.subarray(0, ctx.strPoolStart), newPool, ctx.abc.subarray(ctx.strPoolEnd)]);
    return writeSwfWithAbc(ctx, newAbc);
  }

  const VLEAGUE_TEAMS = [
    { name: 'CA Ha Noi', skill: 10, pattern: 'sleeves', c1: 'red', c2: 'yellow', chant: 'CAHN Vo Dich!' },
    { name: 'Nam Dinh', skill: 9, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Thep Xanh Nam Dinh!' },
    { name: 'Viettel', skill: 9, pattern: 'plain', c1: 'red', c2: 'white', chant: 'Con Loc Do!' },
    { name: 'Ha Noi FC', skill: 9, pattern: 'sleeves', c1: 'claret', c2: 'yellow', chant: 'Ha Noi Niem Tin!' },
    { name: 'Hai Phong', skill: 8, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Chao Lua Lach Tray!' },
    { name: 'HAGL', skill: 8, pattern: 'sleeves', c1: 'white', c2: 'blue', chant: 'HAGL Pho Nui!' },
    { name: 'Ha Tinh', skill: 7, pattern: 'plain', c1: 'red', c2: 'white', chant: 'Nui Hong Song La!' },
    { name: 'SLNA', skill: 7, pattern: 'plain', c1: 'yellow', c2: 'blue', chant: 'Xu Nghe Quyet Thang!' },
    { name: 'Thanh Hoa', skill: 8, pattern: 'sleeves', c1: 'yellow', c2: 'black', chant: 'Xu Thanh Chien Thang!' },
    { name: 'SHB Da Nang', skill: 7, pattern: 'plain', c1: 'orange', c2: 'black', chant: 'Song Han Ruc Lua!' },
    { name: 'Binh Duong', skill: 8, pattern: 'sleeves', c1: 'blue', c2: 'white', chant: 'Dat Thu Quyet Thang!' },
    { name: 'TP HCM', skill: 7, pattern: 'halves', c1: 'red', c2: 'blue', chant: 'Chien Ham Do!' },
    { name: 'Quang Nam', skill: 6, pattern: 'plain', c1: 'green', c2: 'yellow', chant: 'Quang Nam Tien Len!' },
    { name: 'Ninh Binh', skill: 7, pattern: 'sleeves', c1: 'green', c2: 'white', chant: 'Co Do Hoa Lu!' },
    { name: 'Binh Dinh', skill: 7, pattern: 'sleeves', c1: 'orange', c2: 'white', chant: 'Dat Vo Quyet Thang!' },
    { name: 'PVF-CAND', skill: 6, pattern: 'stripe', c1: 'red', c2: 'black', chant: 'Suc Tre PVF!' },
    { name: 'Khanh Hoa', skill: 5, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Pho Bien Khanh Hoa!' },
    { name: 'Long An', skill: 5, pattern: 'hoops', c1: 'red', c2: 'white', chant: 'Long An Co Len!' },
    { name: 'BR-VT', skill: 5, pattern: 'halves', c1: 'yellow', c2: 'blue', chant: 'Ospreys Vung Tau!' },
    { name: 'Dong Thap', skill: 5, pattern: 'sleeves', c1: 'yellow', c2: 'green', chant: 'Dat Sen Hong!' }
  ];

  const LEAGUE_PRESETS = {
    vleague: VLEAGUE_TEAMS,
    worldcup: [
      { name: 'Vietnam', skill: 9, pattern: 'plain', c1: 'red', c2: 'yellow', chant: 'Viet Nam Vo Dich!' },
      { name: 'Brazil', skill: 10, pattern: 'sleeves', c1: 'yellow', c2: 'green', chant: 'Samba Football!' },
      { name: 'Argentina', skill: 10, pattern: 'stripe', c1: 'skyblue', c2: 'white', chant: 'Vamos Argentina!' },
      { name: 'France', skill: 10, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Allez les Bleus!' },
      { name: 'England', skill: 9, pattern: 'plain', c1: 'white', c2: 'red', chant: 'Three Lions!' },
      { name: 'Spain', skill: 10, pattern: 'sleeves', c1: 'red', c2: 'yellow', chant: 'La Roja!' },
      { name: 'Germany', skill: 9, pattern: 'plain', c1: 'white', c2: 'black', chant: 'Die Mannschaft!' },
      { name: 'Portugal', skill: 9, pattern: 'halves', c1: 'red', c2: 'green', chant: 'Forca Portugal!' },
      { name: 'Japan', skill: 8, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Samurai Blue!' },
      { name: 'South Korea', skill: 8, pattern: 'plain', c1: 'red', c2: 'black', chant: 'Taegeuk Warriors!' },
      { name: 'Italy', skill: 9, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Forza Azzurri!' },
      { name: 'Holland', skill: 9, pattern: 'plain', c1: 'orange', c2: 'black', chant: 'Hup Holland!' },
      { name: 'Croatia', skill: 8, pattern: 'halves', c1: 'red', c2: 'white', chant: 'Vatreni!' },
      { name: 'Belgium', skill: 8, pattern: 'plain', c1: 'red', c2: 'yellow', chant: 'Red Devils!' },
      { name: 'Uruguay', skill: 8, pattern: 'plain', c1: 'skyblue', c2: 'black', chant: 'La Celeste!' },
      { name: 'Colombia', skill: 8, pattern: 'plain', c1: 'yellow', c2: 'blue', chant: 'Los Cafeteros!' },
      { name: 'Morocco', skill: 8, pattern: 'plain', c1: 'red', c2: 'green', chant: 'Atlas Lions!' },
      { name: 'USA', skill: 7, pattern: 'stripe', c1: 'white', c2: 'blue', chant: 'USA! USA!' },
      { name: 'Thailand', skill: 6, pattern: 'plain', c1: 'darkblue', c2: 'red', chant: 'War Elephants!' },
      { name: 'Indonesia', skill: 6, pattern: 'halves', c1: 'red', c2: 'white', chant: 'Garuda!' }
    ],
    ucl: [
      { name: 'Real Madrid', skill: 10, pattern: 'plain', c1: 'white', c2: 'yellow', chant: 'Hala Madrid!' },
      { name: 'Barcelona', skill: 10, pattern: 'stripe', c1: 'blue', c2: 'claret', chant: 'Visca el Barca!' },
      { name: 'Man City', skill: 10, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Blue Moon!' },
      { name: 'Bayern Munich', skill: 10, pattern: 'plain', c1: 'red', c2: 'white', chant: 'Mia San Mia!' },
      { name: 'Liverpool', skill: 9, pattern: 'plain', c1: 'red', c2: 'white', chant: 'You Never Walk Alone!' },
      { name: 'PSG', skill: 9, pattern: 'stripe', c1: 'darkblue', c2: 'red', chant: 'Ici c est Paris!' },
      { name: 'Arsenal', skill: 9, pattern: 'sleeves', c1: 'red', c2: 'white', chant: 'COYG!' },
      { name: 'Inter Milan', skill: 9, pattern: 'stripe', c1: 'blue', c2: 'black', chant: 'Forza Inter!' },
      { name: 'AC Milan', skill: 8, pattern: 'stripe', c1: 'red', c2: 'black', chant: 'Forza Milan!' },
      { name: 'Juventus', skill: 8, pattern: 'stripe', c1: 'white', c2: 'black', chant: 'Fino Alla Fine!' },
      { name: 'Atletico Madrid', skill: 9, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Aupa Atleti!' },
      { name: 'Dortmund', skill: 8, pattern: 'plain', c1: 'yellow', c2: 'black', chant: 'Echte Liebe!' },
      { name: 'Chelsea', skill: 8, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Keep The Blue Flag Flying!' },
      { name: 'Man Utd', skill: 8, pattern: 'plain', c1: 'red', c2: 'white', chant: 'Glory Glory Man Utd!' },
      { name: 'Leverkusen', skill: 8, pattern: 'plain', c1: 'black', c2: 'red', chant: 'Werkself!' },
      { name: 'Napoli', skill: 8, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Forza Napoli!' },
      { name: 'Porto', skill: 7, pattern: 'stripe', c1: 'blue', c2: 'white', chant: 'Somos Porto!' },
      { name: 'Benfica', skill: 7, pattern: 'plain', c1: 'red', c2: 'white', chant: 'E Pluribus Unum!' },
      { name: 'Ajax', skill: 7, pattern: 'stripe', c1: 'white', c2: 'red', chant: 'AFC Ajax!' },
      { name: 'Sporting CP', skill: 7, pattern: 'hoops', c1: 'green', c2: 'white', chant: 'Esforco Dedicacao!' }
    ],
    epl: [
      { name: 'Arsenal', skill: 9, pattern: 'sleeves', c1: 'red', c2: 'white', chant: 'We won the league at White Hart Lane!' },
      { name: 'Aston Villa', skill: 5, pattern: 'sleeves', c1: 'claret', c2: 'skyblue', chant: 'Up the Villa!' },
      { name: 'Blackburn', skill: 4, pattern: 'halves', c1: 'white', c2: 'blue', chant: 'Rovers!' },
      { name: 'Bolton', skill: 4, pattern: 'plain', c1: 'white', c2: 'blue', chant: 'Wanderers!' },
      { name: 'Chelsea', skill: 10, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Blue is the colour!' },
      { name: 'Everton', skill: 6, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Toffees!' },
      { name: 'Fulham', skill: 6, pattern: 'plain', c1: 'white', c2: 'black', chant: 'Cottagers!' },
      { name: 'Liverpool', skill: 8, pattern: 'plain', c1: 'red', c2: 'white', chant: 'YNWA!' },
      { name: 'Man City', skill: 8, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Blue Moon!' },
      { name: 'Man Utd', skill: 10, pattern: 'plain', c1: 'red', c2: 'white', chant: 'Red Devils!' },
      { name: 'Newcastle', skill: 6, pattern: 'stripe', c1: 'black', c2: 'white', chant: 'Toon Army!' },
      { name: 'Norwich', skill: 4, pattern: 'plain', c1: 'yellow', c2: 'green', chant: 'Canaries!' },
      { name: 'QPR', skill: 4, pattern: 'hoops', c1: 'blue', c2: 'white', chant: 'Super Hoops!' },
      { name: 'Stoke City', skill: 5, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Potters!' },
      { name: 'Sunderland', skill: 5, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Black Cats!' },
      { name: 'Swansea', skill: 4, pattern: 'plain', c1: 'white', c2: 'black', chant: 'Swans!' },
      { name: 'Tottenham', skill: 8, pattern: 'plain', c1: 'white', c2: 'darkblue', chant: 'COYS!' },
      { name: 'West Brom', skill: 5, pattern: 'stripe', c1: 'darkblue', c2: 'white', chant: 'Baggies!' },
      { name: 'Wigan', skill: 4, pattern: 'stripe', c1: 'blue', c2: 'white', chant: 'Latics!' },
      { name: 'Wolves', skill: 5, pattern: 'plain', c1: 'orange', c2: 'black', chant: 'Wolves!' }
    ],
    laliga: [
      { name: 'Real Madrid', skill: 10, pattern: 'plain', c1: 'white', c2: 'yellow', chant: 'Hala Madrid!' },
      { name: 'Barcelona', skill: 10, pattern: 'stripe', c1: 'blue', c2: 'claret', chant: 'Visca el Barca!' },
      { name: 'Atletico Madrid', skill: 9, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Aupa Atleti!' },
      { name: 'Athletic Bilbao', skill: 8, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Aupa Athletic!' },
      { name: 'Real Sociedad', skill: 8, pattern: 'stripe', c1: 'blue', c2: 'white', chant: 'Erreala!' },
      { name: 'Villarreal', skill: 8, pattern: 'plain', c1: 'yellow', c2: 'darkblue', chant: 'Submarino Amarillo!' },
      { name: 'Real Betis', skill: 8, pattern: 'stripe', c1: 'green', c2: 'white', chant: 'Viva el Betis!' },
      { name: 'Sevilla', skill: 7, pattern: 'plain', c1: 'white', c2: 'red', chant: 'Vamos Sevilla!' },
      { name: 'Valencia', skill: 7, pattern: 'plain', c1: 'white', c2: 'black', chant: 'Amunt Valencia!' },
      { name: 'Girona', skill: 8, pattern: 'stripe', c1: 'red', c2: 'white', chant: 'Orgull Gironi!' },
      { name: 'Osasuna', skill: 7, pattern: 'plain', c1: 'red', c2: 'darkblue', chant: 'Aupa Osasuna!' },
      { name: 'Celta Vigo', skill: 7, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Hala Celta!' },
      { name: 'Mallorca', skill: 6, pattern: 'plain', c1: 'red', c2: 'black', chant: 'Forca Mallorca!' },
      { name: 'Rayo Vallecano', skill: 6, pattern: 'plain', c1: 'white', c2: 'red', chant: 'Vamos Rayo!' },
      { name: 'Getafe', skill: 6, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Vamos Getafe!' },
      { name: 'Alaves', skill: 6, pattern: 'stripe', c1: 'blue', c2: 'white', chant: 'Goazen Glorioso!' },
      { name: 'Espanyol', skill: 6, pattern: 'stripe', c1: 'blue', c2: 'white', chant: 'Forca Espanyol!' },
      { name: 'Las Palmas', skill: 6, pattern: 'plain', c1: 'yellow', c2: 'blue', chant: 'Pio Pio!' },
      { name: 'Leganes', skill: 5, pattern: 'stripe', c1: 'blue', c2: 'white', chant: 'Vamos Lega!' },
      { name: 'Valladolid', skill: 5, pattern: 'stripe', c1: 'claret', c2: 'white', chant: 'Aupa Pucela!' }
    ],
    seriea: [
      { name: 'Inter Milan', skill: 10, pattern: 'stripe', c1: 'blue', c2: 'black', chant: 'Forza Inter!' },
      { name: 'AC Milan', skill: 9, pattern: 'stripe', c1: 'red', c2: 'black', chant: 'Forza Milan!' },
      { name: 'Juventus', skill: 9, pattern: 'stripe', c1: 'white', c2: 'black', chant: 'Fino Alla Fine!' },
      { name: 'Napoli', skill: 9, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Forza Napoli!' },
      { name: 'Atalanta', skill: 9, pattern: 'stripe', c1: 'blue', c2: 'black', chant: 'Forza Dea!' },
      { name: 'AS Roma', skill: 8, pattern: 'plain', c1: 'claret', c2: 'yellow', chant: 'Forza Roma!' },
      { name: 'Lazio', skill: 8, pattern: 'plain', c1: 'skyblue', c2: 'white', chant: 'Forza Lazio!' },
      { name: 'Fiorentina', skill: 8, pattern: 'plain', c1: 'claret', c2: 'white', chant: 'Forza Viola!' },
      { name: 'Bologna', skill: 8, pattern: 'stripe', c1: 'red', c2: 'darkblue', chant: 'Forza Bologna!' },
      { name: 'Torino', skill: 7, pattern: 'plain', c1: 'claret', c2: 'white', chant: 'Forza Toro!' },
      { name: 'Udinese', skill: 7, pattern: 'stripe', c1: 'white', c2: 'black', chant: 'Forza Udinese!' },
      { name: 'Genoa', skill: 6, pattern: 'halves', c1: 'red', c2: 'darkblue', chant: 'Forza Genoa!' },
      { name: 'Cagliari', skill: 6, pattern: 'halves', c1: 'red', c2: 'darkblue', chant: 'Forza Casteddu!' },
      { name: 'Parma', skill: 6, pattern: 'plain', c1: 'white', c2: 'yellow', chant: 'Forza Parma!' },
      { name: 'Como', skill: 6, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Forza Como!' },
      { name: 'Verona', skill: 6, pattern: 'plain', c1: 'darkblue', c2: 'yellow', chant: 'Forza Hellas!' },
      { name: 'Lecce', skill: 5, pattern: 'stripe', c1: 'yellow', c2: 'red', chant: 'Forza Lecce!' },
      { name: 'Empoli', skill: 5, pattern: 'plain', c1: 'blue', c2: 'white', chant: 'Forza Empoli!' },
      { name: 'Monza', skill: 5, pattern: 'plain', c1: 'red', c2: 'white', chant: 'Forza Monza!' },
      { name: 'Venezia', skill: 5, pattern: 'plain', c1: 'orange', c2: 'green', chant: 'Forza Venezia!' }
    ]
  };

  async function applyLeaguePreset(swfBytes, presetId = 'vleague', startYear = new Date().getFullYear()) {
    const preset = LEAGUE_PRESETS[presetId] || VLEAGUE_TEAMS;
    const ctx = await readAbcContext(swfBytes);
    const teams = parseTeamsFromCtx(ctx);
    const abc = new Uint8Array(ctx.abc);
    const newStrs = ctx.strs.slice();

    const setStr = (info, strVal) => {
      const found = ctx.strs.indexOf(strVal);
      if (found >= 128 && found < 16384 && info.len === 2) {
        const enc = encodeU30(found);
        abc[info.off] = enc[0];
        abc[info.off + 1] = enc[1];
      }
    };

    for (let i = 0; i < Math.min(20, teams.length); i++) {
      const t = teams[i];
      const v = preset[i];
      abc[t.skillOff] = v.skill;
      setStr(t.strIdxOffs[0], v.pattern);
      setStr(t.strIdxOffs[2], v.c1);
      setStr(t.strIdxOffs[5], v.c1);
      setStr(t.strIdxOffs[6], v.c1);
      setStr(t.strIdxOffs[3], v.c2);
      setStr(t.strIdxOffs[4], v.c2);
      setStr(t.strIdxOffs[7], v.c2);
      setStr(t.strIdxOffs[8], v.c2);
      newStrs[t.strIdxOffs[1].idx] = v.name;
      newStrs[t.strIdxOffs[9].idx] = v.chant;
    }

    let baseYear = null;
    for (let i = 1; i < newStrs.length; i++) {
      const m = newStrs[i].match(FIXTURE_RE);
      if (m) {
        const parts = m[1].split(' ');
        const y = Number(parts[2]);
        if (baseYear === null) baseYear = y;
        newStrs[i] = `${parts[0]} ${parts[1]} ${startYear + (y - baseYear)} ${m[2]}`;
      }
    }

    const poolChunks = [encodeU30(newStrs.length)];
    for (let i = 1; i < newStrs.length; i++) {
      const b = te.encode(newStrs[i]);
      poolChunks.push(encodeU30(b.length), b);
    }
    const newPool = concatU8(poolChunks);
    const newAbc = concatU8([abc.subarray(0, ctx.strPoolStart), newPool, abc.subarray(ctx.strPoolEnd)]);
    return writeSwfWithAbc(ctx, newAbc);
  }

  // Ruffle SharedObject (localStorage) Leaderboard / Score Editor
  function findSolKey() {
    for (const k of Object.keys(localStorage)) {
      if (k.includes('kChampSportsHeadsSoccer4')) return k;
    }
    return null;
  }

  function readSolNumericFields() {
    const key = findSolKey();
    if (!key) return { key: null, fields: [] };
    const b64 = localStorage.getItem(key);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    const fields = [];
    // Scan for AMF0 Number properties: [len_hi, len_lo, ...asciiName, 0x00 (Number), 8-byte double]
    const targets = ['points', 'gols', 'aggols', 'upgradePoints', 'round', 'won', 'drawn', 'lost', 'played'];
    for (const name of targets) {
      const nb = te.encode(name);
      const pat = new Uint8Array(2 + nb.length + 1);
      pat[0] = 0; pat[1] = nb.length; pat.set(nb, 2); pat[2 + nb.length] = 0x00;
      let off = -1;
      while ((off = indexOfBytes(bytes, pat, off + 1)) !== -1) {
        const valOff = off + pat.length;
        if (valOff + 8 <= bytes.length) {
          fields.push({ name, valOff, value: dv.getFloat64(valOff, false) });
        }
      }
    }
    return { key, bytes, fields };
  }

  function writeSolNumericField(valOff, newVal) {
    const { key, bytes } = readSolNumericFields();
    if (!key) throw new Error('Chưa có file Save! Hãy vào NEW GAME trước.');
    const dv = new DataView(bytes.buffer);
    dv.setFloat64(valOff, Number(newVal), false);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    localStorage.setItem(key, btoa(bin));
  }

  async function replaceAllTeamHeads(swfBytes, jpegDataUrls) {
    const { ver, data } = await inflateSwf(swfBytes);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const nbits = data[0] >> 3;
    const hdrEnd = Math.ceil((5 + nbits * 4) / 8) + 4;

    let maxId = 604;
    let pos = hdrEnd;
    while (pos < data.length) {
      const th = dv.getUint16(pos, true);
      const code = th >> 6;
      let tlen = th & 0x3F, hdrSize = 2;
      if (tlen === 0x3F) { tlen = dv.getUint32(pos + 2, true); hdrSize = 6; }
      if ([2, 6, 11, 20, 21, 22, 32, 33, 35, 36, 37, 39, 46, 83].includes(code) && tlen >= 2) {
        const id = dv.getUint16(pos + hdrSize, true);
        if (id > maxId && id < 65535) maxId = id;
      }
      pos += hdrSize + tlen;
      if (code === 0) break;
    }

    const newTags = [];
    const frameToShape = new Map();
    for (let i = 0; i < jpegDataUrls.length; i++) {
      const item = jpegDataUrls[i];
      if (!item) continue;
      const bmpId = ++maxId;
      const shapeId = ++maxId;
      if (item.rgba) {
        const l2 = await buildLossless2Body(bmpId, item.rgba, 64, 64);
        newTags.push(makeSwfTag(36, l2), makeSwfTag(2, buildBitmapShapeTag(shapeId, bmpId)));
      } else {
        const b64 = String(item).replace(/^data:image\/\w+;base64,/, '');
        const bin = atob(b64);
        const jpegBuf = new Uint8Array(bin.length);
        for (let j = 0; j < bin.length; j++) jpegBuf[j] = bin.charCodeAt(j);
        const bmpBody = new Uint8Array(2 + jpegBuf.length);
        new DataView(bmpBody.buffer).setUint16(0, bmpId, true);
        bmpBody.set(jpegBuf, 2);
        newTags.push(makeSwfTag(21, bmpBody), makeSwfTag(2, buildBitmapShapeTag(shapeId, bmpId)));
      }
      frameToShape.set(i + 1, shapeId);
    }

    const chunks = [data.subarray(0, hdrEnd)];
    pos = hdrEnd;
    while (pos < data.length) {
      const th = dv.getUint16(pos, true);
      const code = th >> 6;
      let tlen = th & 0x3F, hdrSize = 2;
      if (tlen === 0x3F) { tlen = dv.getUint32(pos + 2, true); hdrSize = 6; }
      const body = new Uint8Array(data.subarray(pos + hdrSize, pos + hdrSize + tlen));
      const bdv = new DataView(body.buffer);

      if (code === 39 && bdv.getUint16(0, true) === 316) {
        for (const t of newTags) chunks.push(t);
        let p = 4, f = 1;
        while (p < body.length) {
          const ith = bdv.getUint16(p, true);
          const ic = ith >> 6;
          let il = ith & 0x3F, ihs = 2;
          if (il === 0x3F) { il = bdv.getUint32(p + 2, true); ihs = 6; }
          if (ic === 1) f++;
          else if (ic === 26 && frameToShape.has(f) && (body[p + ihs] & 0x02)) {
            bdv.setUint16(p + ihs + 3, frameToShape.get(f), true);
          }
          p += ihs + il;
          if (ic === 0) break;
        }
      }

      chunks.push(makeSwfTag(code, body));
      pos += hdrSize + tlen;
      if (code === 0) break;
    }

    return deflateSwf(ver, concatU8(chunks));
  }

  function jumpToRound(roundNum) {
    const key = findSolKey();
    if (!key) throw new Error('Chưa có file Save! Hãy vào NEW GAME và chọn đội trước.');
    const b64 = localStorage.getItem(key);
    if (!b64) throw new Error('Save trống / không đọc được.');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    const nb = te.encode('round');
    // AMF0 property: u16be nameLen + name + type 0x00 (Number) + float64be
    const pat = new Uint8Array(2 + nb.length + 1);
    pat[0] = 0; pat[1] = nb.length; pat.set(nb, 2); pat[2 + nb.length] = 0x00;

    // Prefer a sane existing round (0..60). Skip false-positive hits that would corrupt SOL.
    let valOff = -1;
    let oldVal = NaN;
    let searchFrom = 0;
    while (true) {
      const off = indexOfBytes(bytes, pat, searchFrom);
      if (off === -1) break;
      const candOff = off + pat.length;
      if (candOff + 8 > bytes.length) break;
      const cand = dv.getFloat64(candOff, false);
      if (Number.isFinite(cand) && cand >= 0 && cand <= 60 && Number.isInteger(cand)) {
        valOff = candOff;
        oldVal = cand;
        break;
      }
      searchFrom = off + 1;
    }
    if (valOff === -1) {
      throw new Error('Không tìm thấy biến round trong Save! Hãy đá qua 1 trận rồi bấm CONTINUE/lưu trước.');
    }

    const newVal = Math.max(0, Math.min(60, (roundNum | 0) - 1));
    dv.setFloat64(valOff, newVal, false);
    let outBin = '';
    for (let i = 0; i < bytes.length; i++) outBin += String.fromCharCode(bytes[i]);
    localStorage.setItem(key, btoa(outBin));
    return { key, oldRound: oldVal + 1, newRound: newVal + 1 };
  }

  return {
    getTeams, saveTeamEdit, bulkRenameTeams, getMods, saveMods, applyLanguage,
    replaceTeamHead, replaceAllTeamHeads, getSchedule, saveSchedule, bulkShiftScheduleYear,
    applyVLeaguePreset: (b, y) => applyLeaguePreset(b, 'vleague', y),
    applyLeaguePreset, getPresetTeams: (id) => LEAGUE_PRESETS[id] || VLEAGUE_TEAMS,
    jumpToRound
  };
})();
