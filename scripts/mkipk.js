#!/usr/bin/env node
/*
 * mkipk.js - assemble an OpenWrt .ipk (ar + control.tar.gz + data.tar.gz)
 * on any platform, including Windows, without a buildroot or `ar`/`tar`.
 *
 * Usage:
 *   node mkipk.js --staging <dir> --out <file.ipk> --name <pkg> --version <v>
 *                 --arch <arch> [--depends "a, b"] [--section net]
 *                 [--license MIT] [--description "..."] [--installed-size N]
 *                 [--conffiles "path1 path2"] [--postinst <file>] [--prerm <file>]
 *                 [--exec "prefix1,prefix2"] [--mode "path:644,path2:600"]
 *
 * The staging directory is copied verbatim into data.tar.gz with "./"-prefixed
 * paths. File modes default to 0644, directories to 0755; files matching an
 * --exec prefix get 0755, and --mode entries win over everything.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MTIME = 1764892800; /* fixed for reproducible packages */

/* ---------- tar (ustar) ---------- */

function writeOctal(buf, value, offset, length) {
	const s = value.toString(8).padStart(length - 1, '0') + '\0';
	buf.write(s, offset, length, 'ascii');
}

function tarHeader(name, mode, size, typeflag) {
	const buf = Buffer.alloc(512, 0);

	if (Buffer.byteLength(name) > 100)
		throw new Error('path too long for ustar: ' + name);

	buf.write(name, 0, 100, 'utf8');
	writeOctal(buf, mode, 100, 8);
	writeOctal(buf, 0, 108, 8);          /* uid */
	writeOctal(buf, 0, 116, 8);          /* gid */
	writeOctal(buf, size, 124, 12);
	writeOctal(buf, MTIME, 136, 12);
	buf.write('        ', 148, 8, 'ascii'); /* checksum placeholder */
	buf.write(typeflag, 156, 1, 'ascii');
	buf.write('ustar  \0', 257, 8, 'latin1');
	buf.write('root', 265, 32, 'ascii');
	buf.write('root', 297, 32, 'ascii');
	writeOctal(buf, 0, 329, 8);
	writeOctal(buf, 0, 337, 8);

	let sum = 0;
	for (let i = 0; i < 512; i++)
		sum += buf[i];

	const chk = sum.toString(8).padStart(6, '0') + '\0 ';
	buf.write(chk, 148, 8, 'ascii');
	return buf;
}

function pad512(len) {
	return (512 - (len % 512)) % 512;
}

function walk(root) {
	const out = [];
	const rec = (rel) => {
		const abs = path.join(root, rel);
		const st = fs.statSync(abs);
		if (st.isDirectory()) {
			out.push({ rel, dir: true });
			for (const name of fs.readdirSync(abs).sort())
				rec(rel ? rel + '/' + name : name);
		}
		else if (st.isFile()) {
			out.push({ rel, dir: false, size: st.size });
		}
	};
	rec('');
	return out;
}

function buildTar(root, opts) {
	const entries = walk(root);
	const chunks = [];

	for (const e of entries) {
		if (e.rel === '')
			continue;

		const name = './' + e.rel + (e.dir ? '/' : '');
		let mode;

		if (e.dir)
			mode = 0o755;
		else {
			mode = 0o644;
			for (const spec of opts.modes || []) {
				const [p, m] = spec.split(':');
				if (e.rel === p)
					mode = parseInt(m, 8);
			}
			for (const prefix of opts.exec || []) {
				if (e.rel === prefix || e.rel.startsWith(prefix))
					mode = 0o755;
			}
			for (const spec of opts.modes || []) {
				const [p, m] = spec.split(':');
				if (e.rel === p)
					mode = parseInt(m, 8);
			}
		}

		if (e.dir) {
			chunks.push(tarHeader(name, mode, 0, '5'));
			continue;
		}

		const data = fs.readFileSync(path.join(root, e.rel));
		chunks.push(tarHeader(name, mode, data.length, '0'));
		chunks.push(data);
		const pad = pad512(data.length);
		if (pad)
			chunks.push(Buffer.alloc(pad, 0));
	}

	chunks.push(Buffer.alloc(1024, 0)); /* end of archive */
	return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

/* ---------- ar ---------- */

function arMember(name, data) {
	const hdr = Buffer.alloc(60, 0x20);
	hdr.write((name + '/').padEnd(16, ' '), 0, 16, 'ascii');
	hdr.write(String(MTIME).padEnd(12, ' '), 16, 12, 'ascii');
	hdr.write('0'.padEnd(6, ' '), 28, 6, 'ascii');
	hdr.write('0'.padEnd(6, ' '), 34, 6, 'ascii');
	hdr.write('100644'.padEnd(8, ' '), 40, 8, 'ascii');
	hdr.write(String(data.length).padEnd(10, ' '), 48, 10, 'ascii');
	hdr.write('`\n', 58, 2, 'ascii');

	const pad = data.length % 2 ? Buffer.from('\n') : Buffer.alloc(0);
	return [hdr, data, pad];
}

function buildAr(members) {
	const parts = [Buffer.from('!<arch>\n', 'ascii')];
	for (const [name, data] of members)
		parts.push(...arMember(name, data));
	return Buffer.concat(parts);
}

/* ---------- control ---------- */

function buildControl(opts) {
	const lines = [
		'Package: ' + opts.name,
		'Version: ' + opts.version,
		'Depends: ' + (opts.depends || ''),
		'Source: ' + (opts.source || opts.name),
		'SourceName: ' + (opts.sourceName || opts.name),
		'License: ' + (opts.license || 'unknown'),
		'Section: ' + (opts.section || 'net'),
		'SourceDateEpoch: ' + MTIME,
		'Architecture: ' + opts.arch,
		'Installed-Size: ' + (opts.installedSize || 0),
		'Description: ' + (opts.description || opts.name).replace(/\n/g, '\n ')
	];

	return Buffer.from(lines.join('\n') + '\n', 'utf8');
}

function buildControlTar(opts) {
	const chunks = [];
	const add = (name, data, mode) => {
		chunks.push(tarHeader('./' + name, mode, data.length, '0'));
		chunks.push(data);
		const pad = pad512(data.length);
		if (pad)
			chunks.push(Buffer.alloc(pad, 0));
	};

	add('control', buildControl(opts), 0o644);

	if (opts.conffiles && opts.conffiles.length)
		add('conffiles', Buffer.from(opts.conffiles.join('\n') + '\n', 'utf8'), 0o644);

	for (const [field, mode] of [['postinst', 0o755], ['prerm', 0o755], ['postrm', 0o755], ['preinst', 0o755]]) {
		if (opts[field])
			add(field, fs.readFileSync(opts[field]), mode);
	}

	chunks.push(Buffer.alloc(1024, 0));
	return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

/* ---------- cli ---------- */

function parseArgs(argv) {
	const out = { modes: [], exec: [], conffiles: [] };
	const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);

	for (let i = 0; i < argv.length; i++) {
		const k = argv[i];
		const v = argv[i + 1];

		switch (k) {
		case '--staging': out.staging = v; i++; break;
		case '--out': out.out = v; i++; break;
		case '--name': out.name = v; i++; break;
		case '--version': out.version = v; i++; break;
		case '--arch': out.arch = v; i++; break;
		case '--depends': out.depends = v; i++; break;
		case '--section': out.section = v; i++; break;
		case '--license': out.license = v; i++; break;
		case '--source': out.source = v; i++; break;
		case '--description': out.description = v; i++; break;
		case '--installed-size': out.installedSize = parseInt(v, 10); i++; break;
		case '--conffiles': out.conffiles = v.split(/\s+/).filter(Boolean); i++; break;
		case '--postinst': out.postinst = v; i++; break;
		case '--prerm': out.prerm = v; i++; break;
		case '--postrm': out.postrm = v; i++; break;
		case '--exec': out.exec = list(v); i++; break;
		case '--mode': out.modes = list(v); i++; break;
		case '--format': out.format = v; i++; break;
		default:
			throw new Error('unknown option: ' + k);
		}
	}

	for (const req of ['staging', 'out', 'name', 'version', 'arch'])
		if (!out[req])
			throw new Error('missing --' + req);

	if (!out.installedSize) {
		let bytes = 0;
		const rec = (dir) => {
			for (const n of fs.readdirSync(dir)) {
				const p = path.join(dir, n);
				const st = fs.statSync(p);
				if (st.isDirectory()) rec(p);
				else bytes += st.size;
			}
		};
		rec(out.staging);
		out.installedSize = Math.ceil(bytes / 1024);
	}

	return out;
}

function main() {
	const opts = parseArgs(process.argv.slice(2));
	buildIpk(opts);
}

function buildIpk(opts) {
	if (!opts.installedSize) {
		let bytes = 0;
		const rec = (dir) => {
			for (const n of fs.readdirSync(dir)) {
				const p = path.join(dir, n);
				const st = fs.statSync(p);
				if (st.isDirectory()) rec(p);
				else bytes += st.size;
			}
		};
		rec(opts.staging);
		opts.installedSize = Math.ceil(bytes / 1024);
	}

	const dataTar = buildTar(opts.staging, opts);
	const controlTar = buildControlTar(opts);
	const debianBinary = Buffer.from('2.0\n', 'ascii');

	let ipk;

	if (opts.format === 'tar') {
		/* OpenWrt >= 23.05 style: gzip(tar(debian-binary, data.tar.gz, control.tar.gz)) */
		const chunks = [];
		const put = (name, data) => {
			chunks.push(tarHeader('./' + name, 0o644, data.length, '0'));
			chunks.push(data);
			const pad = pad512(data.length);
			if (pad)
				chunks.push(Buffer.alloc(pad, 0));
		};

		put('debian-binary', debianBinary);
		put('data.tar.gz', dataTar);
		put('control.tar.gz', controlTar);
		chunks.push(Buffer.alloc(1024, 0));

		ipk = zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
	}
	else {
		ipk = buildAr([
			['debian-binary', debianBinary],
			['control.tar.gz', controlTar],
			['data.tar.gz', dataTar]
		]);
	}

	fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
	fs.writeFileSync(opts.out, ipk);

	console.log(`${opts.out}: ${opts.name} ${opts.version} ${opts.arch}, ` +
		`data ${dataTar.length} B, control ${controlTar.length} B, total ${ipk.length} B`);

	return ipk.length;
}

if (require.main === module)
	main();

module.exports = { buildIpk, parseArgs };
