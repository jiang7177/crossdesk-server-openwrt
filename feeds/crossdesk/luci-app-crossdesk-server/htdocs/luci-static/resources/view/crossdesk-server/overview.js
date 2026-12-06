'use strict';
'require view';
'require form';
'require fs';
'require poll';
'require uci';
'require ui';

var INIT_CMD	= '/etc/init.d/crossdesk-server';
var STATUS_CMD	= '/usr/libexec/crossdesk-server/status.sh';
var CERT_CMD	= '/usr/libexec/crossdesk-server/cert.sh';
var LOGS_CMD	= '/usr/libexec/crossdesk-server/logs.sh';
var INSTALL_CERT_CMD	= '/usr/libexec/crossdesk-server/install-cert.sh';
var IMPORT_ZIP_CMD	= '/usr/libexec/crossdesk-server/import-cert-zip.sh';
var RESTORE_SELF_CMD	= '/usr/libexec/crossdesk-server/restore-selfsigned.sh';
var SETUP_COTURN_CMD	= '/usr/libexec/crossdesk-server/setup-coturn.sh';
var COTURN_INIT_CMD	= '/etc/init.d/turnserver';
var UPLOAD_URL		= '/cgi-bin/cgi-upload';
var UPLOAD_PATH		= '/tmp/crossdesk-cert.zip';

function run(cmd, args) {
	return fs.exec(cmd, args || []).then(function(res) {
		return res || { code: -1, stdout: '', stderr: '' };
	}).catch(function(err) {
		return { code: -1, stdout: '', stderr: String(err) };
	});
}

function readStatus() {
	return run(STATUS_CMD).then(function(res) {
		if (res.code !== 0 || !res.stdout)
			return null;

		try {
			return JSON.parse(res.stdout);
		}
		catch (e) {
			return null;
		}
	});
}

function formatDuration(seconds) {
	seconds = parseInt(seconds, 10) || 0;

	var days = Math.floor(seconds / 86400),
	    hours = Math.floor((seconds % 86400) / 3600),
	    minutes = Math.floor((seconds % 3600) / 60);

	if (days > 0)
		return '%dd %dh'.format(days, hours);
	if (hours > 0)
		return '%dh %dm'.format(hours, minutes);
	return '%dm'.format(minutes);
}

return view.extend({
	load: function() {
		return uci.load('crossdesk-server');
	},

	render: function() {
		var self = this;

		this.tiles = {};

		this.stateEl = E('span', {}, _('Checking…'));
		this.pidEl = E('span', {}, '-');
		this.portEl = E('span', {}, '-');
		this.certEl = E('span', {}, _('Checking…'));
		this.versionEl = E('span', {}, '-');

		// Rendered as a real link so that the browser does not treat the
		// dashboard as an asynchronous popup.
		this.dashboardLink = E('a', {
			'class': 'cbi-button cbi-button-neutral',
			'href': '#',
			'target': '_blank',
			'rel': 'noreferrer'
		}, _('Open web dashboard'));

		var statusCard = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('Service status')),
			E('div', { 'class': 'cbi-section-node' }, [
				E('div', { 'class': 'cbi-value' }, [
					E('div', { 'class': 'cbi-value-title' }, _('State')),
					E('div', { 'class': 'cbi-value-field' }, [ this.stateEl ])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('div', { 'class': 'cbi-value-title' }, _('PID')),
					E('div', { 'class': 'cbi-value-field' }, [ this.pidEl ])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('div', { 'class': 'cbi-value-title' }, _('Signaling port')),
					E('div', { 'class': 'cbi-value-field' }, [ this.portEl ])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('div', { 'class': 'cbi-value-title' }, _('TLS certificate')),
					E('div', { 'class': 'cbi-value-field' }, [ this.certEl ])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('div', { 'class': 'cbi-value-title' }, _('Version')),
					E('div', { 'class': 'cbi-value-field' }, [ this.versionEl ])
				])
			]),
			E('div', {
				'class': 'cbi-section-node',
				'style': 'display:flex;flex-wrap:wrap;margin:0 -4px;'
			}, [
				this.renderTile('online', _('Online devices')),
				this.renderTile('pc', _('Desktop')),
				this.renderTile('mobile', _('Mobile')),
				this.renderTile('web', _('Web')),
				this.renderTile('sessions', _('Active sessions')),
				this.renderTile('duration', _('Online duration'))
			]),
			E('div', { 'class': 'cbi-page-actions', 'style': 'display:flex;flex-wrap:wrap;gap:6px;' }, [
				E('button', {
					'class': 'cbi-button cbi-button-apply',
					'click': ui.createHandlerFn(this, function() {
						return self.serviceAction('start', _('Start'));
					})
				}, _('Start')),
				E('button', {
					'class': 'cbi-button cbi-button-reset',
					'click': ui.createHandlerFn(this, function() {
						return self.serviceAction('stop', _('Stop'));
					})
				}, _('Stop')),
				E('button', {
					'class': 'cbi-button cbi-button-action',
					'click': ui.createHandlerFn(this, function() {
						return self.serviceAction('restart', _('Restart'));
					})
				}, _('Restart')),
				E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': ui.createHandlerFn(this, function() {
						return self.showLog();
					})
				}, _('Show log')),
				E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': ui.createHandlerFn(this, function() {
						return self.downloadCert();
					})
				}, _('Download root certificate')),
				this.dashboardLink,
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': ui.createHandlerFn(this, function() {
						return self.confirmRegenCert();
					})
				}, _('Regenerate certificate'))
			])
		]);

		this.map = new form.Map('crossdesk-server', _('CrossDesk Server'),
			_('Device registration, presence, WebRTC signaling and short lived TURN credentials for CrossDesk clients. ' +
			  'The integrated web dashboard is served at https://ADDRESS:PORT/admin once an administrator account is configured.'));

		this.renderGeneral(this.map);
		this.renderTurn(this.map);
		this.renderAdmin(this.map);
		this.renderCert(this.map);
		this.renderStorage(this.map);
		this.renderAdvanced(this.map);

		poll.add(function() {
			return self.refresh();
		}, 10);

		return this.map.render().then(function(node) {
			return E('div', {}, [ statusCard, node ]);
		}).then(function(node) {
			return self.autofillSecret().then(function() {
				return self.refresh().then(function() {
					return node;
				});
			});
		});
	},

	renderTile: function(key, label) {
		var value = E('span', { 'style': 'font-size:20px;font-weight:600;' }, '-');

		this.tiles[key] = value;

		return E('div', {
			'style': 'flex:1 1 110px;min-width:105px;margin:4px;padding:8px 10px;' +
			         'border-radius:4px;background:rgba(127,127,127,0.08);text-align:center;'
		}, [
			E('div', { 'style': 'opacity:0.7;font-size:12px;' }, label),
			value
		]);
	},

	renderGeneral: function(map) {
		var s = map.section(form.NamedSection, 'main', 'server', _('General'));
		var o;

		s.anonymous = true;

		o = s.option(form.Flag, 'enabled', _('Start on boot'));
		o.default = '0';
		o.rmempty = false;
		o.description = _('Start CrossDesk Server automatically on boot. The service can always be started manually with the buttons above.');

		o = s.option(form.Value, 'port', _('Signaling port'));
		o.datatype = 'port';
		o.default = '9099';
		o.rmempty = false;
		o.description = _('WSS signaling, the HTTPS status endpoint and the web dashboard share this TCP port.');

		o = s.option(form.Value, 'external_ip', _('Public address'));
		o.datatype = 'host';
		o.placeholder = '203.0.113.10';
		o.description = _('IP address or domain that clients use to reach this server. Used for TURN advertisement and the generated certificate. Leave empty to detect the WAN address at startup.');

		o = s.option(form.Value, 'internal_ip', _('Local address'));
		o.datatype = 'ip4addr';
		o.optional = true;
		o.placeholder = '192.168.1.1';
		o.description = _('Optional address of the interface coturn should bind for relay. Added to the certificate subject alternative names.');
	},

	renderTurn: function(map) {
		var self = this;
		var s = map.section(form.NamedSection, 'main', 'server', _('TURN relay'));
		var o;

		s.anonymous = true;

		this.coturnEl = E('span', {}, _('Checking…'));

		o = s.option(form.Value, 'public_host', _('Public TURN host'));
		o.datatype = 'host';
		o.optional = true;
		o.placeholder = 'turn.example.com';
		o.description = _('Address advertised to clients for TURN. Empty uses the public address.');

		o = s.option(form.Value, 'turn_port', _('TURN port'));
		o.datatype = 'port';
		o.default = '3478';
		o.rmempty = false;

		o = s.option(form.Value, 'turn_min_port', _('Relay port range start'));
		o.datatype = 'port';
		o.default = '50000';
		o.rmempty = false;

		o = s.option(form.Value, 'turn_max_port', _('Relay port range end'));
		o.datatype = 'port';
		o.default = '60000';
		o.rmempty = false;

		o = s.option(form.Value, 'turn_external_ip', _('TURN public IP'));
		o.datatype = 'ip4addr';
		o.optional = true;
		o.placeholder = '203.0.113.10';
		o.description = _('Public IP used by coturn for the relay. Only IPs are accepted; leave empty to derive it from the public address above.');

		o = s.option(form.Value, 'auth_secret', _('TURN shared secret'));
		o.rmempty = false;
		o.placeholder = '64 hex characters';
		o.description = _('Must match the coturn static-auth-secret. A random value is filled in automatically when the field is empty.');
		o.validate = function(section_id, value) {
			if (!value)
				return true;

			return value.length >= 16 || _('Use at least 16 characters');
		};

		// LuCI renders the text field with an id but without a name attribute,
		// so capture the real element while it is being rendered.
		o.renderWidgetWrapper = o.renderWidget;
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var node = this.renderWidgetWrapper(section_id, option_index, cfgvalue),
			    input = null;

			if (node) {
				if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA')
					input = node;
				else if (node.querySelector)
					input = node.querySelector('input, textarea');
			}

			if (input)
				self._secretInput = input;

			return node;
		};

		o = s.option(form.DummyValue, '_secret_actions', _('Secret'));
		o.rawhtml = true;
		o.renderWidget = function() {
			return E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:6px;' }, [
					E('button', {
						'class': 'cbi-button cbi-button-action',
						'click': ui.createHandlerFn(self, function() {
							return self.generateSecret(false);
						})
					}, _('Generate new secret')),
					E('button', {
						'class': 'cbi-button cbi-button-neutral',
						'click': ui.createHandlerFn(self, function() {
							return self.copySecret();
						})
					}, _('Copy secret'))
				]),
				E('div', { 'class': 'cbi-value-description' }, _('Stored in /etc/config/crossdesk-server. Copy it to the coturn static-auth-secret before enabling the relay.'))
			]);
		};

		o = s.option(form.DummyValue, '_coturn_state', _('coturn'));
		o.rawhtml = true;
		o.renderWidget = function() {
			return E('div', { 'class': 'cbi-value-field' }, [
				self.coturnEl,
				E('div', { 'style': 'margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;' }, [
					E('button', {
						'class': 'cbi-button cbi-button-action',
						'click': ui.createHandlerFn(self, function() {
							return self.setupCoturn();
						})
					}, _('Configure and enable coturn')),
					E('button', {
						'class': 'cbi-button cbi-button-neutral',
						'click': ui.createHandlerFn(self, function() {
							return self.restartCoturn();
						})
					}, _('Restart coturn'))
				]),
				E('div', { 'class': 'cbi-value-description' }, _('Writes the TURN settings above into /etc/turnserver.conf, enables the service at boot and starts it. Requires the coturn package.'))
			]);
		};

		o = s.option(form.Value, 'turn_credential_ttl', _('TURN credential lifetime'));
		o.datatype = 'range(60,86400)';
		o.default = '3600';
		o.rmempty = false;
		o.description = _('Lifetime in seconds of the credentials handed to clients.');

		o = s.option(form.TextValue, 'ice_servers', _('Custom ICE servers'));
		o.rows = 3;
		o.wrap = 'soft';
		o.placeholder = '[{"urls":["stun:203.0.113.10:3478"]}]';
		o.description = _('Optional JSON array replacing the generated STUN/TURN list. Leave empty to advertise the defaults built from the settings above.');
		o.validate = function(section_id, value) {
			if (!value)
				return true;

			try {
				var parsed = JSON.parse(value);
				return Array.isArray(parsed) || _('Expected a JSON array');
			}
			catch (e) {
				return _('Invalid JSON');
			}
		};
	},

	renderAdmin: function(map) {
		var s = map.section(form.NamedSection, 'main', 'server', _('Web dashboard'));
		var o;

		s.anonymous = true;

		o = s.option(form.Value, 'admin_username', _('Administrator'));
		o.optional = true;
		o.description = _('Leave empty to disable the web dashboard.');

		o = s.option(form.Value, 'admin_password', _('Password'));
		o.password = true;
		o.optional = true;
		o.description = _('Stored in /etc/config/crossdesk-server. Changing it takes effect after a restart.');

		o = s.option(form.Value, 'admin_session_hours', _('Admin session lifetime'));
		o.datatype = 'range(1,168)';
		o.default = '8';
		o.rmempty = false;
		o.description = _('Lifetime of newly issued admin sessions, in hours (1-168).');

		o = s.option(form.Value, 'admin_port', _('Admin dashboard port'));
		o.datatype = 'port';
		o.optional = true;
		o.placeholder = '9100';
		o.description = _('Leave empty to serve the dashboard on the signaling port. A separate port starts an independent HTTPS listener that you have to open in the firewall yourself.');

		o = s.option(form.Value, 'admin_bind', _('Admin bind address'));
		o.datatype = 'ip4addr';
		o.optional = true;
		o.placeholder = '127.0.0.1';
		o.description = _('Only used together with a separate admin port. 127.0.0.1 keeps the listener reachable from the router itself only.');
	},

	renderCert: function(map) {
		var self = this;
		var fileInput = E('input', { 'type': 'file', 'accept': '.zip', 'style': 'display: none' });

		fileInput.addEventListener('change', function() {
			var file = fileInput.files && fileInput.files[0];

			if (!file)
				return;

			self.uploadCertZip(file).then(function() {
				fileInput.value = '';
			});
		});

		var s = map.section(form.NamedSection, 'main', 'server', _('Certificate'));
		var o;

		s.anonymous = true;

		o = s.option(form.Value, 'cert_path', _('Leaf certificate'));
		o.placeholder = '/tmp/example.com.crt';
		o.optional = true;
		o.description = _('Path on the router to the PEM certificate that matches the private key.');

		o = s.option(form.Value, 'key_path', _('Private key'));
		o.placeholder = '/tmp/example.com.key';
		o.optional = true;

		o = s.option(form.Value, 'chain_path', _('Intermediate chain'));
		o.placeholder = '/tmp/example.com_issuerCertificate.crt';
		o.optional = true;
		o.description = _('Optional. Leave empty when the leaf file already contains the full chain.');

		o = s.option(form.DummyValue, '_cert_actions', _('Actions'));
		o.rawhtml = true;
		o.renderWidget = function() {
			return E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:6px;' }, [
					E('button', {
						'class': 'cbi-button cbi-button-action',
						'click': ui.createHandlerFn(self, function() {
							return self.importCertPaths();
						})
					}, _('Import from paths')),
					E('button', {
						'class': 'cbi-button cbi-button-apply',
						'click': ui.createHandlerFn(self, function() {
							fileInput.click();
						})
					}, _('Upload .zip and import')),
					E('button', {
						'class': 'cbi-button cbi-button-reset',
						'click': ui.createHandlerFn(self, function() {
							return self.restoreSelfSigned();
						})
					}, _('Restore self-signed'))
				]),
				fileInput,
				E('div', { 'class': 'cbi-value-description' }, _('The archive may contain .crt/.pem/.key files in any structure; the leaf certificate and the chain are detected automatically.'))
			]);
		};
	},

	runCertCommand: function(cmd, args, label) {
		var self = this;

		return run(cmd, args).then(function(res) {
			var out = ((res.stdout || '') + (res.stderr || '')).trim(),
			    body = out || _('(no output)');

			ui.showModal(label, [
				E('pre', {
					'style': 'max-height:50vh;overflow:auto;white-space:pre-wrap;word-break:break-all;' +
					         'font-size:12px;background:rgba(127,127,127,0.08);padding:8px;border-radius:4px;'
				}, body),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, _('Close'))
				])
			]);

			return self.refresh();
		});
	},

	importCertPaths: function() {
		var cert = uci.get('crossdesk-server', 'main', 'cert_path'),
		    key = uci.get('crossdesk-server', 'main', 'key_path'),
		    chain = uci.get('crossdesk-server', 'main', 'chain_path');

		if (!cert || !key) {
			ui.addNotification(null, E('p', {}, _('Fill in at least the leaf certificate and private key paths, then save.')), 'warning');
			return Promise.resolve();
		}

		var args = [ '--cert', cert, '--key', key ];

		if (chain)
			args.push('--chain', chain);

		return this.runCertCommand(INSTALL_CERT_CMD, args, _('Certificate import'));
	},

	uploadCertZip: function(file) {
		var self = this,
		    data = new FormData();

		data.append('sessionid', L.env.sessionid);
		data.append('filename', UPLOAD_PATH);
		data.append('filedata', file);

		return fetch(UPLOAD_URL, {
			method: 'POST',
			body: data,
			credentials: 'same-origin'
		}).then(function(res) {
			return res.json().catch(function() { return {}; });
		}).then(function(reply) {
			if (reply && reply.failure)
				throw new Error(reply.message || _('Upload failed'));

			return self.runCertCommand(IMPORT_ZIP_CMD, [ UPLOAD_PATH ], _('Certificate import'));
		}).catch(function(err) {
			ui.addNotification(null, E('p', {}, String(err)), 'danger');
		});
	},

	restoreSelfSigned: function() {
		var self = this;

		ui.showModal(_('Restore self-signed certificate'), [
			E('p', {}, _('The imported certificate is removed and a self-signed one is generated on the next service start.')),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, _('Cancel')),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': ui.createHandlerFn(self, function() {
						ui.hideModal();
						return self.runCertCommand(RESTORE_SELF_CMD, [], _('Restore self-signed certificate'));
					})
				}, _('Restore'))
			])
		]);
	},

	secretField: function() {
		if (this._secretInput && document.body.contains(this._secretInput))
			return this._secretInput;

		return document.querySelector('[data-name="auth_secret"] input') ||
		       document.querySelector('[data-name="auth_secret"] textarea') ||
		       document.querySelector('input[id*="auth_secret"]') ||
		       document.querySelector('textarea[id*="auth_secret"]');
	},

	randomHex: function(bytes) {
		var buf = new Uint8Array(bytes || 32),
		    crypto = window.crypto || window.msCrypto;

		if (crypto && crypto.getRandomValues)
			crypto.getRandomValues(buf);
		else
			for (var i = 0; i < buf.length; i++)
				buf[i] = Math.floor(Math.random() * 256);

		return Array.prototype.map.call(buf, function(b) {
			return ('0' + b.toString(16)).slice(-2);
		}).join('');
	},

	generateSecret: function(silent) {
		var el = this.secretField();

		if (!el) {
			ui.addNotification(null, E('p', {}, _('Secret field not found, reload the page.')), 'warning');
			return Promise.resolve();
		}

		el.value = this.randomHex(32);
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));

		if (!silent)
			ui.addNotification(null, E('p', {}, _('New TURN secret generated. Save the configuration and update coturn.')), 'info');

		return Promise.resolve();
	},

	autofillSecret: function() {
		var el = this.secretField();

		if (el && !el.value)
			return this.generateSecret(true);

		return Promise.resolve();
	},

	copySecret: function() {
		var el = this.secretField(),
		    value = el ? el.value : '';

		if (!value) {
			ui.addNotification(null, E('p', {}, _('The TURN secret is empty, generate one first.')), 'warning');
			return Promise.resolve();
		}

		var done = function() {
			ui.addNotification(null, E('p', {}, _('Secret copied to the clipboard.')), 'info');
		};

		if (navigator.clipboard && navigator.clipboard.writeText) {
			return navigator.clipboard.writeText(value).then(done).catch(function() {
				ui.addNotification(null, E('p', {}, _('Copy failed, select the field manually.')), 'warning');
			});
		}

		el.focus();
		el.select();

		try {
			document.execCommand('copy');
			done();
		}
		catch (e) {
			ui.addNotification(null, E('p', {}, _('Copy failed, select the field manually.')), 'warning');
		}

		return Promise.resolve();
	},

	setupCoturn: function() {
		var self = this;

		return run(SETUP_COTURN_CMD).then(function(res) {
			var out = ((res.stdout || '') + (res.stderr || '')).trim() || _('(no output)');

			ui.showModal(_('coturn setup'), [
				E('pre', {
					'style': 'max-height:50vh;overflow:auto;white-space:pre-wrap;word-break:break-all;' +
					         'font-size:12px;background:rgba(127,127,127,0.08);padding:8px;border-radius:4px;'
				}, out),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, _('Close'))
				])
			]);

			return self.refresh();
		});
	},

	restartCoturn: function() {
		var self = this;

		return run(COTURN_INIT_CMD, [ 'restart' ]).then(function(res) {
			if (res.code !== 0)
				ui.addNotification(null, E('p', {}, _('coturn restart failed: %s').format(res.stderr || res.stdout || res.code)), 'danger');
			else
				ui.addNotification(null, E('p', {}, _('coturn restarted.')), 'info');

			return self.refresh();
		});
	},

	renderStorage: function(map) {
		var s = map.section(form.NamedSection, 'main', 'server', _('Storage and logs'));
		var o;

		s.anonymous = true;

		o = s.option(form.Value, 'data_dir', _('Data directory'));
		o.default = '/etc/crossdesk';
		o.rmempty = false;
		o.description = _('Persistent directory for the database and certificates. Point it to external storage when flash space or wear is a concern.');

		o = s.option(form.Value, 'log_dir', _('Log directory'));
		o.optional = true;
		o.placeholder = '/tmp/log/crossdesk';
		o.description = _('Leave empty to keep the upstream default /var/log/crossdesk on tmpfs, or point it to persistent storage.');

		o = s.option(form.Flag, 'auto_cert', _('Generate certificate'));
		o.default = '1';
		o.rmempty = false;
		o.description = _('Create a self-signed root CA and server certificate on start when none exist.');

		o = s.option(form.Value, 'log_retention_days', _('Log retention'));
		o.datatype = 'range(1,3650)';
		o.default = '185';
		o.rmempty = false;

		o = s.option(form.Value, 'offline_retention_days', _('Offline device retention'));
		o.datatype = 'range(1,3650)';
		o.default = '180';
		o.rmempty = false;
	},

	renderAdvanced: function(map) {
		var s = map.section(form.NamedSection, 'main', 'server', _('Advanced'));
		var o;

		s.anonymous = true;

		o = s.option(form.Value, 'max_connections', _('Maximum connections'));
		o.datatype = 'uinteger';
		o.default = '8192';
		o.rmempty = false;

		o = s.option(form.Value, 'max_handshakes', _('Maximum concurrent handshakes'));
		o.datatype = 'uinteger';
		o.default = '128';
		o.rmempty = false;

		o = s.option(form.Value, 'auth_workers', _('Authentication workers'));
		o.datatype = 'range(1,64)';
		o.default = '2';
		o.rmempty = false;

		o = s.option(form.Value, 'max_nofile', _('File descriptor limit'));
		o.datatype = 'uinteger';
		o.default = '32768';
		o.rmempty = false;
		o.description = _('Raised with prlimit by procd. The effective limit is capped by the kernel.');

		o = s.option(form.Flag, 'open_firewall', _('Open firewall ports'));
		o.default = '0';
		o.rmempty = false;
		o.description = _('Create WAN ACCEPT rules for the signaling port, the TURN port and the relay range. Disable when the ports are exposed differently.');

		o = s.option(form.Value, 'risk_source_failures', _('Source failures before cooldown'));
		o.datatype = 'uinteger';
		o.default = '20';
		o.rmempty = false;
		o.description = _('Failed device password attempts from one source before a cooldown starts.');

		o = s.option(form.Value, 'risk_pair_failures', _('Device pair failures before cooldown'));
		o.datatype = 'uinteger';
		o.default = '5';
		o.rmempty = false;

		o = s.option(form.Value, 'risk_initial_cooldown', _('Initial cooldown (seconds)'));
		o.datatype = 'uinteger';
		o.default = '60';
		o.rmempty = false;

		o = s.option(form.Value, 'risk_max_cooldown', _('Maximum cooldown (seconds)'));
		o.datatype = 'uinteger';
		o.default = '14400';
		o.rmempty = false;
	},

	refresh: function() {
		var self = this;

		return readStatus().then(function(status) {
			self.applyStatus(status);
		});
	},

	applyStatus: function(status) {
		if (!status) {
			this.stateEl.textContent = _('Unknown');
			this.stateEl.style.color = '';
			this.portEl.textContent = '-';
			this.pidEl.textContent = '-';
			this.certEl.textContent = _('Unknown');
			this.versionEl.textContent = '-';

			Object.keys(this.tiles).forEach(function(key) {
				this.tiles[key].textContent = '-';
			}, this);

			return;
		}

		this.stateEl.textContent = status.running ? _('Running') : _('Stopped');
		this.stateEl.style.color = status.running ? '#2e7d32' : '#c62828';
		this.stateEl.style.fontWeight = '600';

		this.portEl.textContent = status.port || '-';
		this.pidEl.textContent = status.pid ? String(status.pid) : '-';
		this.versionEl.textContent = status.version || '-';

		this.certEl.textContent = status.certs ? _('Present') : _('Missing');
		this.certEl.style.color = status.certs ? '#2e7d32' : '#c62828';

		var address = status.address || window.location.hostname,
		    adminPort = status.admin_port || status.port || '9099';

		this.dashboardLink.href = 'https://%s:%s/admin'.format(address, adminPort);

		var stats = status.stats || {};

		this.tiles.online.textContent   = (stats.online_device_count != null) ? String(stats.online_device_count) : '-';
		this.tiles.pc.textContent       = (stats.online_pc_client_count != null) ? String(stats.online_pc_client_count) : '-';
		this.tiles.mobile.textContent   = (stats.online_mobile_client_count != null) ? String(stats.online_mobile_client_count) : '-';
		this.tiles.web.textContent      = (stats.online_web_client_count != null) ? String(stats.online_web_client_count) : '-';
		this.tiles.sessions.textContent = (stats.active_connection_count != null) ? String(stats.active_connection_count) : '-';
		this.tiles.duration.textContent = (stats.online_duration_seconds != null) ? formatDuration(stats.online_duration_seconds) : '-';

		if (this.coturnEl) {
			var ct = status.coturn || {};

			if (ct.installed !== true) {
				this.coturnEl.textContent = _('coturn is not installed');
				this.coturnEl.style.color = '#c62828';
			}
			else if (ct.listening === true) {
				this.coturnEl.textContent = _('coturn is running on port %s').format(ct.port);
				this.coturnEl.style.color = '#2e7d32';
			}
			else {
				this.coturnEl.textContent = _('coturn is installed but not running');
				this.coturnEl.style.color = '#ef6c00';
			}
		}
	},

	serviceAction: function(action, label) {
		var self = this;

		return run(INIT_CMD, [ action ]).then(function(res) {
			if (res.code !== 0)
				ui.addNotification(null, E('p', {}, _('Failed to %s the service: %s').format(label, res.stderr || res.stdout || res.code)), 'danger');
			else
				ui.addNotification(null, E('p', {}, _('%s completed.').format(label)), 'info');

			return self.refresh();
		});
	},

	showLog: function() {
		return run(LOGS_CMD).then(function(res) {
			var text = (res.stdout || '').trim() || res.stderr || _('(no output)');

			ui.showModal(_('CrossDesk Server log'), [
				E('pre', {
					'style': 'max-height:60vh;overflow:auto;white-space:pre-wrap;word-break:break-all;' +
					         'font-size:12px;background:rgba(127,127,127,0.08);padding:8px;border-radius:4px;'
				}, text),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, _('Close'))
				])
			]);
		});
	},

	downloadCert: function() {
		return run(CERT_CMD).then(function(res) {
			if (res.code !== 0 || !res.stdout) {
				ui.addNotification(null, E('p', {}, _('Root certificate not available yet, start the service first.')), 'warning');
				return;
			}

			var blob = new Blob([ res.stdout ], { type: 'application/x-x509-ca-cert' }),
			    url = URL.createObjectURL(blob),
			    link = E('a', { 'href': url, 'download': 'crossdesk-server-root.crt' });

			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);

			window.setTimeout(function() { URL.revokeObjectURL(url); }, 2000);
		});
	},

	confirmRegenCert: function() {
		var self = this;

		ui.showModal(_('Regenerate certificate'), [
			E('p', {}, _('A new root CA and server certificate will be created and the service is restarted. ' +
			              'Every client has to trust the new root certificate afterwards, existing connections are dropped.')),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, _('Cancel')),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': ui.createHandlerFn(self, function() {
						ui.hideModal();
						return self.serviceAction('regen_cert', _('Certificate regeneration'));
					})
				}, _('Regenerate'))
			])
		]);
	},

	handleSaveApply: function(ev, mode) {
		var self = this;

		return this.super('handleSaveApply', [ ev, mode ]).then(function() {
			var enabled = uci.get('crossdesk-server', 'main', 'enabled');

			return run(INIT_CMD, [ enabled === '1' ? 'restart' : 'stop' ]);
		}).then(function(res) {
			if (res.code !== 0)
				ui.addNotification(null, E('p', {}, _('Configuration saved, but applying it to the service failed: %s').format(res.stderr || res.stdout || res.code)), 'danger');
			else
				ui.addNotification(null, E('p', {}, _('Configuration saved and applied.')), 'info');

			return self.refresh();
		});
	}
});
