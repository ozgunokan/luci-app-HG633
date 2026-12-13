# luci-app-hg633

LuCI companion for a Huawei HG633 running the [HG633 OpenWrt port](https://github.com/ozgunokan/HG633-OpenWRT-Port) (r35 or later), installed on the OpenWrt router behind the modem.

In DSL bridge mode the HG633 forwards the DSL line to this router and has no Internet of its own. Through the modem's management VLAN this package:

- shows the modem status: firmware, WAN/bridge state, SNR target and the DSL statistics (rates, SNR margin, attenuation, CRC/FEC errors);
- keeps the modem clock in sync (every 15 minutes by default) unless the modem synchronized it by NTP;
- creates the management VLAN interface on this router, for DSA ports (`wan.4000`) and swconfig switches (switch VLAN with CPU and WAN tagged), applied with LuCI's rollback.

With HG633 r36 or later also:

- **firmware updates**: once a day (can be turned off) this router looks for a newer HG633 release in the signed update channel on GitHub and shows it on the Modem tab of Network > HG633 Modem and on the status page. **Install update** downloads the package, checks its size and SHA256 against the channel and serves it to the modem only, on port 8633 (a temporary firewall rule and `uhttpd`, removed afterwards). The modem verifies the channel signature, release, kernel, size and SHA256 itself, installs and restarts. Nothing is installed without the button;
- the **DSL training target (SNR)**: Auto or 1–45 dB, applied at once (the line retrains);
- **Restart DSL line** and **Reboot modem**;
- the modem's **WAN/DSL event log**, which survives reboots.

Türkçe arayüz paketle gelir (LuCI dili Türkçe seçiliyse).

## Requirements

- OpenWrt 21.02 or later with the JavaScript LuCI (`luci-base`, `rpcd`, `uclient-fetch`).
- For firmware updates, HTTPS in `uclient-fetch` (`libustream-*-ssl` and `ca-bundle`, included in the default images) and Internet access on this router.
- HG633 port r35 or later (r36 or later for updates, SNR, DSL restart, reboot and events). On the modem: **System > Administration > OpenWrt Companion > Enable**, and in DSL bridge mode the **management VLAN** in the WAN settings.

## Install

Download the package for your OpenWrt version from the releases, copy it to `/tmp` on the router and install it:

| OpenWrt | Package manager | File |
|---|---|---|
| 21.02 – 24.10 | opkg | `luci-app-hg633_<version>_all.ipk` |
| 25.x | apk | `luci-app-hg633-<version>.apk` |

```
opkg install /tmp/luci-app-hg633_*_all.ipk                 # 21.02 – 24.10
apk add --allow-untrusted /tmp/luci-app-hg633-*.apk         # 25.x
```

Both packages are architecture independent and carry the same files. The apk is not signed with an OpenWrt key, hence `--allow-untrusted`. Your settings in `/etc/config/hg633` are kept on upgrade and removal.

Then **Network > HG633 Modem**: enter the modem address (default `192.168.50.1`) and the access key, press **Create management interface** if the VLAN interface does not exist yet, and **Save & Apply**. The status is under **Status > HG633 Modem**.

## How it talks to the modem

`/usr/sbin/hg633-companion` sends the access key as the HTTP Basic auth password (GET) to `http://<modem>/cgi-bin/luci/hg633api/<endpoint>` (`status`, `time`; from r36 `snr`, `events`, `reboot`, `dslreset`, `update`; see `docs/COMPANION-API.md` in the port repository). The key is stored in `/etc/config/hg633`; the modem's root password is never used. A procd service (`hg633-companion`) sends the clock and runs the daily update check.

## Build

Architecture independent; no compiler needed:

```
python3 tools/make-po.py --hg633 ../HG633-OpenWRT-Port   # refresh po/ (optional)
python3 tools/build-ipk.py                               # dist/luci-app-hg633_<version>_all.ipk (opkg)
python3 tools/build-apk.py                               # dist/luci-app-hg633-<version>.apk (apk v3)
```

`tools/pkgcommon.py` holds the shared file list and metadata. `build-apk.py` writes the apk-tools v3 package format directly (unsigned, deflate), so neither the OpenWrt SDK nor `apk mkpkg` is needed.

`luci-app-hg633/` is also a normal OpenWrt feed package (`luci.mk`) for the SDK.

## License

GPL-2.0-only.
