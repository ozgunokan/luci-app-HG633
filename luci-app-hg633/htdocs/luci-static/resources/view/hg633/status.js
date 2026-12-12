'use strict';
'require view';
'require rpc';
'require poll';
'require uci';
'require ui';
'require dom';

var callStatus = rpc.declare({ object: 'luci.hg633', method: 'status' });
var callSync = rpc.declare({ object: 'luci.hg633', method: 'sync' });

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
	load: function() {
		return Promise.all([callStatus(), uci.load('hg633')]);
	},

	renderBody: function(s) {
		if (!s || s.error)
			return E('div', { 'class': 'alert-message warning' }, [
				E('p', {}, (s && s.error) ? T(s.error) : _('No answer from the modem')),
				E('p', {}, E('a', { 'href': L.url('admin/network/hg633') }, _('Open the HG633 settings')))
			]);
		var parts = [E('div', { 'class': 'cbi-section' }, [E('h3', {}, _('Modem')), summary(s)])];
		if (s.dsl_state)
			parts.push(E('p', {}, [E('strong', {}, _('DSL line state') + ': '), T(s.dsl_state)]));
		// Without a DSL driver some groups come back with no rows: skip them.
		arr(s.dsl_groups).forEach(function(g) { if (arr(g.rows).length) parts.push(group(g)); });
		return E('div', {}, parts);
	},

	render: function(data) {
		var addr = uci.get('hg633', 'main', 'address') || '192.168.50.1';
		var body = E('div', { 'id': 'hg633-body' }, this.renderBody(data[0]));
		var self = this;
		poll.add(function() {
			return callStatus().then(function(s) { dom.content(body, self.renderBody(s)); });
		}, 15);
		return E('div', {}, [
			E('h2', {}, _('HG633 Modem')),
			E('div', { 'class': 'cbi-map-descr' }, [
				_('Status of the Huawei HG633 in front of this router.') + ' ',
				E('a', { 'href': 'http://' + addr + '/', 'target': '_blank', 'rel': 'noopener' }, _('Open the modem interface'))
			]),
			E('div', { 'class': 'right' }, E('button', {
				'class': 'cbi-button cbi-button-action',
				'click': ui.createHandlerFn(this, function() {
					return callSync().then(function(r) {
						ui.addNotification(null, E('p', {}, r && r.error ? T(r.error) :
							r && r.set ? _('Modem clock set from this router.') :
							r && r.reason === 'ntp' ? _('The modem clock is synchronized by NTP.') : _('The modem clock is already correct.')), r && r.error ? 'warning' : 'info');
					});
				})
			}, _('Sync modem clock now'))),
			body
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
