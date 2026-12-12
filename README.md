# luci-app-hg633

LuCI companion for a Huawei HG633 running the [HG633 OpenWrt port](https://github.com/ozgunokan/HG633-OpenWRT-Port) (r35 or later), installed on the OpenWrt router behind the modem.

In DSL bridge mode the HG633 forwards the DSL line to this router and has no Internet of its own. Through the modem's management VLAN this package:

- shows the modem status: firmware, WAN/bridge state, SNR target and the DSL statistics (rates, SNR margin, attenuation, CRC/FEC errors);
- keeps the modem clock in sync (every 15 minutes by default) unless the modem synchronized it by NTP;
- creates the management VLAN interface on this router, for DSA ports (`wan.4000`) and swconfig switches (switch VLAN with CPU and WAN tagged), applied with LuCI's rollback.

Türkçe arayüz paketle gelir (LuCI dili Türkçe seçiliyse).

## Requirements

- OpenWrt 21.02 or later with the JavaScript LuCI (`luci-base`, `rpcd`, `uclient-fetch`).
- HG633 port r35 or later. On the modem: **System > Administration > OpenWrt Companion > Enable**, and in DSL bridge mode the **management VLAN** in the WAN settings.

## Install

Download `luci-app-hg633_<version>_all.ipk` from the releases and install it:

```
opkg install /tmp/luci-app-hg633_*_all.ipk
```

Then **Network > HG633 Modem**: enter the modem address (default `192.168.50.1`) and the access key, press **Create management interface** if the VLAN interface does not exist yet, and **Save & Apply**. The status is under **Status > HG633 Modem**.

## How it talks to the modem

`/usr/sbin/hg633-companion` posts the access key to `http://<modem>/cgi-bin/luci/hg633api/status` and `.../time` (see `docs/COMPANION-API.md` in the port repository). The key is stored in `/etc/config/hg633`; the modem's root password is never used. A procd service (`hg633-companion`) sends the clock.

## Build

Architecture independent; no compiler needed:

```
python3 tools/make-po.py --hg633 ../HG633-OpenWRT-Port   # refresh po/ (optional)
python3 tools/build-ipk.py                               # dist/luci-app-hg633_<version>_all.ipk
```

`luci-app-hg633/` is also a normal OpenWrt feed package (`luci.mk`) for the SDK.

## License

GPL-2.0-only.
