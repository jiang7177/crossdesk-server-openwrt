#
# luci-app-crossdesk-server - LuCI frontend for CrossDesk Server
#

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-crossdesk-server
PKG_VERSION:=1.1.48
PKG_RELEASE:=1
PKG_LICENSE:=LGPL-3.0-only
PKG_MAINTAINER:=CrossDesk OpenWrt packaging

LUCI_TITLE:=LuCI app for CrossDesk Server
LUCI_DESCRIPTION:=Configure and monitor the CrossDesk signaling and TURN server
LUCI_DEPENDS:=+crossdesk-server
LUCI_PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# luci.mk calls BuildPackage for luci-app-crossdesk-server
