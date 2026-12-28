# Market

[![Star this repo](https://img.shields.io/badge/Star%20this%20repo-%E2%98%85-yellow?style=for-the-badge&logo=github)](https://github.com/NikoWren/obsidian-market)
[![Latest release](https://img.shields.io/github/v/release/NikoWren/obsidian-market?style=for-the-badge)](https://github.com/NikoWren/obsidian-market/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](LICENSE)

A standalone plugin and theme market for Obsidian: browse, search, install, preview, and manage community plugins and themes from the sidebar.

> If Market makes finding plugins and themes easier, consider giving it a ⭐ Star — it helps support future updates.

## Features

The sidebar panel has two tabs:

- **Plugin Market** — search the official community plugins, see installed markers, downloads, updated time, version, minimum Obsidian version and GitHub repository, and install or uninstall directly
- **Theme Market** — search the official community themes, see version, installed version, author, repository, downloads and updated time, and install or delete

Both markets support:

- Sorting by downloads, updated time, release time or name
- Filter toggles: **Show installed only** for plugins and themes, and **Light themes only** for themes
- A refresh button that bypasses the HTTP cache and re-reads the market list, statistics and manifests

Clicking a plugin or theme row opens a detail tab in the main area with downloads, version, author, GitHub repository, last update, action buttons and the rendered README. Theme details also show supported modes and screenshots. Plugin details provide Enable / Disable, Install / Uninstall and an embedded view of the plugin's settings page when the plugin exposes one.

## Installation

### Community plugins (once published)

1. Open **Settings → Community plugins → Browse**
2. Search for **Market**
3. Click **Install**, then **Enable**

### Manual installation

1. Download or clone this repository.
2. Create a folder named `market` inside your vault's `.obsidian/plugins/` directory.
3. Copy `main.js`, `manifest.json` and `styles.css` into that folder.
4. In Obsidian, open **Settings → Community plugins** and enable **Market**.
5. Click the `store` icon in the ribbon, or run the command "Open Plugin Market in sidebar" / "Open Theme Market in sidebar". The same entry is available from the tab context menu.

The panel docks to the right sidebar by default.

## Notes

- Market data comes from `raw.githubusercontent.com` and `releases.obsidian.md`; theme update / publish timestamps for sorting come from `community.obsidian.md`, so these hosts must be reachable.
- The market list, statistics and each plugin's / theme's `manifest.json` are only refetched when you refresh manually: the refresh button in the search bar bypasses the HTTP cache and re-reads the list, stats and all manifests (keeping the scroll position). There is no scheduled refresh; the list keeps using the last fetched data.
- Every time a detail page opens (including reopening an already open detail tab from the sidebar) it bypasses the HTTP cache for fresh data: cached data is shown first, then the manifest, list and stats are refreshed in the background and the page redraws when something changed; the README is always read live. Detail data is written back to the plugin cache and reused by later list refreshes. Without a cache it waits for the first fetch; on network failure it falls back to the cached copy.
- Install and uninstall use Obsidian's internal APIs (`app.plugins.installPlugin`, `app.customCss.installTheme`, etc.), so major Obsidian updates may require adjustments. Installation always reads the latest manifest version.
- Independent from the Function and Appearance plugins; it can be enabled or disabled on its own.

## Compatibility

- Minimum Obsidian version: `1.5.0`
- Desktop and mobile

## Feedback & Support

- Found a bug or have a suggestion? Open an [issue](https://github.com/NikoWren/obsidian-market/issues)
- If this plugin is useful, a ⭐ Star on [GitHub](https://github.com/NikoWren/obsidian-market) is the easiest way to support development

## Credits

Created by **Niko Wren**.

## License

[MIT](LICENSE) © 2026 Niko Wren
