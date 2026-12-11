#
# crossdesk-server - CrossDesk signaling server for OpenWrt
#
# This package installs the *precompiled* upstream release binary instead of
# building from source. Drop the matching release asset into ./prebuilt/ first:
#
#   prebuilt/crossdesk_server        (renamed from crossdesk_server-linux-<arch>)
#
# Use scripts/fetch-prebuilt.sh to download it, see the repository README.
#
# Upstream only publishes glibc builds for x86_64 and aarch64, and the binary
# needs GLIBCXX_3.4.30, which means OpenWrt 23.05 or newer.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=crossdesk-server
PKG_VERSION:=1.1.52
PKG_RELEASE:=1
PKG_LICENSE:=LGPL-3.0-only
PKG_LICENSE_FILES:=LICENSE
PKG_MAINTAINER:=CrossDesk OpenWrt packaging

PKG_BUILD_DIR:=$(BUILD_DIR)/$(PKG_NAME)-$(PKG_VERSION)

include $(INCLUDE_DIR)/package.mk

PKGARCH:=$(ARCH)

PREBUILT:=./prebuilt/crossdesk_server

define Package/crossdesk-server
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Remote Access
  TITLE:=CrossDesk signaling server (prebuilt binary)
  URL:=https://github.com/kunkundi/crossdesk-server
  DEPENDS:=+libstdcpp +libgcc @!USE_MUSL @(x86_64||aarch64)
endef

define Package/crossdesk-server/description
  CrossDesk Server provides device registration, online presence, WebRTC
  signaling and short lived TURN credentials for CrossDesk clients. It also
  ships a web administration dashboard on the signaling port.

  The package installs the precompiled upstream binary, therefore it is
  limited to glibc based x86_64 and aarch64 targets. The binary reads
  /var/lib/crossdesk and /var/log/crossdesk, which the init script maps onto
  persistent storage on the /var tmpfs.
endef

define Package/crossdesk-server/conffiles
/etc/config/crossdesk-server
endef

define Build/Prepare
	@mkdir -p $(PKG_BUILD_DIR)
	@if [ ! -f "$(PREBUILT)" ]; then \
		echo "ERROR: prebuilt binary is missing: $(PREBUILT)"; \
		echo "       Download the upstream release asset with"; \
		echo "         ./scripts/fetch-prebuilt.sh $(PKG_VERSION)"; \
		echo "       or copy crossdesk_server-linux-<arch> there manually."; \
		exit 1; \
	fi
	@machine=$$(od -An -N20 -tx1 "$(PREBUILT)" | awk '{ print $$19 $$20 }'); \
	case "$(ARCH)" in \
		x86_64)  want=3e00 ;; \
		aarch64) want=b700 ;; \
		*)       want="" ;; \
	esac; \
	if [ -n "$$want" ] && [ "$$machine" != "$$want" ]; then \
		echo "ERROR: $(PREBUILT) is not a $(ARCH) ELF binary (e_machine=$$machine, expected $$want)"; \
		exit 1; \
	fi
	$(CP) $(PREBUILT) $(PKG_BUILD_DIR)/crossdesk_server
endef

define Build/Configure
endef

define Build/Compile
endef

define Package/crossdesk-server/install
	$(INSTALL_DIR) $(1)/usr/sbin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/crossdesk_server $(1)/usr/sbin/crossdesk_server

	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./files/crossdesk-server.config $(1)/etc/config/crossdesk-server

	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files/crossdesk-server.init $(1)/etc/init.d/crossdesk-server

	$(INSTALL_DIR) $(1)/usr/libexec/crossdesk-server
	$(INSTALL_BIN) ./files/gen-certs.sh $(1)/usr/libexec/crossdesk-server/gen-certs.sh
	$(INSTALL_BIN) ./files/status.sh $(1)/usr/libexec/crossdesk-server/status.sh
	$(INSTALL_BIN) ./files/cert.sh $(1)/usr/libexec/crossdesk-server/cert.sh
	$(INSTALL_BIN) ./files/logs.sh $(1)/usr/libexec/crossdesk-server/logs.sh
	$(INSTALL_BIN) ./files/install-cert.sh $(1)/usr/libexec/crossdesk-server/install-cert.sh
	$(INSTALL_BIN) ./files/import-cert-zip.sh $(1)/usr/libexec/crossdesk-server/import-cert-zip.sh
	$(INSTALL_BIN) ./files/restore-selfsigned.sh $(1)/usr/libexec/crossdesk-server/restore-selfsigned.sh
	$(INSTALL_BIN) ./files/setup-coturn.sh $(1)/usr/libexec/crossdesk-server/setup-coturn.sh
	echo "$(PKG_VERSION)" > $(1)/usr/libexec/crossdesk-server/version

	# The web dashboard frontend is not embedded in the binary, upstream ships
	# it as static files next to the server.
	$(INSTALL_DIR) $(1)/usr/share/crossdesk/admin
	$(INSTALL_DATA) ./admin-web/index.html $(1)/usr/share/crossdesk/admin/index.html
	$(INSTALL_DATA) ./admin-web/admin.css $(1)/usr/share/crossdesk/admin/admin.css
	$(INSTALL_DATA) ./admin-web/admin-theme.css $(1)/usr/share/crossdesk/admin/admin-theme.css
	$(INSTALL_DATA) ./admin-web/admin.js $(1)/usr/share/crossdesk/admin/admin.js
	$(INSTALL_DATA) ./admin-web/crossdesk-logo.png $(1)/usr/share/crossdesk/admin/crossdesk-logo.png
endef

define Package/crossdesk-server/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	/etc/init.d/crossdesk-server enable
	# prerm stopped the service during an upgrade, bring it back when it was
	# configured to run
	if [ "$$(uci -q get crossdesk-server.main.enabled)" = "1" ]; then
		/etc/init.d/crossdesk-server restart >/dev/null 2>&1
	fi
	echo "CrossDesk Server installed."
	echo "Set the public address and start it from LuCI > Services > CrossDesk Server,"
	echo "or:  uci set crossdesk-server.main.external_ip=<address>; uci commit crossdesk-server"
	echo "     /etc/init.d/crossdesk-server restart"
}
exit 0
endef

$(eval $(call BuildPackage,crossdesk-server))
