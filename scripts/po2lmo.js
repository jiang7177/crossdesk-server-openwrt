#!/usr/bin/env node
/*
 * po2lmo.js - compile LuCI gettext catalogs (.po) into .lmo without a LuCI
 * build tree, plus a few helpers that are useful on a live device.
 *
 * The format is the one produced by LuCI's src/po2lmo.c:
 *
 *   [value strings, each padded to 4 bytes]
 *   [index: key_id, val_id, offset, length  (4 x uint32 big endian) per entry]
 *   [uint32 big endian: offset of the index == size of the string table]
 *
 * key_id is sfh_hash() over the msgid, val_id is 1 for normal entries and 0
 * for the Plural-Forms header entry.
 *
 * Usage:
 *   node po2lmo.js <input.po> <output.lmo>   compile
 *   node po2lmo.js --dump <file.lmo>         decode and print entries
 *   node po2lmo.js --check <input.po>        validate a catalog
 *   node po2lmo.js --hash <string>           print the lookup hash of a string
 *   node po2lmo.js --roundtrip <file.lmo>    decode + re-encode, compare bytes
 *   node po2lmo.js --pot <in.po> <out.pot>   write a translation template
 */

'use strict';

const fs = require('fs');

/* Paul Hsieh's SuperFastHash, as used by LuCI's src/lib/lmo.c. */
function sfh(buf, init) {
	let hash = init >>> 0;
	const len0 = buf.length;
	if (len0 <= 0)
		return 0;

	let rem = len0 & 3;
	let len = len0 >>> 2;
	let i = 0;

	const get16 = (o) => (buf[o] | (buf[o + 1] << 8)) >>> 0;
	const sbyte = (b) => (b > 127 ? b - 256 : b);

	for (; len > 0; len--) {
		hash = (hash + get16(i)) >>> 0;
		const tmp = (((get16(i + 2) << 11) ^ hash) >>> 0);
		hash = ((hash << 16) ^ tmp) >>> 0;
		i += 4;
		hash = (hash + (hash >>> 11)) >>> 0;
	}

	switch (rem) {
	case 3:
		hash = (hash + get16(i)) >>> 0;
		hash = (hash ^ (hash << 16)) >>> 0;
		hash = (hash ^ ((sbyte(buf[i + 2]) << 18) >>> 0)) >>> 0;
		hash = (hash + (hash >>> 11)) >>> 0;
		break;
	case 2:
		hash = (hash + get16(i)) >>> 0;
		hash = (hash ^ (hash << 11)) >>> 0;
		hash = (hash + (hash >>> 17)) >>> 0;
		break;
	case 1:
		hash = (hash + sbyte(buf[i])) >>> 0;
		hash = (hash ^ (hash << 10)) >>> 0;
		hash = (hash + (hash >>> 1)) >>> 0;
		break;
	}

	hash = (hash ^ (hash << 3)) >>> 0;
	hash = (hash + (hash >>> 5)) >>> 0;
	hash = (hash ^ (hash << 4)) >>> 0;
	hash = (hash + (hash >>> 17)) >>> 0;
	hash = (hash ^ (hash << 25)) >>> 0;
	hash = (hash + (hash >>> 6)) >>> 0;

	return hash >>> 0;
}

function hashString(str) {
	const buf = Buffer.from(str, 'utf8');
	return sfh(buf, buf.length);
}

function unescapePo(s) {
	return s.replace(/\\(.)/g, (m, c) => {
		switch (c) {
		case 'n': return '\n';
		case 't': return '\t';
		case 'r': return '\r';
		case '"': return '"';
		case '\\': return '\\';
		default: return c;
		}
	});
}

function parsePo(text) {
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
	const entries = [];
	let cur = null;
	let field = null;

	const flush = () => {
		if (cur && (cur.id !== null || cur.str !== null))
			entries.push(cur);
		cur = null;
		field = null;
	};

	for (const raw of lines) {
		const line = raw.trim();

		if (line === '') {
			flush();
			continue;
		}
		if (line.startsWith('#'))
			continue;

		if (!cur)
			cur = { id: null, str: null, ctxt: null };

		let m;
		if ((m = /^msgctxt\s+"(.*)"$/.exec(line))) {
			cur.ctxt = unescapePo(m[1]);
			field = 'ctxt';
		}
		else if ((m = /^msgid\s+"(.*)"$/.exec(line))) {
			cur.id = unescapePo(m[1]);
			field = 'id';
		}
		else if ((m = /^msgid_plural\s+"(.*)"$/.exec(line))) {
			cur.idPlural = unescapePo(m[1]);
			field = 'idPlural';
		}
		else if ((m = /^msgstr(?:\[(\d+)\])?\s+"(.*)"$/.exec(line))) {
			const idx = m[1] !== undefined ? parseInt(m[1], 10) : 0;
			cur.strs = cur.strs || {};
			cur.strs[idx] = unescapePo(m[2]);
			field = 'str' + idx;
		}
		else if ((m = /^"(.*)"$/.exec(line))) {
			const add = unescapePo(m[1]);
			if (field === 'id') cur.id += add;
			else if (field === 'ctxt') cur.ctxt += add;
			else if (field === 'idPlural') cur.idPlural += add;
			else if (field && field.startsWith('str')) {
				const idx = parseInt(field.slice(3), 10);
				cur.strs[idx] += add;
			}
			else
				throw new Error('continuation line without a field: ' + line);
		}
		else {
			throw new Error('unparsable line: ' + line);
		}
	}

	flush();
	return entries;
}

function pluralFormsOf(str) {
	if (!str)
		return null;
	const m = /Plural-Forms:[ \t]*([^\n]*)/.exec(str);
	return m ? m[1] : null;
}

/* items: [{ keyId, valId, value }] in string-table order */
function packLmo(items) {
	const chunks = [];
	const index = [];
	let offset = 0;

	for (const it of items) {
		const val = Buffer.from(it.value, 'utf8');
		const pad = (4 - (val.length % 4)) % 4;
		chunks.push(val);
		if (pad)
			chunks.push(Buffer.alloc(pad));

		index.push({ keyId: it.keyId >>> 0, valId: it.valId >>> 0, offset, length: val.length });
		offset += val.length + pad;
	}

	index.sort((a, b) => a.keyId - b.keyId);

	const head = Buffer.concat(chunks);
	const tail = Buffer.alloc(index.length * 16 + 4);
	let p = 0;
	for (const e of index) {
		tail.writeUInt32BE(e.keyId, p); p += 4;
		tail.writeUInt32BE(e.valId, p); p += 4;
		tail.writeUInt32BE(e.offset, p); p += 4;
		tail.writeUInt32BE(e.length, p); p += 4;
	}
	tail.writeUInt32BE(offset, p);

	return Buffer.concat([head, tail]);
}

function compilePo(text) {
	const entries = parsePo(text);
	const items = [];

	for (const e of entries) {
		const str = (e.strs && e.strs[0]) || '';
		if (!str)
			continue;

		if (!e.id) {
			/* header entry: only the Plural-Forms line is stored */
			const pf = pluralFormsOf(str);
			if (pf !== null)
				items.push({ keyId: 0, valId: 0, value: pf });
			continue;
		}

		const key = e.ctxt ? (e.ctxt + '\u0001' + e.id) : e.id;
		const keyId = hashString(key);
		const valId = hashString(str);

		/* po2lmo drops entries whose translation equals the key */
		if (keyId === valId)
			continue;

		items.push({ keyId, valId: 1, value: str });
	}

	return packLmo(items);
}

function decodeLmo(buf) {
	if (buf.length < 20)
		throw new Error('file too small');

	const idxOff = buf.readUInt32BE(buf.length - 4);
	if (idxOff >= buf.length)
		throw new Error('invalid index offset');

	const count = Math.floor((buf.length - idxOff - 4) / 16);
	const entries = [];

	for (let i = 0; i < count; i++) {
		const o = idxOff + i * 16;
		entries.push({
			keyId: buf.readUInt32BE(o),
			valId: buf.readUInt32BE(o + 4),
			offset: buf.readUInt32BE(o + 8),
			length: buf.readUInt32BE(o + 12)
		});
	}

	for (const e of entries) {
		if (e.offset + e.length > buf.length)
			throw new Error('entry out of bounds');
		e.value = buf.slice(e.offset, e.offset + e.length).toString('utf8');
	}

	return entries;
}

function checkPo(text, file) {
	const entries = parsePo(text);
	const seen = new Map();
	const problems = [];
	let translated = 0;
	let total = 0;

	for (const e of entries) {
		if (!e.id && !(e.strs && e.strs[0]))
			continue;               /* header is not a message */

		if (e.id === null) {
			problems.push('entry without msgid');
			continue;
		}

		total++;
		const str = (e.strs && e.strs[0]) || '';
		if (!str) {
			problems.push(`untranslated: ${JSON.stringify(e.id.slice(0, 60))}`);
			continue;
		}
		translated++;

		if (seen.has(e.id))
			problems.push(`duplicate msgid: ${JSON.stringify(e.id.slice(0, 60))}`);
		seen.set(e.id, true);

		const count = (s) => (s.match(/%[sdj%]/g) || []).filter((x) => x !== '%%').length;
		if (count(e.id) !== count(str))
			problems.push(`format mismatch in ${JSON.stringify(e.id.slice(0, 50))}: ` +
				`${count(e.id)} specifier(s) in msgid, ${count(str)} in msgstr`);
	}

	const pf = entries.filter((e) => e.id === '').map((e) => pluralFormsOf((e.strs && e.strs[0]) || ''));
	if (!pf.length || pf[0] === null)
		problems.push('missing "Plural-Forms:" in the header');

	console.log(`${file}: ${translated}/${total} translated, ${problems.length} problem(s)`);
	for (const p of problems)
		console.log('  - ' + p);

	return problems.length === 0;
}

function poEscape(s) {
	return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
		.replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r');
}

function buildPot(text) {
	const entries = parsePo(text);
	const out = [
		'# Translation template for luci-app-crossdesk-server',
		'#',
		'msgid ""',
		'msgstr ""',
		'"Content-Type: text/plain; charset=UTF-8\\n"',
		''
	];

	for (const e of entries) {
		if (!e.id)
			continue;
		out.push(`msgid "${poEscape(e.id)}"`);
		out.push('msgstr ""');
		out.push('');
	}

	return out.join('\n');
}

function main(argv) {
	const args = argv.slice(2);

	if (args[0] === '--hash') {
		if (!args[1]) {
			console.error('usage: po2lmo.js --hash <string>');
			return 1;
		}
		console.log(hashString(args[1]).toString(16).padStart(8, '0'));
		return 0;
	}

	if (args[0] === '--dump') {
		const entries = decodeLmo(fs.readFileSync(args[1]));
		console.log(`index at ${entries.length} entries`);
		for (const e of entries.sort((a, b) => a.keyId - b.keyId))
			console.log(`${e.keyId.toString(16).padStart(8, '0')} val_id=${e.valId} ` +
				`@${e.offset}+${e.length} ${JSON.stringify(e.value)}`);
		return 0;
	}

	if (args[0] === '--check') {
		return checkPo(fs.readFileSync(args[1], 'utf8'), args[1]) ? 0 : 1;
	}

	if (args[0] === '--pot') {
		if (args.length < 3) {
			console.error('usage: po2lmo.js --pot <input.po> <output.pot>');
			return 1;
		}
		const text = fs.readFileSync(args[1], 'utf8');
		fs.writeFileSync(args[2], buildPot(text));
		console.log(`${args[2]}: written`);
		return 0;
	}

	if (args[0] === '--roundtrip') {
		const buf = fs.readFileSync(args[1]);
		const entries = decodeLmo(buf).slice().sort((a, b) => a.offset - b.offset);
		const items = entries.map((e) => ({ keyId: e.keyId, valId: e.valId, value: e.value }));
		const again = packLmo(items);
		if (Buffer.compare(buf, again) === 0) {
			console.log(`${args[1]}: byte-identical after decode + re-encode (${entries.length} entries)`);
			return 0;
		}
		console.log(`${args[1]}: MISMATCH (original ${buf.length} bytes, rewritten ${again.length} bytes)`);
		for (let i = 0; i < Math.min(buf.length, again.length); i++) {
			if (buf[i] !== again[i]) {
				console.log(`  first difference at byte ${i}: ` +
					`${buf[i].toString(16)} != ${again[i].toString(16)}`);
				break;
			}
		}
		return 1;
	}

	if (args.length < 2) {
		console.error('usage: po2lmo.js <input.po> <output.lmo>');
		console.error('       po2lmo.js --check|--dump|--roundtrip|--hash <arg>');
		return 1;
	}

	const [, out] = args;
	const text = fs.readFileSync(args[0], 'utf8');
	if (!checkPo(text, args[0]))
		return 1;

	const lmo = compilePo(text);
	fs.writeFileSync(out, lmo);
	console.log(`${out}: ${lmo.length} bytes`);
	return 0;
}

process.exit(main(process.argv));
