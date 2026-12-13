'use strict';
'require view';
'require rpc';
'require poll';
'require uci';
'require dom';

// Information only: every action (clock sync, firmware update, SNR target,
// DSL restart, reboot) is on Network > HG633 Modem.
var callStatus = rpc.declare({ object: 'luci.hg633', method: 'status' });
var callEvents = rpc.declare({ object: 'luci.hg633', method: 'events' });
var callUpdateStatus = rpc.declare({ object: 'luci.hg633', method: 'update_status' });

// API 2 (HG633 r36): events and firmware updates through this router.
function api2(s) { return s && !s.error && +s.api >= 2; }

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


function releaseName(r) {
	var m = String(r || '').match(/-r(\d+)(-|$)/);
	return m ? 'r' + m[1] : (r || '-');
}


function updateLine(u) {
	var c = (u && u.check) || {}, j = (u && u.job) || {};
	var link = E('a', { 'href': L.url('admin/network/hg633') }, _('Network > HG633 Modem'));
	if (u && u.running)
		return E('p', {}, [E('strong', {}, _('A firmware update is running.')), ' ', link]);
	if (j.state === 'FAILED')
		return E('p', {}, [_('Update failed: %s').format(T(j.error)), ' ', link]);
	if (c.state === 'AVAILABLE')
		return E('p', {}, [E('strong', {}, _('HG633 firmware %s is available').format(releaseName(c.release))),
			' (' + _('installed: %s').format(releaseName(c.installed)) + '). ', _('Install it under'), ' ', link, '.']);
	if (c.state === 'CURRENT')
		return E('p', {}, _('The modem firmware is up to date (%s).').format(releaseName(c.installed)));
	return null;
}

function eventsBox(ev) {
	var lines = arr(ev && ev.lines).slice().reverse().slice(0, 50);
	if (!lines.length) return E('div');
	return E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, _('WAN/DSL events')),
		E('div', { 'class': 'cbi-value-description' }, _('Kept by the modem across reboots, newest first.')),
		E('pre', { 'style': 'white-space: pre-wrap; max-height: 24em; overflow: auto' }, lines.join('\n'))
	]);
}

// Row labels and values come from the modem in English; known ones are
// listed in the translation catalog (see po/templates/hg633.pot).
// Lua encodes an empty table as {}: treat anything that is not an array as empty.

return view.extend({
	fetch: function() {
		return callStatus().then(function(s) {
			return Promise.all([s, api2(s) ? callUpdateStatus().catch(function() { return null; }) : null,
				api2(s) ? callEvents().catch(function() { return null; }) : null]);
		});
	},

	load: function() {
		return Promise.all([this.fetch(), uci.load('hg633')]);
	},

	renderBody: function(d) {
		var s = d[0], u = d[1], ev = d[2];
		if (!s || s.error)
			return E('div', { 'class': 'alert-message warning' }, [
				E('p', {}, (s && s.error) ? T(s.error) : _('No answer from the modem')),
				E('p', {}, E('a', { 'href': L.url('admin/network/hg633') }, _('Open the HG633 settings')))
			]);
		var parts = [E('div', { 'class': 'cbi-section' }, [E('h3', {}, _('Modem')), summary(s), updateLine(u) || ''])];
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
