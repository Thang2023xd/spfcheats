/**
 * Team Renamer / Customizer for sports_heads_football_championship.swf
 * Usage:
 *   node tools/edit_teams.js list
 *   node tools/edit_teams.js rename "Wigan" "Vietnam" [target.swf]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const defaultSwf = path.join(__dirname, '..', 'web', 'sports_heads_football_championship_cheat.swf');

function readSwf(file) {
  const buf = fs.readFileSync(file);
  const sig = buf.slice(0, 3).toString('ascii');
  const ver = buf[3];
  const data = sig === 'CWS' ? zlib.inflateSync(buf.slice(8)) : buf.slice(8);
  return { ver, data: Buffer.from(data) };
}

function findDoAbc(data) {
  const nbits = data[0] >> 3;
  let pos = Math.ceil((5 + nbits * 4) / 8) + 4;
  while (pos < data.length) {
    const tagStart = pos;
    const th = data.readUInt16LE(pos);
    const code = th >> 6;
    let tlen = th & 0x3F;
    let hdrSize = 2;
    if (tlen === 0x3F) {
      tlen = data.readUInt32LE(pos + 2);
      hdrSize = 6;
    }
    if (code === 82) {
      return { tagStart, hdrSize, abcStart: pos + hdrSize, abcLen: tlen };
    }
    pos += hdrSize + tlen;
    if (code === 0) break;
  }
  throw new Error('DoABC tag not found');
}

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

function replaceAbcString(abc, oldName, newName) {
  let p = 4;
  while (abc[p++] !== 0);
  p += 4; // minor + major
  const u30 = () => {
    let r = 0, s = 0, b;
    do { b = abc[p++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80);
    return r >>> 0;
  };
  for (let k = 0; k < 2; k++) { const c = u30(); for (let i = 1; i < c; i++) u30(); }
  const dc = u30(); if (dc > 1) p += (dc - 1) * 8;
  const sc = u30();
  let replaced = false;
  const chunks = [abc.subarray(0, p)];
  for (let i = 1; i < sc; i++) {
    const sl = u30();
    const strBuf = abc.subarray(p, p + sl);
    p += sl;
    if (strBuf.toString('utf8') === oldName) {
      const nb = Buffer.from(newName, 'utf8');
      chunks.push(encodeU30(nb.length), nb);
      replaced = true;
    } else {
      chunks.push(encodeU30(sl), strBuf);
    }
  }
  if (!replaced) throw new Error(`Team/string "${oldName}" not found in ABC string pool`);
  chunks.push(abc.subarray(p));
  return Buffer.concat(chunks);
}

const [, , cmd, arg1, arg2, arg3] = process.argv;

if (cmd === 'list') {
  const teams = [
    'Arsenal', 'Aston Villa', 'Blackburn', 'Bolton', 'Chelsea',
    'Everton', 'Fulham', 'Liverpool', 'Man City', 'Man Utd',
    'Newcastle', 'Norwich', 'QPR', 'Stoke City', 'Sunderland',
    'Swansea', 'Tottenham', 'West Brom', 'Wigan', 'Wolves'
  ];
  const stars = [
    'Wine Runey', 'Rude Gullsnest', 'Cristiano Rollover', 'Zizu Top',
    'Michel La-Tiny', 'Ronald O', 'Roberto Badgero', 'Eric Canteena',
    'Mary Donna', 'Peely'
  ];
  console.log('20 League Teams:', teams.join(', '));
  console.log('10 World Cup Stars:', stars.join(', '));
} else if (cmd === 'rename' && arg1 && arg2) {
  const target = arg3 ? path.resolve(arg3) : defaultSwf;
  const { ver, data } = readSwf(target);
  const { tagStart, hdrSize, abcStart, abcLen } = findDoAbc(data);
  const newAbc = replaceAbcString(data.subarray(abcStart, abcStart + abcLen), arg1, arg2);
  const newTagHdr = Buffer.alloc(6);
  newTagHdr.writeUInt16LE((82 << 6) | 0x3F, 0);
  newTagHdr.writeUInt32LE(newAbc.length, 2);
  const newData = Buffer.concat([
    data.subarray(0, tagStart),
    newTagHdr,
    newAbc,
    data.subarray(abcStart + abcLen)
  ]);
  const compressed = zlib.deflateSync(newData, { level: 9 });
  const swfHdr = Buffer.alloc(8);
  swfHdr.write('CWS', 0, 3, 'ascii');
  swfHdr[3] = ver;
  swfHdr.writeUInt32LE(newData.length + 8, 4);
  fs.writeFileSync(target, Buffer.concat([swfHdr, compressed]));
  console.log(`Renamed "${arg1}" -> "${arg2}" in ${target}`);
} else {
  console.log('Usage:\n  node tools/edit_teams.js list\n  node tools/edit_teams.js rename "OldTeam" "NewTeam" [path/to/game.swf]');
}
