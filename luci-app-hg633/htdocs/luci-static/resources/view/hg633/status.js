'use strict';
'require view';
'require rpc';
'require poll';
'require uci';
'require ui';
'require dom';

var callStatus = rpc.declare({ object: 'luci.hg633', method: 'status' });
var callSync = rpc.declare({ object: 'luci.hg633', method: 'sync' });
var callEvents = rpc.declare({ object: 'luci.hg633', method: 'events' });
var callReboot = rpc.declare({ object: 'luci.hg633', method: 'reboot' });
var callDslReset = rpc.declare({ object: 'luci.hg633', method: 'dslreset' });
var callUpdateStatus = rpc.declare({ object: 'luci.hg633', method: 'update_status' });
var callUpdateCheck = rpc.declare({ object: 'luci.hg633', method: 'update_check' });
var callUpdateInstall = rpc.declare({ object: 'luci.hg633', method: 'update_install' });

// API 2 (HG633 r36): SNR, events, reboot, DSL restart, updates through this router.
function api2(s) { return s && !s.error && +s.api >= 2; }

function notify(r, ok) {
	ui.addNotification(null, E('p', {}, r && r.error ? T(r.error) : ok), r && r.error ? 'warning' : 'info');
}

function confirmAction(title, text, label, fn) {
	ui.showModal(title, [
		E('p', {}, text),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ',
			E('button', { 'class': 'btn cbi-button-negative', 'click': function() {
				ui.hideModal();
				return fn();
			} }, label)
		])
	]);
}

function releaseName(r) {
	var m = String(r || '').match(/-r(\d+)(-|$)/);
	return m ? 'r' + m[1] : (r || '-');
}

function updateBox(u, s) {
	var c = (u && u.check) || {}, j = (u && u.job) || {};
	var lines = [], buttons = [];
	var jobStates = {
		STARTING: _('Starting the update…'), CHECKING: _('Checking the update channel…'),
		DOWNLOADING: _('Downloading %s from GitHub…'), SENDING: _('The modem is fetching and verifying %s…'),
		INSTALLING: _('The modem is installing %s and restarts; this takes a few minutes. Do not unplug it.'),
		DONE: _('The modem now runs %s.'), FAILED: _('Update failed: %s')
	};
	if (u && u.running) {
		lines.push(E('p', {}, [E('em', { 'class': 'spinning' }, jobStates[j.state] ? jobStates[j.state].format(releaseName(j.release)) : j.state)]));
	}
	else {
		if (j.state === 'DONE' || j.state === 'FAILED')
			lines.push(E('p', {}, j.state === 'FAILED' ? jobStates.FAILED.format(T(j.error)) : jobStates.DONE.format(releaseName(j.release))));
		if (c.state === 'AVAILABLE') {
			lines.push(E('p', {}, [E('strong', {}, _('HG633 firmware %s is available').format(releaseName(c.release))),
				' (' + _('installed: %s').format(releaseName(c.installed)) + ')']));
			if (c.summary) lines.push(E('p', {}, c.summary));
			buttons.push(E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(null, function() {
				confirmAction(_('Install HG633 firmware %s').format(releaseName(c.release)),
					_('This router downloads the update from GitHub and passes it to the modem, which verifies its signature and installs it. The modem restarts: the Internet connection is down for a few minutes.'),
					_('Install update'), function() { return callUpdateInstall().then(function(r) { if (r && r.error) notify(r); }); });
			}) }, _('Install update')));
		}
		else if (c.state === 'CURRENT')
			lines.push(E('p', {}, _('The modem firmware is up to date (%s).').format(releaseName(c.installed))));
		else if (c.state)
			lines.push(E('p', {}, T(c.error || c.state)));
		else
			lines.push(E('p', {}, _('Not checked yet.')));
		if (c.notes) buttons.push(E('a', { 'class': 'btn', 'href': c.notes, 'target': '_blank', 'rel': 'noopener' }, _('Release notes')));
		buttons.push(E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(null, function() {
			return callUpdateCheck().then(function(r) { if (r && r.state === 'ERROR') notify(r); });
		}) }, _('Check now')));
	}
	if (c.checked) lines.push(E('p', {}, E('small', {}, _('Last check: %s').format(new Date(c.checked * 1000).toLocaleString()))));
	return E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, _('Firmware update')),
		E('div', {}, lines),
		E('div', { 'class': 'right' }, buttons)
	]);
}

function eventsBox(ev) {
	var lines = arr(ev && ev.lines).slice().reverse().slice(0, 50);
	if (!lines.length) return E('div');
	return E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, _('WAN/DSL events')),
		E('div', { 'class': 'cbi-section-descr' }, _('Kept by the modem across reboots, newest first.')),
		E('pre', { 'style': 'white-space: pre-wrap; max-height: 24em; overflow: auto' }, lines.join('\n'))
	]);
}

// Row labels and values come from the modem in English; known ones are
// listed in the translation catalog (see po/templates/hg633.pot).
// Lua encodes an empty table as {}: treat anything that is not an array as empty.
function arr(x) { return Array.isArray(x) ? x : []; }

var T = function(s) { return (s != null && s !== '') ? _(String(s)) : '-'; };

function uptime(s) {
	s = +s || 0;
	var d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
	return (d ? d + _('d') + ' ' : '') + h + _('h') + ' ' + m + _('m');
}

function wanState(w) {
	var map = {
		BRIDGED: _('DSL bridge active'), CONNECTED: _('Connected'), CONNECTING: _('Connecting'),
		WAITING_FOR_DSL: _('Waiting for DSL'), STOPPED: _('Stopped'), BOUND: _('Connected'), STATIC: _('Connected')
	};
	return map[w && w.state] || (w && w.state) || '-';
}

function row(label, value) {
	return E('tr', { 'class': 'tr' }, [
		E('td', { 'class': 'td left', 'width': '33%' }, label),
		E('td', { 'class': 'td left' }, value)
	]);
}

function summary(s) {
	var w = s.wan || {}, c = s.clock || {};
	var clock = c.ntp ? _('Synchronized by NTP') : c.set ? _('Set by the companion or a browser') : _('Not synchronized');
	return E('table', { 'class': 'table' }, [
		row(_('Firmware'), s.release || '-'),
		row(_('Host name'), s.hostname || '-'),
		row(_('Uptime'), uptime(s.uptime)),
		row(_('Modem time'), s.epoch ? new Date(s.epoch * 1000).toLocaleString() : '-'),
		row(_('Clock'), clock),
		row(_('WAN'), wanState(w) + (w.protocol ? ' (' + (w.protocol === 'bridge' ? _('DSL bridge') : w.protocol.toUpperCase()) + ')' : '')),
		row(_('DSL VLAN'), w.vlan || '-'),
		row(_('Management VLAN'), w.bridge_mgmt === '1' ? (_('On') + ', VLAN ' + w.bridge_mgmt_vid) : _('Off')),
		row(_('SNR target'), s.snr_target === '0' ? _('Auto') : (s.snr_target ? s.snr_target + ' dB' : '-'))
	]);
}

function group(g) {
	var two = arr(g.rows).some(function(r) { return r.down !== undefined || r.up !== undefined; });
	var rows = [E('tr', { 'class': 'tr table-titles' }, two ? [
		E('th', { 'class': 'th' }, ''),
		E('th', { 'class': 'th' }, _('Downstream')),
		E('th', { 'class': 'th' }, _('Upstream'))
	] : [
		E('th', { 'class': 'th' }, ''),
		E('th', { 'class': 'th' }, _('Value'))
	])];
	arr(g.rows).forEach(function(r) {
		var unit = r.unit ? ' ' + T(r.unit) : '';
		var both = r.down !== undefined || r.up !== undefined;
		var v = function(x) { return (x === undefined || x === 'Unavailable') ? T('Unavailable') : x + unit; };
		rows.push(E('tr', { 'class': 'tr' }, both ? [
			E('td', { 'class': 'td left' }, T(r.label)),
			E('td', { 'class': 'td left' }, v(r.down)),
			E('td', { 'class': 'td left' }, v(r.up))
		] : [
			E('td', { 'class': 'td left' }, T(r.label)),
			E('td', { 'class': 'td left', 'colspan': two ? 2 : 1 }, v(r.value))
		]));
	});
	return E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, T(g.title)),
		E('table', { 'class': 'table' }, rows)
	]);
}

return view.extend({
	fetch: function() {
		return callStatus().then(function(s) {
			// The update job lives on this router: keep showing it while the modem restarts.
			return Promise.all([s, callUpdateStatus().catch(function() { return null; }),
				api2(s) ? callEvents().catch(function() { return null; }) : null]);
		});
	},

	load: function() {
		return Promise.all([this.fetch(), uci.load('hg633')]);
	},

	actions: function(s) {
		var b = [E('button', {
			'class': 'cbi-button cbi-button-action',
			'click': ui.createHandlerFn(this, function() {
				return callSync().then(function(r) {
					notify(r, r && r.set ? _('Modem clock set from this router.') :
						r && r.reason === 'ntp' ? _('The modem clock is synchronized by NTP.') : _('The modem clock is already correct.'));
				});
			})
		}, _('Sync modem clock now'))];
		if (api2(s)) {
			if (s.wan && s.wan.uplink === 'dsl')
				b.push(' ', E('button', { 'class': 'cbi-button cbi-button-reset', 'click': ui.createHandlerFn(this, function() {
					confirmAction(_('Restart the DSL line'), _('The modem resynchronizes the DSL line. The Internet connection is down for about a minute.'),
						_('Restart DSL line'), function() { return callDslReset().then(function(r) { notify(r, _('The DSL line is resynchronizing.')); }); });
				}) }, _('Restart DSL line')));
			b.push(' ', E('button', { 'class': 'cbi-button cbi-button-negative', 'click': ui.createHandlerFn(this, function() {
				confirmAction(_('Reboot the modem'), _('The modem restarts. The Internet connection is down for about two minutes.'),
					_('Reboot modem'), function() { return callReboot().then(function(r) { notify(r, _('The modem is restarting.')); }); });
			}) }, _('Reboot modem')));
		}
		return E('div', { 'class': 'right' }, b);
	},

	renderBody: function(d) {
		var s = d[0], u = d[1], ev = d[2];
		if (!s || s.error)
			return E('div', {}, [
				(u && u.running) ? updateBox(u, s) : '',
				E('div', { 'class': 'alert-message warning' }, [
					E('p', {}, (s && s.error) ? T(s.error) : _('No answer from the modem')),
					E('p', {}, E('a', { 'href': L.url('admin/network/hg633') }, _('Open the HG633 settings')))
				])
			]);
		var parts = [this.actions(s), E('div', { 'class': 'cbi-section' }, [E('h3', {}, _('Modem')), summary(s)])];
		if (api2(s))
			parts.push(updateBox(u, s));
		else
			parts.push(E('p', { 'class': 'cbi-section-descr' }, _('Firmware updates, SNR target, DSL restart and reboot from this router need HG633 firmware r36 or later on the modem.')));
		if (s.dsl_state)
			parts.push(E('p', {}, [E('strong', {}, _('DSL line state') + ': '), T(s.dsl_state)]));
		// Without a DSL driver some groups come back with no rows: skip them.
		arr(s.dsl_groups).forEach(function(g) { if (arr(g.rows).length) parts.push(group(g)); });
		parts.push(eventsBox(ev));
		return E('div', {}, parts);
	},

	render: function(data) {
		var addr = uci.get('hg633', 'main', 'address') || '192.168.50.1';
		var body = E('div', { 'id': 'hg633-body' }, this.renderBody(data[0]));
		var self = this;
		poll.add(function() {
			return self.fetch().then(function(d) { dom.content(body, self.renderBody(d)); });
		}, 15);
		return E('div', {}, [
			E('h2', {}, _('HG633 Modem')),
			E('div', { 'class': 'cbi-map-descr' }, [
				_('Status of the Huawei HG633 in front of this router.') + ' ',
				E('a', { 'href': 'http://' + addr + '/', 'target': '_blank', 'rel': 'noopener' }, _('Open the modem interface'))
			]),
			body
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
