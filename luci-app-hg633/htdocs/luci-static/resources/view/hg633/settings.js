'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require rpc';
'require poll';
'require dom';

var callStatus = rpc.declare({ object: 'luci.hg633', method: 'status' });
var callSync = rpc.declare({ object: 'luci.hg633', method: 'sync' });
var callSnrStatus = rpc.declare({ object: 'luci.hg633', method: 'snr_status' });
var callSnrSet = rpc.declare({ object: 'luci.hg633', method: 'snr_set', params: [ 'target' ] });
var callReboot = rpc.declare({ object: 'luci.hg633', method: 'reboot' });
var callDslReset = rpc.declare({ object: 'luci.hg633', method: 'dslreset' });
var callUpdateStatus = rpc.declare({ object: 'luci.hg633', method: 'update_status' });
var callUpdateCheck = rpc.declare({ object: 'luci.hg633', method: 'update_check' });
var callUpdateInstall = rpc.declare({ object: 'luci.hg633', method: 'update_install' });

function notify(r, ok) {
	ui.addNotification(null, E('p', {}, r && r.error ? _(r.error) : ok), r && r.error ? 'warning' : 'info');
}

function confirmAction(title, text, label, fn) {
	ui.showModal(title, [
		E('p', {}, text),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ',
			E('button', { 'class': 'btn cbi-button-negative', 'click': function() { ui.hideModal(); return fn(); } }, label)
		])
	]);
}

function releaseName(r) {
	var m = String(r || '').match(/-r(\d+)(-|$)/);
	return m ? 'r' + m[1] : (r || '-');
}

// Firmware update box; refresh() redraws it from update_status.
function updateBox(node) {
	function draw(u) {
		var c = (u && u.check) || {}, j = (u && u.job) || {}, lines = [], buttons = [];
		var jobStates = {
			STARTING: _('Starting the update…'), CHECKING: _('Checking the update channel…'),
			DOWNLOADING: _('Downloading %s from GitHub…'), SENDING: _('The modem is fetching and verifying %s…'),
			INSTALLING: _('The modem is installing %s and restarts; this takes a few minutes. Do not unplug it.')
		};
		if (u && u.running) {
			lines.push(E('p', {}, E('em', { 'class': 'spinning' }, jobStates[j.state] ? jobStates[j.state].format(releaseName(j.release)) : j.state)));
		}
		else {
			if (j.state === 'DONE')
				lines.push(E('p', {}, _('The modem now runs %s.').format(releaseName(j.release))));
			else if (j.state === 'FAILED')
				lines.push(E('p', {}, _('Update failed: %s').format(_(j.error || '-'))));
			if (c.state === 'AVAILABLE') {
				lines.push(E('p', {}, [E('strong', {}, _('HG633 firmware %s is available').format(releaseName(c.release))),
					' (' + _('installed: %s').format(releaseName(c.installed)) + ')']));
				if (c.summary) lines.push(E('p', {}, c.summary));
				buttons.push(E('button', { 'class': 'btn cbi-button-apply', 'click': function(ev) {
					ev.preventDefault();
					confirmAction(_('Install HG633 firmware %s').format(releaseName(c.release)),
						_('This router downloads the update from GitHub and passes it to the modem, which verifies its signature and installs it. The modem restarts: the Internet connection is down for a few minutes.'),
						_('Install update'), function() { return callUpdateInstall().then(function(r) { if (r && r.error) notify(r); return refresh(); }); });
				} }, _('Install update')), ' ');
			}
			else if (c.state === 'CURRENT')
				lines.push(E('p', {}, _('The modem firmware is up to date (%s).').format(releaseName(c.installed))));
			else if (c.state)
				lines.push(E('p', {}, _(c.error || c.state)));
			else
				lines.push(E('p', {}, _('Not checked yet.')));
			if (c.notes) buttons.push(E('a', { 'class': 'btn', 'href': c.notes, 'target': '_blank', 'rel': 'noopener' }, _('Release notes')), ' ');
			buttons.push(E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(null, function(ev) {
				ev.preventDefault();
				return callUpdateCheck().then(function(r) { if (r && r.state === 'ERROR') notify(r); return refresh(); });
			}) }, _('Check now')));
		}
		if (c.checked) lines.push(E('p', {}, E('small', {}, _('Last check: %s').format(new Date(c.checked * 1000).toLocaleString()))));
		dom.content(node, [E('div', {}, lines), E('div', {}, buttons)]);
	}
	function refresh() { return callUpdateStatus().then(draw).catch(function() {}); }
	return refresh;
}


function snrText(v) { return (v === '0' || v === 0) ? _('Auto') : (v != null && v !== '' && v !== 'Unavailable' ? v + ' dB' : _('Unavailable')); }

// Follow a queued SNR change until the modem reports the result (the line
// retrains, up to about two minutes).
function followSnr(n) {
	return new Promise(function(resolve) { window.setTimeout(resolve, 5000); }).then(callSnrStatus).then(function(r) {
		var st = r && r.state;
		if (st === 'COMMITTED')
			return ui.addNotification(null, E('p', {}, _('SNR target applied: %s.').format(snrText(r.saved))), 'info');
		if (st && st !== 'QUEUED' && st !== 'APPLYING')
			return ui.addNotification(null, E('p', {}, _('The SNR target was not applied: %s').format(r.job_error ? _(r.job_error) : st)), 'warning');
		if (n > 0) return followSnr(n - 1);
		ui.addNotification(null, E('p', {}, _('The modem is still applying the SNR target. Check the status page later.')), 'info');
	}).catch(function() { if (n > 0) return followSnr(n - 1); });
}

function list(v) { return Array.isArray(v) ? v.slice() : (v ? String(v).split(/\s+/).filter(Boolean) : []); }

// Work out how to reach the modem's management VLAN from this router.
// DSA / plain port: a new 802.1q device on the WAN device (wan.4000).
// swconfig switch:  the VLAN must also exist in the switch table with the
// CPU and WAN ports tagged, otherwise the switch drops the frames.
function plan(vid) {
	var dev = uci.get('network', 'wan', 'device') || list(uci.get('network', 'wan', 'ifname'))[0];
	if (!dev)
		throw new Error(_('No WAN interface named "wan" was found.'));
	if (/^br-/.test(dev))
		throw new Error(_('The WAN device is a bridge; create the VLAN device manually.'));
	var m = dev.match(/^(.+)\.(\d+)$/), sw = null;
	// Already set up by hand (any interface name) on the device we would create?
	var target = (m ? m[1] : dev) + '.' + vid, used = null;
	uci.sections('network', 'interface').forEach(function(s) {
		if (s.device === target || list(s.ifname).indexOf(target) >= 0) used = s['.name'];
	});
	if (used)
		throw new Error(_('VLAN %d is already set up on this router: interface "%s" on %s.').format(vid, used, target));
	if (m) {
		uci.sections('network', 'switch_vlan').forEach(function(s) {
			if (String(s.vid || s.vlan) === m[2]) sw = s;
		});
	}
	if (!sw)
		return { type: 'dsa', base: dev, device: dev + '.' + vid };
	var ports = list(sw.ports), cpu = [], wan = [];
	ports.forEach(function(p) { (/t$/.test(p) ? cpu : wan).push(p.replace(/t$/, '')); });
	if (cpu.length !== 1 || wan.length !== 1)
		throw new Error(_('Could not identify the CPU and WAN switch ports (%s). Add the switch VLAN manually.').format(sw.ports));
	var used = 0;
	uci.sections('network', 'switch_vlan').forEach(function(s) {
		if (s.device === sw.device) used = Math.max(used, +s.vlan || 0);
		if (s.device === sw.device && String(s.vid || s.vlan) === String(vid))
			throw new Error(_('VLAN %d already exists in the switch configuration.').format(vid));
	});
	return { type: 'swconfig', base: m[1], device: m[1] + '.' + vid, switch: sw.device, index: used + 1, ports: cpu[0] + 't ' + wan[0] + 't' };
}

function describe(p, vid, ip) {
	var lines = [];
	if (p.type === 'swconfig')
		lines.push(_('Switch %s: add VLAN %d with ports %s (CPU and WAN tagged).').format(p.switch, vid, p.ports));
	else
		lines.push(_('Add the 802.1q device %s on %s.').format(p.device, p.base));
	lines.push(_('Interface "hg633" on %s with static address %s/24, no gateway and no DNS.').format(p.device, ip));
	lines.push(_('DHCP server disabled on this interface; interface added to the "wan" firewall zone.'));
	return lines;
}

function apply(p, vid, ip) {
	if (p.type === 'swconfig') {
		var s = uci.add('network', 'switch_vlan');
		uci.set('network', s, 'device', p.switch);
		uci.set('network', s, 'vlan', String(p.index));
		uci.set('network', s, 'vid', String(vid));
		uci.set('network', s, 'ports', p.ports);
	}
	else {
		var d = null;
		uci.sections('network', 'device').forEach(function(s) { if (s.name === p.device) d = s['.name']; });
		if (!d) {
			d = uci.add('network', 'device');
			uci.set('network', d, 'type', '8021q');
			uci.set('network', d, 'ifname', p.base);
			uci.set('network', d, 'vid', String(vid));
			uci.set('network', d, 'name', p.device);
		}
	}
	if (!uci.get('network', 'hg633'))
		uci.add('network', 'interface', 'hg633');
	uci.set('network', 'hg633', 'proto', 'static');
	uci.set('network', 'hg633', 'device', p.device);
	uci.set('network', 'hg633', 'ipaddr', ip);
	uci.set('network', 'hg633', 'netmask', '255.255.255.0');
	uci.unset('network', 'hg633', 'gateway');
	uci.unset('network', 'hg633', 'dns');

	if (!uci.get('dhcp', 'hg633'))
		uci.add('dhcp', 'dhcp', 'hg633');
	uci.set('dhcp', 'hg633', 'interface', 'hg633');
	uci.set('dhcp', 'hg633', 'ignore', '1');

	uci.sections('firewall', 'zone').forEach(function(z) {
		if (z.name !== 'wan') return;
		var n = list(z.network);
		if (n.indexOf('hg633') < 0) { n.push('hg633'); uci.set('firewall', z['.name'], 'network', n); }
	});
	return uci.save().then(function() { return ui.changes.apply(true); });
}

return view.extend({
	load: function() {
		return Promise.all([uci.load(['hg633', 'network', 'dhcp', 'firewall']), callStatus().catch(function() { return null; })]);
	},

	render: function(data) {
		var m, s, o, st = data[1], api2 = st && !st.error && +st.api >= 2, dsl = api2 && st.wan && st.wan.uplink === 'dsl';

		m = new form.Map('hg633', _('HG633 Modem'),
			_('Connects this router to a Huawei HG633 running the HG633 OpenWrt port (r35 or later). In DSL bridge mode the modem has no Internet of its own: this router shows its DSL status and keeps its clock in sync through the management VLAN.'));

		s = m.section(form.NamedSection, 'main', 'hg633');
		s.tab('connection', _('Connection'));
		s.tab('modem', _('Modem'));
		s.tab('vlan', _('Management VLAN'));

		/* Connection */
		o = s.taboption('connection', form.Value, 'address', _('Modem address'), _('LAN address of the HG633, reachable from this router.'));
		o.datatype = 'host';
		o.placeholder = '192.168.50.1';
		o.rmempty = false;

		o = s.taboption('connection', form.Value, 'key', _('Access key'), _('On the HG633: System > Administration > OpenWrt Companion > Enable, then copy the key here.'));
		o.password = true;
		o.validate = function(id, v) { return (v === '' || /^[0-9a-f]{32}$/.test(v)) ? true : _('The key is 32 hexadecimal characters.'); };

		o = s.taboption('connection', form.Button, '_test', _('Connection test'));
		o.inputtitle = _('Test');
		o.inputstyle = 'action';
		o.onclick = function() {
			return callStatus().then(function(r) {
				ui.addNotification(null, E('p', {}, r && !r.error ? _('Connected to the modem (%s).').format(r.release || r.hostname || '?') : (r && r.error ? _(r.error) : _('No answer from the modem'))), r && !r.error ? 'info' : 'warning');
			});
		};

		o = s.taboption('connection', form.Flag, 'timesync', _('Keep the modem clock in sync'), _('Sends this router\'s clock to the modem unless the modem synchronized it by NTP itself.'));
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('connection', form.Value, 'interval', _('Interval (minutes)'));
		o.datatype = 'range(1,1440)';
		o.default = '15';
		o.depends('timesync', '1');

		o = s.taboption('connection', form.Button, '_sync', _('Modem clock'));
		o.inputtitle = _('Sync modem clock now');
		o.inputstyle = 'action';
		o.onclick = function() {
			return callSync().then(function(r) {
				notify(r, r && r.set ? _('Modem clock set from this router.') :
					r && r.reason === 'ntp' ? _('The modem clock is synchronized by NTP.') : _('The modem clock is already correct.'));
			});
		};

		o = s.taboption('connection', form.Flag, 'update_check', _('Check for firmware updates'), _('Once a day this router looks for a newer HG633 firmware on GitHub and shows it on the Modem tab and the status page. Nothing is installed without your confirmation (HG633 r36 or later).'));
		o.default = '1';
		o.rmempty = false;

		/* Modem */
		if (!api2) {
			o = s.taboption('modem', form.DummyValue, '_old', _('Modem'));
			o.cfgvalue = function() { return (st && st.error) ? _(st.error) : _('Firmware updates, SNR target, DSL restart and reboot from this router need HG633 firmware r36 or later on the modem.'); };
		}
		else {
			o = s.taboption('modem', form.DummyValue, '_fw', _('Firmware update'));
			o.renderWidget = function() {
				var node = E('div', {}, E('em', { 'class': 'spinning' }, _('Loading view…')));
				var refresh = updateBox(node);
				refresh();
				poll.add(refresh, 5);
				return node;
			};

			if (dsl) {
				o = s.taboption('modem', form.ListValue, '_snr', _('SNR target'),
					_('Target noise margin the modem trains the DSL line with. A higher value gives a more stable line at a lower speed. Applying it retrains the line at once: the Internet connection is down for one to two minutes.') +
					' ' + _('Saved on the modem: %s').format(snrText(st.snr_target)));
				o.value('0', _('Auto'));
				for (var i = 1; i <= 45; i++) o.value(String(i), i + ' dB');
				o.cfgvalue = function() { return String(st.snr_target || '0'); };
				o.write = o.remove = function() {};

				o = s.taboption('modem', form.Button, '_snr_apply', ' ');
				o.inputtitle = _('Apply SNR target');
				o.inputstyle = 'apply';
				o.onclick = function(ev, section_id) {
					var t = m.lookupOption('_snr', section_id)[0].formvalue(section_id);
					return callSnrSet(t).then(function(r) {
						if (r && r.error)
							return ui.addNotification(null, E('p', {}, _(r.error)), 'warning');
						ui.addNotification(null, E('p', {}, _('Applying SNR target %s; the DSL line retrains.').format(snrText(t))), 'info');
						return followSnr(36);
					});
				};

				o = s.taboption('modem', form.Button, '_dslreset', _('DSL line'));
				o.inputtitle = _('Restart DSL line');
				o.inputstyle = 'reset';
				o.onclick = function() {
					confirmAction(_('Restart the DSL line'), _('The modem resynchronizes the DSL line. The Internet connection is down for about a minute.'),
						_('Restart DSL line'), function() { return callDslReset().then(function(r) { notify(r, _('The DSL line is resynchronizing.')); }); });
				};
			}

			o = s.taboption('modem', form.Button, '_reboot', _('Restart'));
			o.inputtitle = _('Reboot modem');
			o.inputstyle = 'negative';
			o.onclick = function() {
				confirmAction(_('Reboot the modem'), _('The modem restarts. The Internet connection is down for about two minutes.'),
					_('Reboot modem'), function() { return callReboot().then(function(r) { notify(r, _('The modem is restarting.')); }); });
			};
		}

		/* Management VLAN */
		o = s.taboption('vlan', form.DummyValue, '_vlan_descr', ' ');
		o.cfgvalue = function() { return _('In DSL bridge mode untagged traffic on the modem\'s LAN4 goes to the DSL line. Enable the management VLAN in the modem\'s WAN settings, then create the matching VLAN interface here. Changes are applied with rollback: if this router becomes unreachable, they are reverted.'); };

		o = s.taboption('vlan', form.Value, '_vid', _('Management VLAN ID'), _('Must match the modem (default 4000).'));
		o.datatype = 'range(2,4094)';
		o.placeholder = '4000';
		o.cfgvalue = function() { return '4000'; };
		o.write = o.remove = function() {};

		o = s.taboption('vlan', form.Value, '_ip', _('Address of this router'), _('In the modem\'s LAN subnet, not used by another device.'));
		o.datatype = 'ip4addr("nomask")';
		o.placeholder = '192.168.50.2';
		o.cfgvalue = function() { return '192.168.50.2'; };
		o.write = o.remove = function() {};

		o = s.taboption('vlan', form.Button, '_setup', _('Create'));
		o.inputtitle = _('Create management interface');
		o.inputstyle = 'apply';
		o.onclick = function(ev, section_id) {
			var vid = +(m.lookupOption('_vid', section_id)[0].formvalue(section_id) || 4000);
			var ip = m.lookupOption('_ip', section_id)[0].formvalue(section_id) || '192.168.50.2';
			var p;
			if (uci.get('network', 'hg633') && uci.get('network', 'hg633', 'device'))
				return ui.addNotification(null, E('p', {}, _('Interface "hg633" already exists (%s). Edit it under Network > Interfaces.').format(uci.get('network', 'hg633', 'device'))), 'info');
			try { p = plan(vid); } catch (e) { return ui.addNotification(null, E('p', {}, e.message), 'warning'); }
			ui.showModal(_('Create management interface'), [
				E('ul', { 'style': 'list-style: disc; padding-left: 1.5em' }, describe(p, vid, ip).map(function(l) { return E('li', {}, l); })),
				E('p', {}, _('The existing connection on "wan" is not changed.')),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')), ' ',
					E('button', { 'class': 'btn cbi-button-positive', 'click': function() { ui.hideModal(); return apply(p, vid, ip); } }, _('Apply'))
				])
			]);
		};

		return m.render();
	}
});
