# Companion for a Huawei HG633 running the HG633 OpenWrt port (r35 or later).
include $(TOPDIR)/rules.mk

LUCI_TITLE:=HG633 modem companion (DSL status, clock, management VLAN setup)
LUCI_DEPENDS:=+luci-base +rpcd +uclient-fetch
LUCI_PKGARCH:=all

PKG_NAME:=luci-app-hg633
PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only
PKG_MAINTAINER:=ozgunokan

define Package/luci-app-hg633/conffiles
/etc/config/hg633
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
