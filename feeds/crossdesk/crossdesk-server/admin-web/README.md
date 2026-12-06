# Admin dashboard frontend

The web dashboard is **not embedded** in the `crossdesk_server` binary: upstream
ships it as static files under `src/admin/web/`. Without them `/admin` returns
HTTP 500 with `Admin frontend assets were not found.`

These four files are copied verbatim from
`kunkundi/crossdesk-server` tag **v1.1.48** (`src/admin/web/`):

| File | Size | Purpose |
| --- | --- | --- |
| `index.html` | 51336 | dashboard shell + login form |
| `admin.css` | 48377 | styles |
| `admin-theme.css` | 37951 | dashboard theme, referenced by index.html |
| `admin.js` | 142933 | dashboard logic, talks to `/api/admin/*` |
| `crossdesk-logo.png` | 7725 | logo |

They are installed to `/usr/share/crossdesk/admin/` and announced to the server
through `CROSSDESK_ADMIN_WEB_DIR`. The server also probes
`/crossdesk-server/admin` and `../src/admin/web` on its own.

When upgrading `PKG_VERSION`, refresh these files from the matching tag:

```sh
for f in index.html admin.css admin.js crossdesk-logo.png; do
  curl -fsSL -o "admin-web/$f" \
    "https://github.com/kunkundi/crossdesk-server/raw/v<version>/src/admin/web/$f"
done
```

License: LGPL-3.0, same as the rest of CrossDesk Server.
