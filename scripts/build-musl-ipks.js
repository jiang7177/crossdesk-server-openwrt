#!/usr/bin/env node
/*
 * build-musl-ipks.js - build the two .ipk files for the musl + glibc-runtime
 * deployment (aarch64), from this repository plus the prebuilt bundle in
 * dist/crossdesk-musl-aarch64-bundle.tgz.
 *
 *   node scripts/build-musl-ipks.js [--arch aarch64_cortex-a53] [--version 1.1.44-1]
 *
 * Output: dist/crossdesk-server_<v>_<arch>.ipk
 *         dist/luci-app-crossdesk-server_<v>_all.ipk
 *
 * The bundle must already be extracted to .build/bundle:
 *   tar -xzf dist/crossdesk-musl-aarch64-bundle.tgz -C .build/bundle
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { buildIpk } = require('./mkipk.js');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, '.build');
const SERVER = path.join(ROOT, 'feeds/crossdesk/crossdesk-server');
const LUCI = path.join(ROOT, 'feeds/crossdesk/luci-app-crossdesk-server');

let ARCH = 'aarch64_cortex-a53';
let VERSION = '1.1.44-1';

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
	if (argv[i] === '--arch') ARCH = argv[++i];
	else if (argv[i] === '--version') VERSION = argv[++i];
	else throw new Error('unknown option: ' + argv[i]);
}

const BASE = VERSION.replace(/-\d+$/, '');

function rmrf(p) {
	fs.rmSync(p, { recursive: true, force: true });
}

function copy(from, to) {
	fs.mkdirSync(path.dirname(to), { recursive: true });
	fs.copyFileSync(from, to);
}

function need(p) {
	if (!fs.existsSync(p)) {
		console.error('missing: ' + p);
		console.error('run: tar -xzf dist/crossdesk-musl-aarch64-bundle.tgz -C .build/bundle');
		process.exit(1);
	}
	return p;
}

/* ---------- server package ---------- */

function stageServer() {
	const stage = path.join(BUILD, 'stage-server');
	rmrf(stage);

	const bundle = path.join(BUILD, 'bundle');
	need(path.join(bundle, 'bin/crossdesk_server'));
	need(path.join(bundle, 'lib/ld-linux-aarch64.so.1'));

	/* glibc runtime, kept outside /usr because it is not the system libc */
	copy(path.join(bundle, 'bin/crossdesk_server'), path.join(stage, 'opt/crossdesk/bin/crossdesk_server'));
	for (const f of fs.readdirSync(path.join(bundle, 'lib'))) {
		copy(path.join(bundle, 'lib', f), path.join(stage, 'opt/crossdesk/lib', f));
	}

	/* loader wrapper so the init script and LuCI see a normal binary */
	const wrapper = '#!/bin/sh\n' +
		'exec /opt/crossdesk/lib/ld-linux-aarch64.so.1 \\\n' +
		'     --library-path /opt/crossdesk/lib \\\n' +
		'     /opt/crossdesk/bin/crossdesk_server "$@"\n';
	fs.mkdirSync(path.join(stage, 'usr/sbin'), { recursive: true });
	fs.writeFileSync(path.join(stage, 'usr/sbin/crossdesk_server'), wrapper);

	copy(path.join(SERVER, 'files/crossdesk-server.config'), path.join(stage, 'etc/config/crossdesk-server'));
	copy(path.join(SERVER, 'files/crossdesk-server.init'), path.join(stage, 'etc/init.d/crossdesk-server'));

	for (const f of ['gen-certs.sh', 'status.sh', 'cert.sh', 'logs.sh',
	                 'install-cert.sh', 'import-cert-zip.sh', 'restore-selfsigned.sh',
	                 'setup-coturn.sh'])
		copy(path.join(SERVER, 'files', f), path.join(stage, 'usr/libexec/crossdesk-server', f));

	fs.mkdirSync(path.join(stage, 'usr/libexec/crossdesk-server'), { recursive: true });
	fs.writeFileSync(path.join(stage, 'usr/libexec/crossdesk-server/version'), BASE + '\n');

	for (const f of fs.readdirSync(path.join(SERVER, 'admin-web'))) {
		if (f === 'README.md')
			continue;
		copy(path.join(SERVER, 'admin-web', f), path.join(stage, 'usr/share/crossdesk/admin', f));
	}

	const postinst = path.join(BUILD, 'server-postinst');
	fs.writeFileSync(postinst, `#!/bin/sh
# Managed by crossdesk-server
[ -n "$IPKG_INSTROOT" ] || {
	/etc/init.d/crossdesk-server enable
	# prerm stops the service during an upgrade, bring it back when it was
	# configured to run
	if [ "$(uci -q get crossdesk-server.main.enabled)" = "1" ]; then
		/etc/init.d/crossdesk-server restart >/dev/null 2>&1
	fi
	echo "CrossDesk Server installed."
	echo "Set the public address and start it from LuCI > Services > CrossDesk Server,"
	echo "or:  uci set crossdesk-server.main.external_ip=<address>; uci commit crossdesk-server"
	echo "     /etc/init.d/crossdesk-server restart"
}
exit 0
`);

	const prerm = path.join(BUILD, 'server-prerm');
	fs.writeFileSync(prerm, `#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || {
	/etc/init.d/crossdesk-server stop 2>/dev/null
	/etc/init.d/crossdesk-server disable 2>/dev/null
}
exit 0
`);

	const out = path.join(ROOT, 'dist', `crossdesk-server_${VERSION}_${ARCH}.ipk`);

	buildIpk({
		staging: stage,
		out,
		name: 'crossdesk-server',
		version: VERSION,
		arch: ARCH,
		format: 'tar',
		depends: 'libc, openssl-util',
		section: 'net',
		license: 'LGPL-3.0-only',
		description: 'CrossDesk signaling server (prebuilt binary with a bundled glibc runtime). ' +
			'Provides device registration, presence, WebRTC signaling, TURN credentials and ' +
			'a web dashboard on the signaling port. Built for musl aarch64 firmware.',
		conffiles: ['/etc/config/crossdesk-server'],
		postinst,
		prerm,
		exec: ['usr/sbin/', 'etc/init.d/', 'usr/libexec/crossdesk-server/', 'opt/crossdesk/bin/'],
		modes: ['opt/crossdesk/lib/ld-linux-aarch64.so.1:755',
			'etc/config/crossdesk-server:600',
			'usr/libexec/crossdesk-server/version:644']
	});

	return out;
}

/* ---------- luci package ---------- */

function stageLuci() {
	const stage = path.join(BUILD, 'stage-luci');
	rmrf(stage);

	const view = path.join(LUCI, 'htdocs/luci-static/resources/view/crossdesk-server/overview.js');
	copy(view, path.join(stage, 'www/luci-static/resources/view/crossdesk-server/overview.js'));

	copy(path.join(LUCI, 'root/usr/share/luci/menu.d/luci-app-crossdesk-server.json'),
		path.join(stage, 'usr/share/luci/menu.d/luci-app-crossdesk-server.json'));
	copy(path.join(LUCI, 'root/usr/share/rpcd/acl.d/luci-app-crossdesk-server.json'),
		path.join(stage, 'usr/share/rpcd/acl.d/luci-app-crossdesk-server.json'));

	for (const lang of ['zh-cn', 'zh-tw']) {
		const lmo = path.join(BUILD, `crossdesk-server.${lang}.lmo`);
		need(lmo);
		copy(lmo, path.join(stage, 'usr/lib/lua/luci/i18n', `crossdesk-server.${lang}.lmo`));
	}

	const postinst = path.join(BUILD, 'luci-postinst');
	fs.writeFileSync(postinst, `#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || rm -f /tmp/luci-indexcache /tmp/luci-modulecache/* 2>/dev/null
exit 0
`);

	const out = path.join(ROOT, 'dist', `luci-app-crossdesk-server_${VERSION}_all.ipk`);

	buildIpk({
		staging: stage,
		out,
		name: 'luci-app-crossdesk-server',
		version: VERSION,
		arch: 'all',
		format: 'tar',
		depends: 'luci-base, crossdesk-server',
		section: 'luci',
		license: 'LGPL-3.0-only',
		description: 'LuCI app for CrossDesk Server: status, service control, ' +
			'all UCI options, log viewer, root CA download and web dashboard link.',
		postinst,
		exec: ['etc/init.d/']
	});

	return out;
}

const server = stageServer();
const luci = stageLuci();
console.log('built:\n  ' + server + '\n  ' + luci);
