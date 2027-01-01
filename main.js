'use strict';

// Localized UI text (follows Obsidian's interface language setting).
function __nwZh() {
  try {
    const stored = window.localStorage.getItem("language");
    if (stored) return /^zh/i.test(stored);
  } catch (e) {}
  const html = document.documentElement && document.documentElement.lang;
  return /^zh/i.test(html || navigator.language || "en");
}
function __nw(zh, en) {
  return __nwZh() ? zh : en;
}

const {
  Plugin,
  ItemView,
  Menu,
  Modal,
  Notice,
  Platform,
  MarkdownRenderer,
  Setting,
  requestUrl,
  setIcon
} = require('obsidian');

const MANAGER_VIEW = 'market-view';
const DETAIL_VIEW = 'market-detail';
const THEME_DETAIL_VIEW = 'market-theme-detail';
const SETTINGS_VIEW = 'market-plugin-settings';

const MARKET_URL =
  'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json';
const MARKET_STATS_URL =
  'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugin-stats.json';
const THEME_MARKET_URL =
  'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-css-themes.json';
const THEME_STATS_URL = 'https://releases.obsidian.md/stats/theme';
// The official community search index is the only public source that exposes
// theme publish / last-release timestamps; the raw theme list and theme stats
// only carry names and download counts.
const COMMUNITY_SEARCH_URL =
  'https://community.obsidian.md/api/search/collections/entries/documents/search';
const COMMUNITY_SEARCH_KEY =
  'bDdYbXM2V2VWU2dOV2pwUHhSSHFwck9oVVMwQURrUkZ0K1NITGZob09Jcz1ONzRVeyJmaWx0ZXJfYnkiOiJpc19kaXJlY3RvcnlfZWxpZ2libGU6PXRydWUifQ==';

function parseCommunityTime(value) {
  if (!value) return 0;
  const time = Date.parse(String(value).replace(' ', 'T') + 'Z');
  return Number.isFinite(time) ? time : 0;
}

// Market data is only re-fetched when the user presses Refresh: everything
// fetched in the meantime (lists, stats, manifests) is reused as-is so
// opening a detail page shows the same release as the market list.

function cacheBust(url) {
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + '_market_ts=' + Date.now();
}

// GitHub raw and releases.obsidian.md answer with a cacheable response, and
// Electron serves those from its HTTP cache. Passing a per-request URL and
// no-cache headers makes every refresh hit the network.
function requestFresh(url) {
  return requestUrl({
    url: cacheBust(url),
    headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
  });
}

const MODES = ['market', 'theme-market'];

const DEFAULT_TABS = [
  ['market', __nw('插件市场', "Plugin Market")],
  ['theme-market', __nw('主题市场', "Theme Market")]
];
const MARKET_SORTS = ['downloads', 'updated', 'published', 'name'];

function rawUrl(repo, file) {
  return `https://raw.githubusercontent.com/${repo}/HEAD/${file}`;
}

function formatDownloads(value) {
  const n = Number(value) || 0;
  if (!n) return '0';
  if (n < 1e3) return String(n);
  if (n < 1e6) return Math.floor(n / 1e3) + 'k';
  return Math.floor(n / 1e5) / 10 + 'M';
}

function formatUpdated(timestamp) {
  const time = Number(timestamp) || 0;
  if (!time) return '';

  if (window.moment) {
    try {
      return window.moment(time).fromNow();
    } catch (e) {
      // fall through
    }
  }

  const diff = Date.now() - time;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return __nw('刚刚', "just now");
  if (minutes < 60) return minutes + __nw(' 分钟前', " min ago");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + __nw(' 小时前', " hr ago");
  const days = Math.floor(hours / 24);
  if (days < 30) return days + __nw(' 天前', " d ago");
  const months = Math.floor(days / 30);
  if (months < 12) return months + __nw(' 个月前', " mo ago");
  return Math.floor(months / 12) + __nw(' 年前', " yr ago");
}

function prepareReadmeMarkdown(markdown, repo) {
  const base = 'https://raw.githubusercontent.com/' + repo + '/HEAD/';
  let out = markdown;

  out = out.replace(
    /(!\[[^\]]*\]\(\s*)(<)?([^)\s>]+)(>)?(\s+(?:"[^"]*"|'[^']*'))?\s*\)/g,
    (match, prefix, leftAngle, src, rightAngle, title) => {
      if (/^(https?:|data:|\/\/|#)/i.test(src)) return match;
      const clean = src.replace(/^\.\//, '').replace(/^\//, '');
      return prefix + (leftAngle || '') + base + clean + (rightAngle || '') + (title || '') + ')';
    }
  );

  out = out.replace(
    /(<(?:img|video|source)\b[^>]*\bsrc=["'])([^"']+)(["'])/gi,
    (match, prefix, src, suffix) => {
      if (/^(https?:|data:|\/\/)/i.test(src)) return match;
      const clean = src.replace(/^\.\//, '').replace(/^\//, '');
      return prefix + base + clean + suffix;
    }
  );

  return out;
}

function rewriteReadmeLinks(host, repo) {
  host.querySelectorAll('img, video, source').forEach((el) => {
    const src = el.getAttribute('src');
    if (!src) return;

    const blob = src.match(
      /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/
    );
    if (blob) {
      el.setAttribute(
        'src',
        `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}/${blob[4]}`
      );
      return;
    }

    if (/^(https?:|data:|app:)/i.test(src)) return;
    el.setAttribute(
      'src',
      rawUrl(repo, src.replace(/^\.\//, '').replace(/^\//, ''))
    );
  });

  host.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#')) return;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return;

    const url =
      'https://github.com/' +
      repo +
      '/blob/HEAD/' +
      href.replace(/^\.\//, '').replace(/^\//, '');
    a.setAttribute('href', url);
    a.classList.remove('internal-link', 'is-unresolved');
    a.classList.add('external-link');
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener');
  });
}

async function renderReadmeInto(app, plugin, component, repo, host) {
  host.empty();
  host.createDiv({ cls: 'dt-loading', text: __nw('正在加载 README…', "Loading README…") });

  let text;
  try {
    text = await plugin.fetchReadme(repo);
  } catch (e) {
    if (!host.isConnected) return false;
    host.empty();
    emptyBlock(host, __nw('这里没有可用的 README。', "No README available here."));
    return false;
  }

  if (!host.isConnected) return false;
  host.empty();
  const markdown = prepareReadmeMarkdown(text, repo);

  try {
    if (MarkdownRenderer && typeof MarkdownRenderer.render === 'function') {
      await MarkdownRenderer.render(app, markdown, host, '', component);
    } else if (MarkdownRenderer && typeof MarkdownRenderer.renderMarkdown === 'function') {
      await MarkdownRenderer.renderMarkdown(markdown, host, '', component);
    } else {
      host.setText(markdown);
    }
  } catch (e) {
    console.error('[Market] failed to render README', e);
    host.setText(markdown);
  }

  rewriteReadmeLinks(host, repo);
  return true;
}

// 按键名排序序列化，用于内容比较：后台刷新后对象引用每次都会变，
// 只有真正的内容差异才需要重绘详情页。
function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return (
    '{' +
    keys
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key]))
      .join(',') +
    '}'
  );
}



function errText(err) {
  if (!err) return __nw('未知错误', "Unknown error");
  return err.message ? err.message : String(err);
}

function makeIconButton(parent, icon, label) {
  const btn = parent.createEl('button', {
    cls: 'clickable-icon dt-icon-btn',
    attr: { type: 'button', 'aria-label': label }
  });
  setIcon(btn, icon);
  return btn;
}

function emptyBlock(parent, title, subtitle) {
  const box = parent.createDiv({ cls: 'dt-empty' });
  box.createDiv({ cls: 'dt-empty-title', text: title });
  if (subtitle) box.createDiv({ cls: 'dt-empty-sub', text: subtitle });
  return box;
}

class ConfirmModal extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options || {};
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h3', { text: this.options.title || __nw('确认操作', "Confirm action") });
    contentEl.createEl('p', { text: this.options.message || '' });
    const row = contentEl.createDiv({ cls: 'dt-confirm-buttons' });
    const cancel = row.createEl('button', { text: __nw('取消', "Cancel") });
    cancel.addEventListener('click', () => this.close());
    const ok = row.createEl('button', {
      cls: 'mod-warning',
      text: this.options.confirmText || __nw('确定', "Confirm")
    });
    ok.addEventListener('click', async () => {
      this.close();
      try {
        await this.options.onConfirm();
      } catch (e) {
        console.error('[Market] confirm action failed', e);
        new Notice(__nw('操作失败：', "Operation failed: ") + errText(e));
      }
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

function normalizeFunding(funding) {
  if (!funding) return [];
  if (typeof funding === 'string') {
    return [[__nw('前往捐赠页面', "Go to donation page"), funding]];
  }
  if (typeof funding === 'object') {
    return Object.entries(funding).filter(
      ([label, url]) => typeof label === 'string' && typeof url === 'string' && url
    );
  }
  return [];
}

class FundingModal extends Modal {
  constructor(app, pluginName, funding) {
    super(app);
    this.pluginName = pluginName;
    this.funding = funding;
  }

  // 与 Obsidian 原生「捐款支持插件」弹窗保持同一结构：
  // 标题 + 三段说明 + 分隔线 + 捐赠网址链接 + 右下角「完成」按钮
  onOpen() {
    const { contentEl } = this;
    this.setTitle(
      __nw(
        '捐款支持 ' + this.pluginName + ' 插件',
        'Donate to support ' + this.pluginName
      )
    );

    // 原生弹窗的底部按钮区（Modal 基类不提供 addButton，这里手动建）
    const buttonRow = this.modalEl.createDiv('modal-button-container');
    const doneBtn = buttonRow.createEl('button', {
      cls: 'mod-cta',
      text: __nw('完成', 'Done')
    });
    doneBtn.addEventListener('click', () => this.close());

    const entries = normalizeFunding(this.funding);
    if (!entries.length) {
      contentEl.createEl('p', { text: __nw('这个插件没有提供捐赠链接。', "This plugin does not provide a donation link.") });
      return;
    }

    const frag = document.createDocumentFragment();
    frag.createEl('p', {
      text: __nw(
        '插件开发者为这款插件付出了大量的时间与精力。如果你觉得这个插件很有用，就支持一下开发吧！',
        'The developer has put a lot of time and effort into this plugin. If you find it useful, please consider supporting its development!'
      )
    });
    frag.createEl('p', {
      text: __nw(
        '你捐赠的所有金额都将发给插件开发者，Obsidian 不会收取中间费用（但资金交易平台可能需要收取手续费）。',
        'All donations go to the plugin developer. Obsidian does not take a cut (though the payment platform may charge a processing fee).'
      )
    });
    frag.createEl('p', { text: __nw('感谢你对开发的支持！', 'Thank you for your support!') });
    frag.createEl('hr');

    if (typeof this.funding === 'string') {
      frag.createEl('p', { text: __nw('捐赠网址：', 'Donate at:') + ' ' }, (p) => {
        p.createEl('a', {
          text: this.funding,
          href: this.funding,
          cls: 'external-link',
          attr: { target: '_blank' }
        });
      });
    } else {
      for (const [label, url] of entries) {
        frag.createEl('p', { text: label + ': ' }, (p) => {
          p.createEl('a', {
            text: url,
            href: url,
            cls: 'external-link',
            attr: { target: '_blank' }
          });
        });
      }
    }

    this.setContent(frag);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class MarketPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign(
      {
        tabOrder: [],
        showInstalledPlugins: false,
        showInstalledThemes: false,
        lightThemesOnly: false
      },
      await this.loadData()
    );

    this._market = null;
    this._marketPromise = null;
    this._marketManifests = new Map();
    this._marketManifestPromises = new Map();
    this._marketStats = null;
    this._marketStatsPromise = null;
    this._themeMarket = null;
    this._themeMarketPromise = null;
    this._themeStats = null;
    this._themeStatsPromise = null;
    this._themeMeta = null;
    this._themeMetaPromise = null;
    this._themeManifests = new Map();
    this._themeManifestPromises = new Map();

    this.registerView(MANAGER_VIEW, (leaf) => new MarketView(leaf, this));
    this.registerView(DETAIL_VIEW, (leaf) => new PluginsDetailView(leaf, this));
    this.registerView(THEME_DETAIL_VIEW, (leaf) => new ThemeDetailView(leaf, this));
    this.registerView(SETTINGS_VIEW, (leaf) => new PluginSettingsView(leaf, this));

    this.addRibbonIcon('store', 'Market', () => this.openManager('market'));

    this.addCommand({
      id: 'open-market',
      name: __nw('在侧边栏打开插件市场', "Open Plugin Market in sidebar"),
      callback: () => this.openManager('market')
    });

    this.addCommand({
      id: 'open-theme-market',
      name: __nw('在侧边栏打开主题市场', "Open Theme Market in sidebar"),
      callback: () => this.openManager('theme-market')
    });

    this.registerEvent(
      this.app.workspace.on('leaf-menu', (menu) => {
        menu.addItem((item) =>
          item
            .setTitle(__nw('打开 Market', "Open Market"))
            .setIcon('store')
            .onClick(() => this.openManager())
        );
      })
    );

    // 设置标签页会临时接管插件设置页的容器，需要和设置窗口互相交接
    this.patchSettingsOpen();
    this.patchSettingsClose();

    this.app.workspace.onLayoutReady(() => {
      void this.migrateManagerToRightSidebar();
    });
  }

  async migrateManagerToRightSidebar() {
    const workspace = this.app.workspace;
    const leaves = workspace.getLeavesOfType(MANAGER_VIEW);
    if (!leaves.length) return;

    const rightLeaf = leaves.find((leaf) => this.isInRightSidebar(leaf));
    if (rightLeaf) {
      for (const leaf of leaves) {
        if (leaf !== rightLeaf) {
          try {
            leaf.detach();
          } catch (e) {
            // ignore
          }
        }
      }
      return;
    }

    let state = null;
    try {
      const viewState = leaves[0].getViewState();
      state = viewState && viewState.state ? viewState.state : null;
    } catch (e) {
      state = null;
    }

    for (const leaf of leaves) {
      try {
        leaf.detach();
      } catch (e) {
        // ignore
      }
    }

    const leaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
    if (!leaf) return;

    await leaf.setViewState({
      type: MANAGER_VIEW,
      active: false,
      state: state || {}
    });
    window.setTimeout(() => this.placeTabAtRightmost(), 300);
  }

  onunload() {}

  async saveTabOrder(order) {
    this.settings = Object.assign({}, this.settings, { tabOrder: order });
    await this.saveData(this.settings);
  }

  async saveFilters(patch) {
    this.settings = Object.assign({}, this.settings, patch);
    await this.saveData(this.settings);
  }

  isPluginEnabled(id) {
    const plugins = this.app.plugins;
    if (!plugins) return false;
    if (plugins.enabledPlugins && typeof plugins.enabledPlugins.has === 'function') {
      return plugins.enabledPlugins.has(id);
    }
    return !!(plugins.plugins && plugins.plugins[id]);
  }

  async setPluginEnabled(id, enabled) {
    if (id === this.manifest.id) {
      new Notice(__nw('不能在这里禁用 Market 自身，请到 Obsidian 设置中操作。', "Market cannot disable itself here. Use Obsidian settings instead."));
      return false;
    }
    const plugins = this.app.plugins;
    try {
      if (enabled) {
        if (typeof plugins.enablePluginAndSave === 'function') {
          const ok = await plugins.enablePluginAndSave(id);
          if (ok === false) {
            new Notice(__nw('启用插件失败，请检查 Obsidian 版本或插件兼容性。', "Could not enable the plugin. Check the Obsidian version or plugin compatibility."));
            return false;
          }
        } else {
          await plugins.enablePlugin(id);
        }
      } else if (typeof plugins.disablePluginAndSave === 'function') {
        await plugins.disablePluginAndSave(id);
      } else {
        await plugins.disablePlugin(id);
      }
      return true;
    } catch (e) {
      console.error('[Market] toggle plugin failed', e);
      new Notice(__nw('操作失败：', "Operation failed: ") + errText(e));
      return false;
    }
  }

  async uninstall(id) {
    if (id === this.manifest.id) {
      new Notice(__nw('不能卸载正在运行的 Market。', "Cannot uninstall Market while it is running."));
      return false;
    }
    try {
      await this.app.plugins.uninstallPlugin(id);
      new Notice(__nw('插件已卸载。', "Plugin uninstalled."));
      return true;
    } catch (e) {
      console.error('[Market] uninstall failed', e);
      new Notice(__nw('卸载失败：', "Uninstall failed: ") + errText(e));
      return false;
    }
  }

  // 像 Function 插件那样，在标签页里显示插件设置（不弹原生设置窗口）
  async openPluginSettings(id) {
    const existing = this.app.workspace
      .getLeavesOfType(SETTINGS_VIEW)
      .find(
        (leaf) =>
          this.isInMainWorkspace(leaf) && this.leafHasPlugin(leaf, id, SETTINGS_VIEW)
      );

    if (existing) {
      this.app.workspace.revealLeaf(existing);
      return;
    }

    try {
      const leaf = this.createMainLeaf();
      await leaf.setViewState({
        type: SETTINGS_VIEW,
        active: true,
        state: { id }
      });
    } catch (e) {
      console.error('[Market] failed to open plugin settings view', e);
      new Notice(__nw('打开插件设置失败：', "Could not open plugin settings: ") + errText(e));
      this.openPluginSettingsModal(id);
    }
  }

  // 原生设置窗口（标签页方案失败时的兜底）
  openPluginSettingsModal(id) {
    try {
      const setting = this.app.setting;
      if (setting && typeof setting.openTabById === 'function') {
        setting.open();
        setting.openTabById(id);
        return;
      }
    } catch (e) {
      console.error('[Market] failed to open plugin settings', e);
    }
    new Notice(__nw('无法打开该插件的设置，请到 Obsidian 设置中查看。', "Could not open this plugin's settings here. Open them in Obsidian settings."));
  }

  // 跳转到 Function 插件的「快捷键」页面，并筛选出该插件的命令
  openHotkeysInFunction(id) {
    const fn =
      this.app.plugins &&
      this.app.plugins.plugins &&
      this.app.plugins.plugins.function;
    if (!fn || typeof fn.openManager !== 'function') {
      // 没装/没启用 Function 时退回原生设置的快捷键页面
      this.openHotkeysModal(id);
      return;
    }

    const focusPluginHotkeys = () => {
      const leaf = this.app.workspace.getLeavesOfType('function-view')[0];
      const view = leaf && leaf.view;
      if (!view) return;
      if (typeof view.setMode === 'function' && view.mode !== 'hotkeys') {
        view.setMode('hotkeys');
      }
      // 命令 id 形如 "<插件 id>:<命令>"，用插件 id 作为搜索词即可只留该插件的命令
      view.query = id;
      if (view.searchInput) view.searchInput.value = id;
      if (typeof view.render === 'function') view.render();
      else if (typeof view.renderList === 'function') view.renderList();
    };

    Promise.resolve(fn.openManager('hotkeys'))
      .then(focusPluginHotkeys)
      .catch((e) => {
        console.error('[Market] failed to open Function hotkeys page', e);
        new Notice(__nw('打开快捷键页面失败：', "Could not open the hotkeys page: ") + errText(e));
      });
  }

  // Function 不可用时的兜底：打开原生设置的快捷键页面并筛选该插件的命令
  openHotkeysModal(id) {
    const setting = this.app.setting;
    if (!setting) return;

    try {
      setting.open();
    } catch (e) {
      // ignore
    }

    const open = (attempt) => {
      try {
        const tab = setting.openTabById('hotkeys');
        if (tab && typeof tab.setQuery === 'function') {
          tab.setQuery(id);
          return;
        }
        if (tab) return;
      } catch (e) {
        // retry below
      }
      if (attempt < 5) {
        window.setTimeout(() => open(attempt + 1), 80);
      }
    };

    window.setTimeout(() => open(0), 0);
  }

  // 打开设置窗口会把标签页里正在显示的设置页容器拿走，关闭后通知标签页取回
  patchSettingsClose() {
    const app = this.app;
    const setting = app.setting;
    if (!setting || setting.__marketClosePatched) return;
    const original = setting.onClose;
    setting.onClose = function (...args) {
      try {
        return typeof original === 'function'
          ? original.apply(this, args)
          : undefined;
      } finally {
        window.setTimeout(() => {
          try {
            app.workspace.trigger('market:settings-closed');
          } catch (e) {
            // ignore
          }
        }, 0);
      }
    };
    setting.__marketClosePatched = true;
  }

  patchSettingsOpen() {
    const app = this.app;
    const setting = app.setting;
    if (!setting || setting.__marketOpenPatched) return;
    const plugin = this;
    const original = setting.onOpen;
    setting.onOpen = function (...args) {
      try {
        // 被标签页接管的容器此刻挂在视图里，设置窗口接管前先修复
        plugin.repairAllFrozenTabs();
      } catch (e) {
        // ignore
      }
      let result;
      try {
        result =
          typeof original === 'function'
            ? original.apply(this, args)
            : undefined;
      } finally {
        window.setTimeout(() => {
          try {
            if (plugin.repairAllFrozenTabs()) {
              const active = app.setting && app.setting.activeTab;
              if (active) active.renderTab();
            }
          } catch (e) {
            // ignore
          }
        }, 0);
      }
      return result;
    };
    setting.__marketOpenPatched = true;
  }

  repairAllFrozenTabs() {
    const setting = this.app.setting;
    if (!setting) return false;
    const tabs = (setting.pluginTabs || []).concat(setting.settingTabs || []);
    let repaired = false;
    for (const tab of tabs) {
      try {
        if (this.repairFrozenTab(tab)) repaired = true;
      } catch (e) {
        // ignore
      }
    }
    return repaired;
  }

  // 修复被设置窗口或标签页来回搬运后残留的两种损伤：
  //  - 被中断的页面切换动画把容器冻结在位移/半透明状态；
  //  - 在弹出窗口里创建的容器带着那个窗口的 Node 原型，createEl 会抛错。
  repairFrozenTab(tab) {
    if (!tab) return false;
    // 只处理声明式标签页：经典标签页可能在闭包里持有自己的容器（如 Terminal）
    if (!Array.isArray(tab.settingItems) || !tab.settingItems.length) {
      return false;
    }
    const el = tab.containerEl;
    if (!el || !el.isConnected || !el.classList) return false;
    if (el.classList.contains('dt-settings-tab-host')) return false;

    const wsDoc =
      (this.app.workspace.containerEl &&
        this.app.workspace.containerEl.ownerDocument) ||
      document;
    const win = wsDoc.defaultView || window;
    const mainCreate = win.Node.prototype.createEl;

    let frozen = false;
    try {
      const style = win.getComputedStyle(el);
      const transform = style.transform;
      const opacity = parseFloat(style.opacity);
      frozen =
        (!!transform && transform !== 'none') ||
        (Number.isFinite(opacity) && opacity < 0.999);
    } catch (e) {
      // ignore
    }

    let foreign = false;
    try {
      foreign = el.createEl !== mainCreate;
      if (!foreign) {
        for (const child of Array.from(el.children)) {
          if (child.createEl !== mainCreate) {
            foreign = true;
            break;
          }
        }
      }
    } catch (e) {
      foreign = true;
    }

    if (!frozen && !foreign) return false;

    if (frozen) {
      try {
        if (typeof el.getAnimations === 'function') {
          for (const anim of el.getAnimations()) {
            try {
              anim.cancel();
            } catch (e) {
              // ignore
            }
          }
        }
      } catch (e) {
        // ignore
      }
    }

    let next = el;
    if (frozen) {
      next = wsDoc.createElement('div');
      for (const cls of Array.from(el.classList)) {
        if (!cls.startsWith('dt-')) next.classList.add(cls);
      }
      for (const attr of Array.from(el.attributes)) {
        if (attr.name === 'class') continue;
        try {
          next.setAttribute(attr.name, attr.value);
        } catch (e) {
          // ignore
        }
      }
      next.style.removeProperty('transform');
      next.style.removeProperty('opacity');
      next.style.removeProperty('transition');
    }

    if (foreign) {
      // 树里每个 createEl 都坏了：清空后交给声明式渲染器在主文档里重建
      while (next.firstChild) next.removeChild(next.firstChild);
      tab.renderedItems = [];
    } else if (next !== el) {
      while (el.firstChild) next.appendChild(el.firstChild);
    }

    if (next !== el) {
      if (el.parentNode) el.parentNode.replaceChild(next, el);
      tab.containerEl = next;
    }
    return true;
  }

  invalidateMarketCaches() {
    // Drop every per-repo manifest so a manual refresh re-fetches versions
    // and "min Obsidian version" instead of showing the old release.
    this._marketManifests.clear();
    this._marketManifestPromises.clear();
    this._themeManifests.clear();
    this._themeManifestPromises.clear();
    this._themeMeta = null;
    this._themeMetaPromise = null;
  }

  // Cache-first: data is fetched once and kept until the user presses
  // Refresh, which passes force=true.
  async getMarket(force) {
    if (this._market && !force) return this._market;
    if (this._marketPromise) return this._marketPromise;

    this._marketPromise = (async () => {
      const res = await requestFresh(MARKET_URL);
      const data = JSON.parse(res.text);
      if (!Array.isArray(data)) throw new Error(__nw('插件市场数据格式不正确。', "Invalid plugin market data format."));
      this._market = data;
      return data;
    })();

    try {
      return await this._marketPromise;
    } catch (e) {
      // Keep the last good list usable when a refresh fails.
      if (this._market) {
        console.warn('[Market] refresh failed, using cached plugin list', e);
        return this._market;
      }
      throw e;
    } finally {
      this._marketPromise = null;
    }
  }

  async getMarketStats(force) {
    if (this._marketStats && !force) return this._marketStats;
    if (this._marketStatsPromise) return this._marketStatsPromise;

    this._marketStatsPromise = (async () => {
      const res = await requestFresh(MARKET_STATS_URL);
      const data = JSON.parse(res.text);
      if (!data || typeof data !== 'object') {
        throw new Error(__nw('插件市场统计数据格式不正确。', "Invalid plugin market statistics format."));
      }
      this._marketStats = data;
      return data;
    })();

    try {
      return await this._marketStatsPromise;
    } catch (e) {
      if (this._marketStats) {
        console.warn('[Market] stats refresh failed, using cached stats', e);
        return this._marketStats;
      }
      throw e;
    } finally {
      this._marketStatsPromise = null;
    }
  }

  async getRepo(id) {
    try {
      const market = await this.getMarket();
      const item = market.find((entry) => entry.id === id);
      return item ? item.repo : null;
    } catch (e) {
      return null;
    }
  }

  async fetchMarketManifest(item, force) {
    const validate = (manifest) => {
      if (!manifest || manifest.id !== item.id) {
        throw new Error(__nw('插件清单校验失败。', "Plugin manifest verification failed."));
      }
      return manifest;
    };
    const cached = this.getCachedMarketManifest(item.repo);
    if (cached && !force) {
      return validate(cached);
    }

    const pending = this._marketManifestPromises.get(item.repo);
    if (pending) return validate(await pending);

    const promise = (async () => {
      const res = await requestFresh(rawUrl(item.repo, 'manifest.json'));
      const manifest = JSON.parse(res.text);
      validate(manifest);
      this._marketManifests.set(item.repo, manifest);
      return manifest;
    })();

    this._marketManifestPromises.set(item.repo, promise);
    try {
      return validate(await promise);
    } catch (e) {
      if (cached) {
        console.warn('[Market] manifest refresh failed for ' + item.repo, e);
        return validate(cached);
      }
      throw e;
    } finally {
      this._marketManifestPromises.delete(item.repo);
    }
  }

  getCachedMarketManifest(repo) {
    return this._marketManifests.get(repo) || null;
  }

  async fetchReadme(repo) {
    try {
      const res = await requestFresh(rawUrl(repo, 'README.md'));
      return res.text;
    } catch (e) {
      const res = await requestFresh(rawUrl(repo, 'readme.md'));
      return res.text;
    }
  }

  async getThemeMarket(force) {
    if (this._themeMarket && !force) return this._themeMarket;
    if (this._themeMarketPromise) return this._themeMarketPromise;

    this._themeMarketPromise = (async () => {
      const res = await requestFresh(THEME_MARKET_URL);
      const data = JSON.parse(res.text);
      if (!Array.isArray(data)) throw new Error(__nw('主题市场数据格式不正确。', "Invalid theme market data format."));
      this._themeMarket = data;
      return data;
    })();

    try {
      return await this._themeMarketPromise;
    } catch (e) {
      if (this._themeMarket) {
        console.warn('[Market] theme refresh failed, using cached themes', e);
        return this._themeMarket;
      }
      throw e;
    } finally {
      this._themeMarketPromise = null;
    }
  }

  async getThemeStats(force) {
    if (this._themeStats && !force) return this._themeStats;
    if (this._themeStatsPromise) return this._themeStatsPromise;

    this._themeStatsPromise = (async () => {
      const res = await requestFresh(THEME_STATS_URL);
      const data = JSON.parse(res.text);
      if (!data || typeof data !== 'object') {
        throw new Error(__nw('主题统计数据格式不正确。', "Invalid theme statistics data format."));
      }
      this._themeStats = data;
      return data;
    })();

    try {
      return await this._themeStatsPromise;
    } catch (e) {
      if (this._themeStats) {
        console.warn('[Market] theme stats refresh failed, using cached stats', e);
        return this._themeStats;
      }
      throw e;
    } finally {
      this._themeStatsPromise = null;
    }
  }

  getCachedThemeManifest(repo) {
    return (this._themeManifests && this._themeManifests.get(repo)) || null;
  }

  async getThemeMeta(force) {
    if (this._themeMeta && !force) return this._themeMeta;
    if (this._themeMetaPromise) return this._themeMetaPromise;

    this._themeMetaPromise = (async () => {
      const fetchPage = async (page) => {
        const params = new URLSearchParams({
          q: '*',
          query_by: 'name,authors,short_desc',
          per_page: '250',
          page: String(page),
          filter_by: 'type:=theme',
          sort_by: 'latest_release_at(missing_values: last):desc,sort_id:asc'
        });
        const res = await requestUrl({
          url: cacheBust(`${COMMUNITY_SEARCH_URL}?${params.toString()}`),
          headers: {
            'X-TYPESENSE-API-KEY': COMMUNITY_SEARCH_KEY,
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache'
          }
        });
        const data = JSON.parse(res.text);
        if (!data || !Array.isArray(data.hits)) {
          throw new Error(__nw('主题元数据格式不正确。', 'Invalid theme metadata format.'));
        }
        return data;
      };

      const first = await fetchPage(1);
      const total = Number(first.found) || first.hits.length;
      const pageCount = Math.max(1, Math.ceil(total / 250));
      const rest = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, i) => fetchPage(i + 2))
      );

      const map = {};
      for (const page of [first, ...rest]) {
        for (const hit of page.hits) {
          const doc = hit && hit.document;
          if (!doc || !doc.name) continue;
          map[String(doc.name).toLowerCase()] = {
            updated: parseCommunityTime(doc.latest_release_at),
            published: parseCommunityTime(doc.created_at)
          };
        }
      }
      this._themeMeta = map;
      return map;
    })();

    try {
      return await this._themeMetaPromise;
    } catch (e) {
      if (this._themeMeta) {
        console.warn('[Market] theme metadata refresh failed, using cached data', e);
        return this._themeMeta;
      }
      throw e;
    } finally {
      this._themeMetaPromise = null;
    }
  }

  async fetchThemeManifest(repo, force) {
    const cached = this.getCachedThemeManifest(repo);
    if (cached && !force) {
      return cached;
    }
    if (this._themeManifestPromises.has(repo)) {
      return this._themeManifestPromises.get(repo);
    }

    const promise = (async () => {
      const res = await requestFresh(rawUrl(repo, 'manifest.json'));
      const manifest = JSON.parse(res.text);
      this._themeManifests.set(repo, manifest);
      return manifest;
    })();

    this._themeManifestPromises.set(repo, promise);
    try {
      return await promise;
    } catch (e) {
      if (cached) {
        console.warn('[Market] theme manifest refresh failed for ' + repo, e);
        return cached;
      }
      throw e;
    } finally {
      this._themeManifestPromises.delete(repo);
    }
  }

  async installThemeFromMarket(entry) {
    const css = this.app.customCss;
    if (!css || typeof css.installTheme !== 'function') {
      new Notice(__nw('当前 Obsidian 版本不支持主题安装。', "This Obsidian version does not support theme installation."));
      return false;
    }

    try {
      let version = null;
      try {
        const manifest = await this.fetchThemeManifest(entry.repo, true);
        version = manifest && manifest.version ? manifest.version : null;
      } catch (e) {
        version = null;
      }

      await css.installTheme({ name: entry.name, repo: entry.repo }, version);

      if (typeof css.readThemes === 'function') {
        try {
          await css.readThemes();
        } catch (e) {
          // ignore
        }
      }

      if (typeof css.isThemeInstalled === 'function' && !css.isThemeInstalled(entry.name)) {
        new Notice(__nw('主题安装失败，请检查网络或 Obsidian 版本。', "Theme installation failed. Check your network or Obsidian version."));
        return false;
      }

      new Notice(__nw(`已安装主题「${entry.name}」。`, `Installed theme "${entry.name}".`));
      return true;
    } catch (e) {
      console.error('[Market] failed to install theme', e);
      new Notice(__nw('主题安装失败：', "Theme installation failed: ") + errText(e));
      return false;
    }
  }


  async installFromMarket(item) {
    try {
      // Always install the freshly published manifest, not a cached one.
      const manifest = await this.fetchMarketManifest(item, true);
      const ok = await this.app.plugins.installPlugin(item.repo, manifest.version, manifest);
      if (!ok) return false;
      if (!this.isPluginEnabled(item.id)) {
        if (typeof this.app.plugins.enablePluginAndSave === 'function') {
          await this.app.plugins.enablePluginAndSave(item.id);
        } else {
          await this.app.plugins.enablePlugin(item.id);
        }
      }
      return true;
    } catch (e) {
      console.error('[Market] install failed', e);
      new Notice(__nw('安装失败：', "Installation failed: ") + errText(e));
      return false;
    }
  }


  isInRightSidebar(leaf) {
    if (!leaf) return false;
    if (leaf.containerEl && leaf.containerEl.closest('.mod-right-split')) {
      return true;
    }
    try {
      if (typeof leaf.getRoot === 'function') {
        return leaf.getRoot() === this.app.workspace.rightSplit;
      }
    } catch (e) {
      // ignore
    }
    return false;
  }


  async openManager(mode) {
    const workspace = this.app.workspace;
    const leaves = workspace.getLeavesOfType(MANAGER_VIEW);
    let leaf = leaves.find((candidate) => this.isInRightSidebar(candidate)) || null;
    let oldState = null;
    let createdNewTab = false;

    if (leaf) {
      for (const other of leaves) {
        if (other !== leaf) {
          try {
            other.detach();
          } catch (e) {
            // ignore
          }
        }
      }
    } else {
      if (leaves.length) {
        try {
          const state = leaves[0].getViewState();
          oldState = state && state.state ? state.state : null;
        } catch (e) {
          oldState = null;
        }
        for (const other of leaves) {
          try {
            other.detach();
          } catch (e) {
            // ignore
          }
        }
      }

      leaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
      if (leaf) {
        await leaf.setViewState({
          type: MANAGER_VIEW,
          active: true,
          state: oldState || {}
        });
        createdNewTab = true;
      }
    }

    if (!leaf) {
      new Notice(__nw('无法打开 Market。', "Could not open Market."));
      return;
    }

    if (mode) {
      if (typeof leaf.loadIfDeferred === 'function') {
        try {
          await leaf.loadIfDeferred();
        } catch (e) {
          // ignore
        }
      }
      if (leaf.view && typeof leaf.view.setMode === 'function') {
        leaf.view.setMode(mode);
      } else {
        this._pendingMode = mode;
      }
    }

    workspace.revealLeaf(leaf);

    // 只有新建标签页时才默认放到最右；已有标签页保留用户拖动后的位置
    if (createdNewTab) {
      window.setTimeout(() => this.placeTabAtRightmost(), 150);
      window.setTimeout(() => this.placeTabAtRightmost(), 700);
    }
  }


  placeTabAtRightmost() {
    const headers = Array.from(
      document.querySelectorAll('.workspace-split.mod-right-split .workspace-tab-header')
    );
    const ours = headers.find((el) => el.getAttribute('data-type') === MANAGER_VIEW);
    if (!ours || !ours.parentElement) return;

    const parent = ours.parentElement;
    const siblings = Array.from(
      parent.querySelectorAll(':scope > .workspace-tab-header')
    );
    const last = siblings[siblings.length - 1];
    if (last && last !== ours) {
      parent.insertBefore(ours, last.nextSibling);
    }
  }


  isInMainWorkspace(leaf) {
    if (!leaf || !leaf.containerEl) return true;
    return !leaf.containerEl.closest('.mod-left-split, .mod-right-split');
  }

  leafHasPlugin(leaf, id, viewType) {
    if (!leaf) return false;
    if (leaf.view && leaf.view.pluginId === id) return true;
    try {
      const state = leaf.getViewState && leaf.getViewState();
      if (state && state.type === viewType && state.state && state.state.id === id) {
        return true;
      }
    } catch (e) {
      // ignore
    }
    return false;
  }

  findMainTabGroup() {
    const workspace = this.app.workspace;
    let leaf = null;
    try {
      if (typeof workspace.getMostRecentLeaf === 'function') {
        leaf = workspace.getMostRecentLeaf(workspace.rootSplit);
      }
    } catch (e) {
      // ignore
    }

    const direct = leaf ? leaf.parent : null;
    let group = direct;
    let guard = 0;
    while (group && guard++ < 10) {
      if (typeof group.currentTab === 'number') return group;
      group = group.parent;
    }
    return direct;
  }

  createMainLeaf() {
    const workspace = this.app.workspace;
    try {
      const group = this.findMainTabGroup();
      if (group && typeof workspace.createLeafInTabGroup === 'function') {
        return workspace.createLeafInTabGroup(group);
      }
    } catch (e) {
      console.error('[Market] failed to create main leaf', e);
    }

    try {
      return workspace.getLeaf('tab');
    } catch (e) {
      return workspace.getLeaf(true);
    }
  }


  async openDetail(id, source, name) {
    const existing = this.app.workspace
      .getLeavesOfType(DETAIL_VIEW)
      .find(
        (leaf) =>
          this.isInMainWorkspace(leaf) && this.leafHasPlugin(leaf, id, DETAIL_VIEW)
      );

    if (existing) {
      this.app.workspace.revealLeaf(existing);
      // Re-render so an already-open detail tab still shows fresh data.
      if (existing.view && typeof existing.view.render === 'function') {
        existing.view.render();
      }
      return;
    }

    try {
      const leaf = this.createMainLeaf();
      await leaf.setViewState({
        type: DETAIL_VIEW,
        active: true,
        state: { id, source: source || 'market', name: name || '' }
      });
    } catch (e) {
      console.error('[Market] failed to open detail view', e);
      new Notice(__nw('打开插件详情失败：', "Could not open plugin details: ") + errText(e));
    }
  }


  leafHasTheme(leaf, name) {
    if (!leaf) return false;
    if (leaf.view && leaf.view.themeName === name) return true;
    try {
      const state = leaf.getViewState && leaf.getViewState();
      if (
        state &&
        state.type === THEME_DETAIL_VIEW &&
        state.state &&
        state.state.name === name
      ) {
        return true;
      }
    } catch (e) {
      // ignore
    }
    return false;
  }

  async openThemeDetail(name, repo) {
    const existing = this.app.workspace
      .getLeavesOfType(THEME_DETAIL_VIEW)
      .find(
        (leaf) => this.isInMainWorkspace(leaf) && this.leafHasTheme(leaf, name)
      );

    if (existing) {
      this.app.workspace.revealLeaf(existing);
      // Re-render so an already-open detail tab still shows fresh data.
      if (existing.view && typeof existing.view.render === 'function') {
        existing.view.render();
      }
      return;
    }

    try {
      const leaf = this.createMainLeaf();
      await leaf.setViewState({
        type: THEME_DETAIL_VIEW,
        active: true,
        state: { name, repo: repo || '' }
      });
    } catch (e) {
      console.error('[Market] failed to open theme detail view', e);
      new Notice(__nw('打开主题详情失败：', "Could not open theme details: ") + errText(e));
    }
  }
}


class MarketView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.mode = 'market';
    this.query = '';
    this.marketState = 'idle';
    this.marketData = null;
    this.marketStats = null;
    this.marketStatsState = 'idle';
    this.marketError = '';
    this.themeMarketState = 'idle';
    this.themeMarketData = null;
    this.themeStats = null;
    this.themeStatsState = 'idle';
    this.themeMeta = null;
    this.themeMetaState = 'idle';
    this.themeMarketError = '';
    this.searchInput = null;
    this.listEl = null;
    this.marketManifestObserver = null;
    this.themeObserver = null;
    this.marketSort = 'downloads';
    this.themeMarketSort = 'downloads';
    this.showInstalledPlugins = !!plugin.settings.showInstalledPlugins;
    this.showInstalledThemes = !!plugin.settings.showInstalledThemes;
    this.lightThemesOnly = !!plugin.settings.lightThemesOnly;
    this._draggedTab = null;
  }

  getOrderedTabs() {
    const saved =
      this.plugin.settings && Array.isArray(this.plugin.settings.tabOrder)
        ? this.plugin.settings.tabOrder
        : [];
    const map = new Map(DEFAULT_TABS);
    const out = [];

    for (const id of saved) {
      if (map.has(id)) {
        out.push([id, map.get(id)]);
        map.delete(id);
      }
    }
    for (const [id, label] of DEFAULT_TABS) {
      if (map.has(id)) out.push([id, label]);
    }

    return out;
  }

  onTabDragStart(event, id, tab) {
    this._draggedTab = id;
    tab.addClass('is-dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
    }
  }

  onTabDragEnd() {
    this._draggedTab = null;
    this.contentEl.querySelectorAll('.dt-tabs > .setting-group-filter').forEach((el) => {
      el.removeClass('is-dragging');
      el.removeClass('is-drop-before');
      el.removeClass('is-drop-after');
    });
  }

  onTabDragOver(event, id, tab) {
    if (!this._draggedTab || this._draggedTab === id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = tab.getBoundingClientRect();
    const before = event.clientX < rect.left + rect.width / 2;
    if (before) {
      tab.addClass('is-drop-before');
      tab.removeClass('is-drop-after');
    } else {
      tab.addClass('is-drop-after');
      tab.removeClass('is-drop-before');
    }
  }

  async onTabDrop(event, targetId, tabDefs) {
    event.preventDefault();
    const dragId = this._draggedTab;
    const targetEl = event.currentTarget;
    const rect =
      targetEl && targetEl.getBoundingClientRect
        ? targetEl.getBoundingClientRect()
        : null;
    const after = rect ? event.clientX >= rect.left + rect.width / 2 : false;

    this.onTabDragEnd();
    if (!dragId || dragId === targetId) return;

    const ids = tabDefs
      .map(([id]) => id)
      .filter((id) => id !== dragId);
    const targetIndex = ids.indexOf(targetId);
    if (targetIndex === -1) return;

    ids.splice(after ? targetIndex + 1 : targetIndex, 0, dragId);

    await this.plugin.saveTabOrder(ids);
    this.render();
  }

  getViewType() {
    return MANAGER_VIEW;
  }

  getDisplayText() {
    return 'Market';
  }

  getIcon() {
    return 'store';
  }

  getState() {
    return {
      mode: this.mode,
      marketSort: this.marketSort,
      themeMarketSort: this.themeMarketSort
    };
  }

  async setState(state) {
    if (state) {
      if (state.mode && MODES.includes(state.mode)) this.mode = state.mode;
      if (MARKET_SORTS.includes(state.marketSort)) {
        this.marketSort = state.marketSort;
      }
      if (MARKET_SORTS.includes(state.themeMarketSort)) {
        this.themeMarketSort = state.themeMarketSort;
      }
    }
    await super.setState(state);
    if (this.contentEl) this.render();
  }

  async onOpen() {
    if (this.plugin._pendingMode) {
      if (MODES.includes(this.plugin._pendingMode)) {
        this.mode = this.plugin._pendingMode;
      }
      this.plugin._pendingMode = null;
    }
    this.render();
  }

  async onClose() {
    if (this.marketManifestObserver) {
      this.marketManifestObserver.disconnect();
      this.marketManifestObserver = null;
    }
    if (this.themeObserver) {
      this.themeObserver.disconnect();
      this.themeObserver = null;
    }
    this.contentEl.empty();
  }

  setMode(mode, options) {
    if (!MODES.includes(mode)) return;
    if (this.mode !== mode) this.query = '';
    this.mode = mode;
    this.render();
    if (options && options.focusSearch) {
      window.setTimeout(() => {
        if (this.searchInput) {
          this.searchInput.focus();
          if (this.searchInput.select) this.searchInput.select();
        }
      }, 40);
    }
  }

  async render() {
    const root = this.contentEl;
    root.empty();
    root.addClass('dt-root');

    const toolbar = root.createDiv({ cls: 'dt-toolbar' });
    const tabs = toolbar.createDiv({ cls: 'dt-tabs' });

    const tabDefs = this.getOrderedTabs();

    for (const [id, label] of tabDefs) {
      const tab = tabs.createDiv({
        cls: 'setting-group-filter' + (this.mode === id ? ' is-active' : ''),
        attr: { tabIndex: 0, role: 'button' },
        text: label
      });
      tab.draggable = true;
      tab.addEventListener('click', () => this.setMode(id));
      tab.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.setMode(id);
        }
      });
      tab.addEventListener('dragstart', (event) =>
        this.onTabDragStart(event, id, tab)
      );
      tab.addEventListener('dragend', () => this.onTabDragEnd());
      tab.addEventListener('dragover', (event) =>
        this.onTabDragOver(event, id, tab)
      );
      tab.addEventListener('dragleave', () => {
        tab.removeClass('is-drop-before');
        tab.removeClass('is-drop-after');
      });
      tab.addEventListener('drop', (event) =>
        this.onTabDrop(event, id, tabDefs)
      );
    }

    const searchRow = root.createDiv({ cls: 'dt-search-row' });
    const searchWrap = searchRow.createDiv({ cls: 'dt-search-wrap' });
    const searchIcon = searchWrap.createDiv({ cls: 'dt-search-icon' });
    setIcon(searchIcon, 'search');

    this.searchInput = searchWrap.createEl('input', {
      cls: 'dt-search-input',
      attr: {
        type: 'search',
        spellcheck: 'false',
        placeholder:
          this.mode === 'theme-market' ? __nw('搜索主题市场…', "Search theme market…") : __nw('搜索插件市场…', "Search plugin market…")
      }
    });
    this.searchInput.value = this.query;
    this.searchInput.addEventListener('input', () => {
      this.query = this.searchInput.value;
      this.renderList();
    });

    const sortBtn = makeIconButton(searchRow, 'arrow-up-down', __nw('排序', "Sort"));
    sortBtn.addEventListener('click', (event) =>
      this.showSortMenu(
        event,
        this.mode === 'theme-market' ? 'theme' : 'plugin'
      )
    );

    const refreshBtn = makeIconButton(searchRow, 'refresh-cw', __nw('刷新', "Refresh"));
    refreshBtn.classList.add('dt-search-refresh');
    refreshBtn.addEventListener('click', () => this.refresh());

    this.renderFilterBar(root);

    this.listEl = root.createDiv({ cls: 'dt-list' });
    await this.renderList();
  }

  renderFilterBar(host) {
    const bar = host.createDiv({ cls: 'dt-filter-bar' });

    if (this.mode === 'market') {
      this.addFilterToggle(
        bar,
        __nw('仅显示已安装', "Show installed only"),
        this.showInstalledPlugins,
        async (value) => {
          this.showInstalledPlugins = value;
          await this.plugin.saveFilters({ showInstalledPlugins: value });
          this.renderList();
        }
      );
      return;
    }

    this.addFilterToggle(
      bar,
      __nw('仅显示已安装', "Show installed only"),
      this.showInstalledThemes,
      async (value) => {
        this.showInstalledThemes = value;
        await this.plugin.saveFilters({ showInstalledThemes: value });
        this.renderList();
      }
    );

    this.addFilterToggle(
      bar,
      __nw('仅限有浅色配色的主题', "Only themes with light mode"),
      this.lightThemesOnly,
      async (value) => {
        this.lightThemesOnly = value;
        await this.plugin.saveFilters({ lightThemesOnly: value });
        this.renderList();
      }
    );
  }

  addFilterToggle(host, name, value, onChange) {
    const setting = new Setting(host).setName(name);
    setting.settingEl.addClass('dt-filter-setting');
    setting.addToggle((toggle) => {
      toggle.setValue(value).onChange(onChange);
    });
  }

  async refresh() {
    // Re-fetch everything: clearing the plugin's caches makes the list, the
    // stats and the per-repo manifests all bypass their cached copies, which
    // also updates the detail views (they read the same caches).
    this.plugin.invalidateMarketCaches();

    if (this.mode === 'market') {
      this.plugin._market = null;
      this.plugin._marketStats = null;
      this.marketData = null;
      this.marketState = 'idle';
      this.marketStatsState = 'idle';
      await this.renderList(true, true);
      return;
    }

    if (this.mode === 'theme-market') {
      this.plugin._themeMarket = null;
      this.plugin._themeStats = null;
      this.themeMarketData = null;
      this.themeMarketState = 'idle';
      this.themeStatsState = 'idle';
      this.themeMeta = null;
      this.themeMetaState = 'idle';
      await this.renderList(true, true);
      return;
    }

    await this.renderList();
  }

  async renderList(force, keepScroll) {
    if (!this.listEl) return;
    const scrollTop = keepScroll ? this.listEl.scrollTop : 0;

    if (this.marketManifestObserver) {
      this.marketManifestObserver.disconnect();
      this.marketManifestObserver = null;
    }
    if (this.themeObserver) {
      this.themeObserver.disconnect();
      this.themeObserver = null;
    }
    this.listEl.empty();

    if (this.mode === 'theme-market') {
      await this.renderThemeMarket(force);
    } else {
      await this.renderMarket(force);
    }

    if (keepScroll && this.listEl) {
      this.listEl.scrollTop = scrollTop;
    }
  }

  themeFolder() {
    const css = this.app.customCss;
    if (css && typeof css.getThemeFolder === 'function') {
      try {
        return css.getThemeFolder();
      } catch (e) {
        // ignore
      }
    }
    return `${this.app.vault.configDir}/themes`;
  }

  themePath(name, info, legacy) {
    if (info && info.dir) return info.dir;
    const folder = this.themeFolder();
    return legacy ? `${folder}/${name}.css` : `${folder}/${name}`;
  }


  compareByName(a, b) {
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN', {
      numeric: true,
      sensitivity: 'base'
    });
  }

  sortPluginEntries(entries, sort) {
    const stats = this.marketStats || {};
    const items = entries.slice();
    const order = new Map((this.marketData || []).map((entry, index) => [entry.id, index]));
    const getRank = (entry) => (order.has(entry.id) ? order.get(entry.id) : -1);

    if (sort === 'name') {
      items.sort((a, b) => this.compareByName(a, b));
      return items;
    }

    if (sort === 'updated') {
      items.sort((a, b) => {
        const aStat = stats[a.id];
        const bStat = stats[b.id];
        const aTime = (aStat && aStat.updated) || 0;
        const bTime = (bStat && bStat.updated) || 0;
        return bTime - aTime || this.compareByName(a, b);
      });
      return items;
    }

    if (sort === 'published') {
      // community-plugins.json is appended in publication order, so a larger
      // index means a newer plugin.
      items.sort((a, b) => getRank(b) - getRank(a) || this.compareByName(a, b));
      return items;
    }

    items.sort((a, b) => {
      const aStat = stats[a.id];
      const bStat = stats[b.id];
      const aDownloads = (aStat && aStat.downloads) || 0;
      const bDownloads = (bStat && bStat.downloads) || 0;
      return bDownloads - aDownloads || this.compareByName(a, b);
    });
    return items;
  }

  sortThemeEntries(entries, sort) {
    const stats = this.themeStats || {};
    const meta = this.themeMeta || {};
    const items = entries.slice();
    const order = new Map(
      (this.themeMarketData || []).map((entry, index) => [
        String(entry.name || '').toLowerCase(),
        index
      ])
    );
    const getStat = (entry) => stats[entry.name] || null;
    const getMeta = (entry) => meta[String(entry.name || '').toLowerCase()] || null;
    const getRank = (entry) => {
      const key = String(entry.name || '').toLowerCase();
      return order.has(key) ? order.get(key) : -1;
    };
    const getDownloads = (entry) => {
      const stat = getStat(entry);
      if (!stat) return 0;
      return stat.download != null ? stat.download : stat.downloads || 0;
    };
    const getUpdated = (entry) => {
      const stat = getStat(entry);
      const info = getMeta(entry);
      return (stat && stat.updated) || (info && info.updated) || 0;
    };
    const getPublished = (entry) => {
      const info = getMeta(entry);
      return (info && info.published) || 0;
    };

    if (sort === 'name') {
      items.sort((a, b) => this.compareByName(a, b));
      return items;
    }

    if (sort === 'updated') {
      if (items.some((entry) => getUpdated(entry) > 0)) {
        items.sort(
          (a, b) =>
            getUpdated(b) - getUpdated(a) || this.compareByName(a, b)
        );
      } else {
        items.sort((a, b) => getRank(b) - getRank(a) || this.compareByName(a, b));
      }
      return items;
    }

    if (sort === 'published') {
      if (items.some((entry) => getPublished(entry) > 0)) {
        items.sort(
          (a, b) =>
            getPublished(b) - getPublished(a) || this.compareByName(a, b)
        );
      } else {
        items.sort((a, b) => getRank(b) - getRank(a) || this.compareByName(a, b));
      }
      return items;
    }

    items.sort(
      (a, b) => getDownloads(b) - getDownloads(a) || this.compareByName(a, b)
    );
    return items;
  }

  showSortMenu(event, kind) {
    const current = kind === 'theme' ? this.themeMarketSort : this.marketSort;
    const options = [
      ['downloads', __nw('按下载量', "By downloads")],
      ['updated', __nw('按更新时间', "By updated time")],
      ['published', __nw('按发布时间', "By published time")],
      ['name', __nw('按名称顺序', "By name")]
    ];

    const menu = new Menu();
    for (const [id, label] of options) {
      menu.addItem((item) => {
        item.setTitle(label);
        if (current === id) item.setChecked(true);
        item.onClick(() => {
          if (kind === 'theme') {
            this.themeMarketSort = id;
          } else {
            this.marketSort = id;
          }
          this.renderList();
        });
      });
    }
    menu.showAtMouseEvent(event);
  }

  async renderMarket(force) {
    let statsPromise = null;

    if (this.marketStatsState === 'idle' || force) {
      if (force) this.marketStats = null;
      this.marketStatsState = 'loading';
      statsPromise = this.plugin
        .getMarketStats(force)
        .then((stats) => {
          this.marketStats = stats;
          this.marketStatsState = 'ready';
        })
        .catch(() => {
          this.marketStats = null;
          this.marketStatsState = 'error';
        });
    }

    if (!this.marketData || force) {
      if (this.marketState === 'loading' && !force) {
        this.listEl.createDiv({ cls: 'dt-loading', text: __nw('正在获取插件市场数据…', "Fetching plugin market data…") });
        return;
      }

      this.marketState = 'loading';
      this.listEl.empty();
      this.listEl.createDiv({ cls: 'dt-loading', text: __nw('正在获取插件市场数据…', "Fetching plugin market data…") });

      try {
        this.marketData = await this.plugin.getMarket(force);
        this.marketState = 'ready';
      } catch (e) {
        this.marketState = 'error';
        this.marketError = errText(e);
        this.renderMarketError();
        return;
      }

      if (this.mode !== 'market') return;
      this.listEl.empty();
    }

    if (statsPromise) {
      statsPromise.then(() => {
        if (
          this.mode === 'market' &&
          this.marketState === 'ready' &&
          this.marketData
        ) {
          this.renderList();
        }
      });
    }

    const q = this.query.trim().toLowerCase();
    const manifests =
      (this.app.plugins && this.app.plugins.manifests) || {};
    const data = (this.marketData || []).filter(
      (entry) => !this.showInstalledPlugins || !!manifests[entry.id]
    );
    const filtered = q
      ? data.filter((entry) =>
          `${entry.name || ''} ${entry.id || ''} ${entry.author || ''} ${
            entry.description || ''
          }`
            .toLowerCase()
            .includes(q)
        )
      : data;

    if (!filtered.length) {
      emptyBlock(this.listEl, __nw('未找到匹配的插件。', "No matching plugins found."));
      return;
    }

    const sorted = this.sortPluginEntries(filtered, this.marketSort);
    const limit = 120;
    for (const entry of sorted.slice(0, limit)) {
      this.renderMarketRow(entry);
    }

    if (sorted.length > limit) {
      this.listEl.createDiv({
        cls: 'dt-note',
        text: __nw(`只显示前 ${limit} 个结果，继续输入关键词可以缩小范围。`, `Showing the first ${limit} results. Type more keywords to narrow them down.`)
      });
    }
  }

  renderMarketError() {
    this.listEl.empty();
    const box = emptyBlock(
      this.listEl,
      __nw('无法获取插件市场数据。', "Could not fetch plugin market data."),
      this.marketError + __nw('（需要能够访问 GitHub。）', " (Requires access to GitHub.)")
    );
    const retry = box.createEl('button', { cls: 'dt-btn', text: __nw('重试', "Retry") });
    retry.addEventListener('click', async () => {
      this.marketState = 'idle';
      this.marketData = null;
      await this.renderList(true);
    });
  }

  renderMarketRow(entry) {
    const installed = !!(this.app.plugins.manifests && this.app.plugins.manifests[entry.id]);

    const row = this.listEl.createDiv({
      cls: 'dt-row dt-market-row',
      attr: { 'aria-label': entry.id }
    });
    const main = row.createDiv({ cls: 'dt-row-main' });

    const titleLine = main.createDiv({ cls: 'dt-title-line' });
    titleLine.createSpan({ cls: 'dt-name', text: entry.name || entry.id });
    if (installed) {
      titleLine.createSpan({ cls: 'dt-badge', text: __nw('已安装', "Installed") });
    }

    main.createDiv({
      cls: 'dt-meta',
      text: __nw('作者：', "Author: ") + (entry.author || __nw('未知', "Unknown"))
    });

    main.createDiv({
      cls: 'dt-meta dt-market-version',
      text: __nw('版本：加载中…', "Version: loading…")
    });

    const repoLine = main.createDiv({ cls: 'dt-meta dt-market-repo' });
    repoLine.createSpan({ text: __nw('GitHub 仓库地址：', "GitHub repository: ") });
    repoLine.createSpan({
      cls: 'dt-market-repo-text',
      text: 'https://github.com/' + entry.repo
    });

    const stat = this.marketStats && this.marketStats[entry.id];
    if (stat) {
      const statsEl = main.createDiv({ cls: 'dt-stats' });
      if (stat.downloads) {
        const downloadEl = statsEl.createDiv({ cls: 'dt-stat' });
        const iconEl = downloadEl.createDiv({ cls: 'dt-stat-icon' });
        setIcon(iconEl, 'download-cloud');
        downloadEl.createSpan({
          cls: 'dt-stat-text',
          text: formatDownloads(stat.downloads)
        });
      }
      const updated = formatUpdated(stat.updated);
      if (updated) {
        statsEl.createSpan({
          cls: 'dt-stat-text dt-updated',
          text: __nw('更新于 ', "Updated ") + updated
        });
      }
    }

    main.createDiv({
      cls: 'dt-meta dt-market-min-version',
      text: __nw('最低 Obsidian 版本：加载中…', "Min Obsidian version: loading…")
    });
    this.observeMarketManifest(entry, main);

    if (entry.description) {
      main.createDiv({ cls: 'dt-desc', text: entry.description });
    }

    const action = row.createDiv({ cls: 'dt-row-action' });
    const btn = action.createEl('button', {
      cls: 'dt-btn' + (installed ? ' dt-btn-danger' : ''),
      attr: { type: 'button' },
      text: installed ? __nw('卸载', "Uninstall") : __nw('安装', "Install")
    });

    btn.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true;
      btn.setText(installed ? __nw('卸载中…', "Uninstalling…") : __nw('安装中…', "Installing…"));

      let ok = false;
      if (installed) {
        ok = await this.plugin.uninstall(entry.id);
      } else {
        ok = await this.plugin.installFromMarket(entry);
      }

      if (this.mode !== 'market') return;
      await this.renderList();
      if (!ok) return;
    });

    main.addEventListener('click', () =>
      this.plugin.openDetail(entry.id, 'market', entry.name)
    );
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      this.plugin.openDetail(entry.id, 'market', entry.name);
    });
  }

  observeMarketManifest(entry, el) {
    const cached = this.plugin.getCachedMarketManifest(entry.repo);
    if (cached) {
      // Manifest data only changes on Refresh or install, when the cache is
      // cleared; keep showing the cached version until then.
      this.setMarketManifestText(el, cached);
      return;
    }

    if (typeof IntersectionObserver !== 'function') {
      this.loadMarketManifest(entry, el);
      return;
    }

    if (!this.marketManifestObserver) {
      this.marketManifestObserver = new IntersectionObserver(
        (records) => {
          for (const record of records) {
            if (!record.isIntersecting) continue;
            const target = record.target;
            if (this.marketManifestObserver) {
              this.marketManifestObserver.unobserve(target);
            }
            const repo = target.getAttribute('data-market-repo');
            const item = (this.marketData || []).find(
              (marketItem) => marketItem.repo === repo
            );
            if (item) this.loadMarketManifest(item, target);
          }
        },
        { root: this.listEl, rootMargin: '150px' }
      );
    }

    el.setAttribute('data-market-repo', entry.repo);
    this.marketManifestObserver.observe(el);
  }

  loadMarketManifest(entry, el) {
    this.plugin
      .fetchMarketManifest(entry)
      .then((manifest) => {
        if (el.isConnected) this.setMarketManifestText(el, manifest);
      })
      .catch((error) => {
        console.warn(
          '[Market] failed to load plugin market manifest',
          entry.id,
          error
        );
        if (el.isConnected) this.setMarketManifestText(el, null, true);
      });
  }

  setMarketManifestText(el, manifest, failed) {
    const versionEl = el.querySelector('.dt-market-version');
    const minVersionEl = el.querySelector('.dt-market-min-version');
    if (!versionEl || !minVersionEl) return;

    versionEl.setText(
      __nw('版本：', "Version: ") + (failed ? __nw('获取失败', "Failed to fetch") : (manifest && manifest.version) || __nw('未知', "Unknown"))
    );
    minVersionEl.setText(
      __nw('最低 Obsidian 版本：', "Min Obsidian version: ") +
        (failed
          ? __nw('获取失败', "Failed to fetch")
          : (manifest && manifest.minAppVersion) || __nw('未声明', "Not specified"))
    );
  }

  async renderThemeMarket(force) {
    let statsPromise = null;

    if (this.themeStatsState === 'idle' || force) {
      if (force) this.themeStats = null;
      this.themeStatsState = 'loading';
      statsPromise = this.plugin
        .getThemeStats(force)
        .then((stats) => {
          this.themeStats = stats;
          this.themeStatsState = 'ready';
        })
        .catch(() => {
          this.themeStats = null;
          this.themeStatsState = 'error';
        });
    }

    if (!this.themeMarketData || force) {
      if (this.themeMarketState === 'loading' && !force) {
        this.listEl.createDiv({ cls: 'dt-loading', text: __nw('正在获取主题市场数据…', "Fetching theme market data…") });
        return;
      }

      this.themeMarketState = 'loading';
      this.listEl.empty();
      this.listEl.createDiv({ cls: 'dt-loading', text: __nw('正在获取主题市场数据…', "Fetching theme market data…") });

      try {
        this.themeMarketData = await this.plugin.getThemeMarket(force);
        this.themeMarketState = 'ready';
      } catch (e) {
        this.themeMarketState = 'error';
        this.themeMarketError = errText(e);
        this.renderThemeMarketError();
        return;
      }

      if (this.mode !== 'theme-market') return;
      this.listEl.empty();
    }

    if (!statsPromise && this.themeStatsState === 'loading') {
      this.listEl.empty();
      this.listEl.createDiv({
        cls: 'dt-loading',
        text: __nw('正在获取主题市场数据…', "Fetching theme market data…")
      });
      return;
    }

    if (statsPromise) {
      this.listEl.empty();
      this.listEl.createDiv({
        cls: 'dt-loading',
        text: __nw('正在获取主题市场数据…', "Fetching theme market data…")
      });
      await statsPromise;
      if (this.mode !== 'theme-market') return;
      this.listEl.empty();
    }

    if (this.themeMarketSort === 'updated' || this.themeMarketSort === 'published') {
      if (this.themeMetaState === 'idle' || force) {
        if (force) this.themeMeta = null;
        this.themeMetaState = 'loading';
        this.listEl.empty();
        this.listEl.createDiv({
          cls: 'dt-loading',
          text: __nw('正在获取主题市场数据…', "Fetching theme market data…")
        });
        try {
          this.themeMeta = await this.plugin.getThemeMeta(force);
          this.themeMetaState = 'ready';
        } catch (e) {
          this.themeMeta = null;
          this.themeMetaState = 'error';
        }
        if (this.mode !== 'theme-market') return;
        this.listEl.empty();
      }
    }

    const q = this.query.trim().toLowerCase();
    const css = this.app.customCss;
    const themeMap = (css && css.themes) || {};
    const oldThemes = (css && css.oldThemes) || [];
    const data = (this.themeMarketData || [])
      .filter((entry) => entry && entry.name && entry.repo && !entry.legacy)
      .filter((entry) => {
        if (this.showInstalledThemes) {
          const installed =
            Object.hasOwn(themeMap, entry.name) ||
            oldThemes.includes(entry.name);
          if (!installed) return false;
        }
        if (
          this.lightThemesOnly &&
          !(Array.isArray(entry.modes) && entry.modes.includes('light'))
        ) {
          return false;
        }
        return true;
      });
    const filtered = q
      ? data.filter((entry) =>
          `${entry.name || ''} ${entry.author || ''} ${entry.repo || ''} ${
            Array.isArray(entry.modes) ? entry.modes.join(' ') : ''
          }`
            .toLowerCase()
            .includes(q)
        )
      : data;

    if (!filtered.length) {
      emptyBlock(this.listEl, __nw('未找到匹配的主题。', "No matching themes found."));
      return;
    }

    const sorted = this.sortThemeEntries(filtered, this.themeMarketSort);
    const limit = 120;
    for (const entry of sorted.slice(0, limit)) {
      this.renderThemeMarketRow(entry);
    }

    if (sorted.length > limit) {
      this.listEl.createDiv({
        cls: 'dt-note',
        text: __nw(`只显示前 ${limit} 个结果，继续输入关键词可以缩小范围。`, `Showing the first ${limit} results. Type more keywords to narrow them down.`)
      });
    }
  }

  renderThemeMarketError() {
    this.listEl.empty();
    const box = emptyBlock(
      this.listEl,
      __nw('无法获取主题市场数据。', "Could not fetch theme market data."),
      this.themeMarketError + __nw('（需要能够访问 GitHub 和 obsidian.md。）', " (Requires access to GitHub and obsidian.md.)")
    );
    const retry = box.createEl('button', { cls: 'dt-btn', text: __nw('重试', "Retry") });
    retry.addEventListener('click', async () => {
      this.themeMarketState = 'idle';
      this.themeMarketData = null;
      this.themeStatsState = 'idle';
      this.themeStats = null;
      await this.renderList(true);
    });
  }

  renderThemeMarketRow(entry) {
    const css = this.app.customCss;
    const map = (css && css.themes) || {};
    const installed =
      !!css &&
      (Object.hasOwn(map, entry.name) || (css.oldThemes || []).includes(entry.name));
    const active = !!css && css.theme === entry.name;
    const stat = this.themeStats && this.themeStats[entry.name];

    const row = this.listEl.createDiv({
      cls: 'dt-row dt-market-row dt-theme-market-row',
      attr: { 'aria-label': entry.name }
    });
    const main = row.createDiv({ cls: 'dt-row-main' });
    main.addEventListener('click', () =>
      this.plugin.openThemeDetail(entry.name, entry.repo)
    );

    const titleLine = main.createDiv({ cls: 'dt-title-line' });
    titleLine.createSpan({ cls: 'dt-name', text: entry.name });
    if (active) {
      titleLine.createSpan({ cls: 'dt-badge', text: __nw('使用中', "In use") });
    } else if (installed) {
      titleLine.createSpan({ cls: 'dt-badge', text: __nw('已安装', "Installed") });
    }

    main.createDiv({
      cls: 'dt-meta',
      text: __nw('作者：', "Author: ") + (entry.author || __nw('未知', "Unknown"))
    });

    const versionEl = main.createDiv({
      cls: 'dt-meta',
      text: __nw('版本：加载中…', "Version: loading…")
    });
    this.observeThemeVersion(entry, versionEl);

    const repoLine = main.createDiv({ cls: 'dt-meta dt-theme-repo' });
    repoLine.createSpan({ text: __nw('GitHub 仓库地址：', "GitHub repository: ") });
    const repoUrl = 'https://github.com/' + entry.repo;
    repoLine.createSpan({ cls: 'dt-theme-repo-text', text: repoUrl });

    if (stat) {
      const statsEl = main.createDiv({ cls: 'dt-stats' });
      const downloads =
        stat.download != null ? stat.download : stat.downloads;
      if (downloads) {
        const downloadEl = statsEl.createDiv({ cls: 'dt-stat' });
        const iconEl = downloadEl.createDiv({ cls: 'dt-stat-icon' });
        setIcon(iconEl, 'download-cloud');
        downloadEl.createSpan({
          cls: 'dt-stat-text',
          text: formatDownloads(downloads)
        });
      }
      const updated = formatUpdated(stat.updated);
      if (updated) {
        statsEl.createSpan({
          cls: 'dt-stat-text dt-updated',
          text: __nw('更新于 ', "Updated ") + updated
        });
      }
    }

    if (Array.isArray(entry.modes) && entry.modes.length) {
      const modes = entry.modes.map((mode) =>
        mode === 'dark' ? __nw('深色', "Dark") : mode === 'light' ? __nw('浅色', "Light") : mode
      );
      main.createDiv({
        cls: 'dt-meta',
        text: __nw('支持：', "Supports: ") + modes.join(' / ')
      });
    }

    const action = row.createDiv({ cls: 'dt-row-action' });
    const btn = action.createEl('button', {
      cls: 'dt-btn' + (installed ? ' dt-btn-danger' : ''),
      attr: { type: 'button' },
      text: installed ? __nw('删除', "Delete") : __nw('安装', "Install")
    });

    btn.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (btn.disabled) return;

      if (installed) {
        new ConfirmModal(this.app, {
          title: __nw(`删除主题 ${entry.name}？`, `Delete theme ${entry.name}?`),
          message: __nw('主题文件夹会被删除，操作无法撤销。', "The theme folder will be deleted. This cannot be undone."),
          confirmText: __nw('删除', "Delete"),
          onConfirm: async () => {
            try {
              await css.removeTheme(entry.name);
            } catch (e) {
              new Notice(__nw('删除失败：', "Delete failed: ") + errText(e));
            }
            await this.renderList();
          }
        }).open();
        return;
      }

      btn.disabled = true;
      btn.setText(__nw('安装中…', "Installing…"));
      const ok = await this.plugin.installThemeFromMarket(entry);
      if (!ok) {
        btn.disabled = false;
        btn.setText(__nw('安装', "Install"));
        return;
      }
      await this.renderList();
    });

    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      this.showThemeMarketMenu(event, entry, installed);
    });
  }

  observeThemeVersion(entry, el) {
    const cached = this.plugin.getCachedThemeManifest(entry.repo);
    if (cached) {
      // Manifest data only changes on Refresh or install, when the cache is
      // cleared; keep showing the cached version until then.
      this.setThemeVersionText(el, entry, cached);
      return;
    }

    if (typeof IntersectionObserver !== 'function') {
      this.loadThemeVersion(entry, el);
      return;
    }

    if (!this.themeObserver) {
      this.themeObserver = new IntersectionObserver(
        (records) => {
          for (const record of records) {
            if (!record.isIntersecting) continue;
            const target = record.target;
            if (this.themeObserver) this.themeObserver.unobserve(target);
            const name = target.getAttribute('data-theme-name');
            const repo = target.getAttribute('data-theme-repo');
            const item = (this.themeMarketData || []).find(
              (theme) =>
                (name && theme.name === name) || (!name && theme.repo === repo)
            );
            if (item) this.loadThemeVersion(item, target);
          }
        },
        { root: this.listEl, rootMargin: '150px' }
      );
    }

    el.setAttribute('data-theme-name', entry.name);
    el.setAttribute('data-theme-repo', entry.repo);
    this.themeObserver.observe(el);
  }

  loadThemeVersion(entry, el) {
    this.plugin
      .fetchThemeManifest(entry.repo)
      .then((manifest) => {
        if (el.isConnected) this.setThemeVersionText(el, entry, manifest);
      })
      .catch(() => {
        if (el.isConnected) this.setThemeVersionText(el, entry, null);
      });
  }

  setThemeVersionText(el, entry, manifest) {
    const css = this.app.customCss;
    const info =
      css && css.themes ? css.themes[entry.name] || null : null;
    const installedVersion = info && info.version ? info.version : null;

    if (manifest && manifest.version) {
      let text = __nw('版本：', "Version: ") + manifest.version;
      if (installedVersion && installedVersion !== manifest.version) {
        text += __nw('（已安装：', " (installed: ") + installedVersion + __nw('）', ")");
      }
      el.setText(text);
      return;
    }

    if (installedVersion) {
      el.setText(__nw('版本：', "Version: ") + installedVersion);
      return;
    }

    el.setText(__nw('版本：未知', "Version: unknown"));
  }

  showThemeMarketMenu(event, entry, installed) {
    const css = this.app.customCss;
    const menu = new Menu();

    menu.addItem((item) =>
      item
        .setTitle(__nw('查看详情', "View details"))
        .setIcon('info')
        .onClick(() => this.plugin.openThemeDetail(entry.name, entry.repo))
    );

    if (!installed) {
      menu.addItem((item) =>
        item
          .setTitle(__nw('安装', "Install"))
          .setIcon('download')
          .onClick(async () => {
            const ok = await this.plugin.installThemeFromMarket(entry);
            if (ok) await this.renderList();
          })
      );
    }

    if (installed) {
      if (Platform.isDesktopApp) {
        const info = (css.themes && css.themes[entry.name]) || null;
        menu.addItem((menuItem) =>
          menuItem
            .setTitle(__nw('在系统资源管理器中显示', "Show in system explorer"))
            .setIcon('folder-open')
            .onClick(() => {
              if (typeof this.app.showInFolder === 'function') {
                this.app.showInFolder(
                  this.themePath(entry.name, info, !info)
                );
              }
            })
        );
      }

      menu.addSeparator();
      menu.addItem((menuItem) => {
        menuItem.setTitle(__nw('删除主题', "Delete theme")).setIcon('trash-2');
        if (typeof menuItem.setWarning === 'function') menuItem.setWarning(true);
        menuItem.onClick(() => {
          new ConfirmModal(this.app, {
            title: __nw(`删除主题 ${entry.name}？`, `Delete theme ${entry.name}?`),
            message: __nw('主题文件夹会被删除，操作无法撤销。', "The theme folder will be deleted. This cannot be undone."),
            confirmText: __nw('删除', "Delete"),
            onConfirm: async () => {
              try {
                await css.removeTheme(entry.name);
              } catch (e) {
                new Notice(__nw('删除失败：', "Delete failed: ") + errText(e));
              }
              await this.renderList();
            }
          }).open();
        });
      });
    }

    menu.showAtMouseEvent(event);
  }
}



class PluginsDetailView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.pluginId = '';
    this.source = 'market';
    this.displayName = '';
  }

  getViewType() {
    return DETAIL_VIEW;
  }

  getDisplayText() {
    const manifest = this.app.plugins.manifests && this.app.plugins.manifests[this.pluginId];
    const name = this.displayName || (manifest && manifest.name) || '';
    return name ? name + __nw(' 详情', " details") : __nw('插件详情', "Plugin details");
  }

  getIcon() {
    return 'info';
  }

  getState() {
    return { id: this.pluginId, source: this.source, name: this.displayName };
  }

  updateTabTitle(name) {
    if (name) this.displayName = name;
    if (!this.displayName) {
      const manifest = this.app.plugins.manifests && this.app.plugins.manifests[this.pluginId];
      if (manifest && manifest.name) this.displayName = manifest.name;
    }
    try {
      if (this.leaf && typeof this.leaf.updateHeader === 'function') {
        this.leaf.updateHeader();
      }
    } catch (e) {
      // ignore
    }
  }

  async setState(state) {
    if (state) {
      if (state.id) this.pluginId = state.id;
      if (state.source) this.source = state.source;
      if (state.name) this.displayName = state.name;
    }
    await super.setState(state);
    this.updateTabTitle();
    window.setTimeout(() => this.updateTabTitle(), 60);
    if (this.pluginId && this.contentEl) this.render();
  }

  async onOpen() {
    if (this.pluginId) this.render();
  }

  async onClose() {
    this.contentEl.empty();
    this._readmeCache = null;
  }

  async render(options) {
    const refresh = !options || options.refresh !== false;
    const autoRefresh = !!(options && options.refresh === false);
    const root = this.contentEl;
    // 后台自动重绘时保留滚动位置，避免页面跳动
    const scroller = root.closest('.view-content') || root.parentElement;
    const prevScroll = autoRefresh && scroller ? scroller.scrollTop : 0;
    root.empty();
    root.addClass('dt-detail');
    root.addClass('dt-detail-view');

    if (!this.pluginId) {
      emptyBlock(root, __nw('没有指定插件。', "No plugin specified."));
      return;
    }

    // Capture the id up front: setState can render a different plugin while
    // this async body is awaiting network data.
    const pluginId = this.pluginId;
    const token = (this._renderToken = (this._renderToken || 0) + 1);

    const installed = this.app.plugins.manifests
      ? this.app.plugins.manifests[pluginId] || null
      : null;

    const cachedMarket = Array.isArray(this.plugin._market)
      ? this.plugin._market
      : null;
    let marketItem = cachedMarket
      ? cachedMarket.find((entry) => entry.id === pluginId) || null
      : null;
    let marketManifest = marketItem
      ? this.plugin.getCachedMarketManifest(marketItem.repo)
      : null;

    // With cached data the page paints immediately and refreshes in the
    // background; without it, wait for the first fetch.
    if (!installed && !marketItem) {
      root.createDiv({
        cls: 'dt-loading',
        text: __nw('正在加载插件信息…', "Loading plugin information…")
      });
      try {
        const market = await this.plugin.getMarket();
        marketItem = market.find((entry) => entry.id === pluginId) || null;
      } catch (e) {
        marketItem = null;
      }
      if (marketItem) {
        try {
          marketManifest = await this.plugin.fetchMarketManifest(marketItem);
        } catch (e) {
          marketManifest = this.plugin.getCachedMarketManifest(marketItem.repo);
        }
      }
      if (!root.isConnected || pluginId !== this.pluginId || token !== this._renderToken) return;
      root.empty();
    }

    if (!installed && !marketItem) {
      emptyBlock(
        root,
        __nw('没有找到这个插件。', "Plugin not found."),
        __nw('它可能已从社区插件列表中移除，稍后可以再试。', "It may have been removed from the community plugin list. Try again later.")
      );
      return;
    }

    const name =
      (marketItem && marketItem.name) ||
      (installed && installed.name) ||
      pluginId;
    this.updateTabTitle(name);
    const installedVersion =
      installed && installed.version ? installed.version : null;
    const latestVersion =
      marketManifest && marketManifest.version ? marketManifest.version : null;
    const version = latestVersion || installedVersion;
    const author =
      (marketItem && marketItem.author) ||
      (installed && installed.author) ||
      __nw('未知', "Unknown");
    const authorUrl =
      (marketItem && marketItem.authorUrl) ||
      (marketManifest && marketManifest.authorUrl) ||
      (installed && installed.authorUrl) ||
      null;
    const description =
      (marketItem && marketItem.description) ||
      (installed && installed.description) ||
      '';
    const header = root.createDiv({ cls: 'dt-detail-header' });
    const titleWrap = header.createDiv({ cls: 'dt-detail-title-wrap' });
    titleWrap.createDiv({ cls: 'dt-detail-title', text: name });

    const fundingUrl =
      (marketItem && marketItem.fundingUrl) ||
      (installed && installed.fundingUrl) ||
      (marketManifest && marketManifest.fundingUrl) ||
      null;

    const info = root.createDiv({ cls: 'dt-detail-info' });

    const downloadsEl = info.createDiv({ cls: 'dt-detail-downloads' });
    info.createDiv({
      cls: 'dt-detail-line',
      text:
        __nw('版本：', "Version: ") +
        (version || __nw('未知', "Unknown")) +
        (installedVersion && version && installedVersion !== version
          ? __nw('（当前已安装版本：', " (currently installed: ") +
            installedVersion +
            __nw('）', ")")
          : '')
    });
    const authorLine = info.createDiv({ cls: 'dt-detail-line' });
    authorLine.createSpan({ text: __nw('作者：', "Author: ") });
    if (authorUrl && author !== __nw('未知', "Unknown")) {
      authorLine.createEl('a', {
        cls: 'dt-detail-author-link external-link',
        text: author,
        href: authorUrl,
        attr: { target: '_blank', rel: 'noopener' }
      });
    } else {
      authorLine.createSpan({ text: author });
    }

    const repoEl = info.createDiv({ cls: 'dt-detail-line dt-detail-repo' });
    repoEl.createSpan({ text: __nw('GitHub 仓库地址：加载中…', "GitHub repository: loading…") });

    const updatedEl = info.createDiv({ cls: 'dt-detail-line dt-detail-updated' });

    if (description) {
      root.createDiv({ cls: 'dt-detail-desc', text: description });
    }

    const actions = root.createDiv({ cls: 'dt-detail-actions' });

    if (installed) {
      const enabled = this.plugin.isPluginEnabled(this.pluginId);

      const settingsBtn = actions.createEl('button', {
        cls: 'dt-btn',
        text: __nw('选项', "Options")
      });
      settingsBtn.addEventListener('click', () => this.plugin.openPluginSettings(this.pluginId));

      // 与原生一致：只有注册了命令的插件才显示快捷键按钮
      const hasCommands = Object.keys(this.app.commands.commands || {}).some(
        (cid) => cid.startsWith(this.pluginId + ':')
      );
      if (hasCommands) {
        const hotkeysBtn = actions.createEl('button', {
          cls: 'dt-btn',
          text: __nw('快捷键', "Hotkeys")
        });
        hotkeysBtn.addEventListener('click', () =>
          this.plugin.openHotkeysInFunction(this.pluginId)
        );
      }

      const toggleBtn = actions.createEl('button', {
        cls: 'dt-btn',
        text: enabled ? __nw('禁用', "Disable") : __nw('启用', "Enable")
      });
      toggleBtn.addEventListener('click', async () => {
        const ok = await this.plugin.setPluginEnabled(this.pluginId, !enabled);
        if (ok) await this.render();
      });

      const uninstallBtn = actions.createEl('button', {
        cls: 'dt-btn dt-btn-danger',
        text: __nw('卸载', "Uninstall")
      });
      uninstallBtn.addEventListener('click', () => {
        new ConfirmModal(this.app, {
          title: __nw(`卸载 ${name}？`, `Uninstall ${name}?`),
          message: __nw('插件的文件夹和配置数据会被删除，操作无法撤销。', "The plugin folder and its configuration data will be deleted. This cannot be undone."),
          confirmText: __nw('卸载', "Uninstall"),
          onConfirm: async () => {
            const ok = await this.plugin.uninstall(this.pluginId);
            if (ok) await this.render();
          }
        }).open();
      });
    } else {
      const installBtn = actions.createEl('button', {
        cls: 'dt-btn mod-cta',
        text: __nw('安装', "Install")
      });
      installBtn.addEventListener('click', async () => {
        if (installBtn.disabled) return;
        installBtn.disabled = true;
        installBtn.setText(__nw('安装中…', "Installing…"));
        const ok = await this.plugin.installFromMarket(marketItem);
        if (ok) {
          new Notice(__nw('安装完成。', "Installation complete."));
          await this.render();
        } else {
          installBtn.disabled = false;
          installBtn.setText(__nw('安装', "Install"));
        }
      });
    }

    const copyBtn = actions.createEl('button', {
      cls: 'dt-btn',
      text: __nw('复制分享链接', "Copy share link")
    });
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(
          'obsidian://show-plugin?id=' + encodeURIComponent(this.pluginId)
        );
        new Notice(__nw('已复制分享链接。', "Share link copied."));
      } catch (e) {
        new Notice(__nw('复制失败：', "Copy failed: ") + errText(e));
      }
    });

    if (fundingUrl && normalizeFunding(fundingUrl).length) {
      const donateBtn = actions.createEl('button', {
        cls: 'dt-btn',
        text: __nw('捐赠', "Donate")
      });
      donateBtn.addEventListener('click', () => {
        new FundingModal(this.app, name, fundingUrl).open();
      });
    }

    const readmeEl = root.createDiv({ cls: 'dt-detail-readme markdown-rendered' });

    const repoPromise =
      marketItem && marketItem.repo
        ? Promise.resolve(marketItem.repo)
        : this.plugin.getRepo(this.pluginId);

    repoPromise.then((repo) => {
      if (!root.isConnected) return;
      if (!repo) {
        repoEl.setText(__nw('GitHub 仓库地址：未找到', "GitHub repository: not found"));
        readmeEl.remove();
        if (autoRefresh && scroller) scroller.scrollTop = prevScroll;
        return;
      }
      this.renderRepoLink(repoEl, repo);
      // 同一仓库的 README 已渲染过时直接复用，避免重绘时整块重新加载闪烁
      const cached = this._readmeCache;
      if (cached && cached.repo === repo && cached.el && cached.el !== readmeEl) {
        readmeEl.remove();
        cached.el.remove();
        if (footer.parentElement === root) root.insertBefore(cached.el, footer);
        else root.appendChild(cached.el);
      } else {
        this.loadReadme(repo, readmeEl);
      }
      // README 复用发生在微任务里，等内容高度稳定后再恢复滚动位置
      if (autoRefresh && scroller) scroller.scrollTop = prevScroll;
    });

    this.loadStats(downloadsEl, updatedEl, repoPromise);

    const footer = root.createDiv({ cls: 'dt-detail-footer' });
    footer.createDiv({
      text: __nw('插件市场数据来自 Obsidian 官方 community-plugins.json，README 来自插件仓库。', "Plugin market data comes from Obsidian's official community-plugins.json; READMEs come from plugin repositories.")
    });

    if (autoRefresh && scroller) scroller.scrollTop = prevScroll;
    if (refresh) this.refreshLatest(pluginId, marketItem, marketManifest);
  }

  // Fetch the latest manifest first (small and fast) and repaint as soon as
  // it lands, then fetch the big listings and stats and repaint again if
  // anything changed. Cached data keeps the page usable meanwhile.
  async refreshLatest(pluginId, beforeItem, beforeManifest) {
    if (this._refreshingLatest === pluginId) return;
    this._refreshingLatest = pluginId;
    const stillHere = () =>
      this.contentEl.isConnected && pluginId === this.pluginId;
    try {
      let baseline = stableStringify([beforeItem || null, beforeManifest || null]);
      const repo = beforeItem && beforeItem.repo;
      if (repo) {
        try {
          await this.plugin.fetchMarketManifest(beforeItem, true);
        } catch (e) {
          // keep cached manifest
        }
        if (!stillHere()) return;
        const manifest = this.plugin.getCachedMarketManifest(repo);
        const now = stableStringify([beforeItem || null, manifest || null]);
        if (now !== baseline) {
          baseline = now;
          this.render({ refresh: false });
        }
      }

      const statsBefore = stableStringify(this.plugin._marketStats);
      await Promise.all([
        this.plugin.getMarket(true).catch(() => null),
        this.plugin.getMarketStats(true).catch(() => null)
      ]);
      if (!stillHere()) return;
      const market = Array.isArray(this.plugin._market)
        ? this.plugin._market
        : null;
      const item = market
        ? market.find((entry) => entry.id === pluginId) || null
        : beforeItem;
      if (item && item.repo !== repo) {
        try {
          await this.plugin.fetchMarketManifest(item, true);
        } catch (e) {
          // ignore
        }
        if (!stillHere()) return;
      }
      // 只比较内容：列表 / 统计数据内容未变时不重绘
      if (
        stableStringify([item || null, this.plugin.getCachedMarketManifest(item && item.repo) || null]) !==
          baseline ||
        stableStringify(this.plugin._marketStats) !== statsBefore
      ) {
        this.render({ refresh: false });
      }
    } finally {
      if (this._refreshingLatest === pluginId) this._refreshingLatest = null;
    }
  }

  renderRepoLink(host, repo) {
    host.empty();
    host.createSpan({ text: __nw('GitHub 仓库地址：', "GitHub repository: ") });
    const url = 'https://github.com/' + repo;
    host.createEl('a', {
      cls: 'dt-detail-repo-link external-link',
      text: url,
      href: url,
      attr: { target: '_blank', rel: 'noopener' }
    });
  }

  async loadStats(downloadsEl, updatedEl, repoPromise) {
    try {
      const pluginId = this.pluginId;
      const stats = await this.plugin.getMarketStats();
      const stat = stats && stats[pluginId];
      if (!stat || !downloadsEl.isConnected) return;

      if (stat.downloads) {
        downloadsEl.empty();
        const iconEl = downloadsEl.createDiv({ cls: 'dt-detail-download-icon' });
        setIcon(iconEl, 'download-cloud');
        downloadsEl.createSpan({
          cls: 'dt-detail-download-text',
          text: formatDownloads(stat.downloads)
        });
      }

      const updated = formatUpdated(stat.updated);
      if (updated && updatedEl.isConnected) {
        const repo = await repoPromise;
        updatedEl.empty();
        updatedEl.createSpan({ text: __nw('上次更新：', "Last updated: ") });
        if (repo) {
          updatedEl.createEl('a', {
            cls: 'dt-detail-updated-link external-link',
            text: updated,
            href: 'https://github.com/' + repo + '/releases/latest',
            attr: { target: '_blank', rel: 'noopener' }
          });
        } else {
          updatedEl.createSpan({ text: updated });
        }
      }
    } catch (e) {
      // stats are optional
    }
  }

  async loadReadme(repo, host) {
    const ok = await renderReadmeInto(this.app, this.plugin, this, repo, host);
    if (ok && host.isConnected) this._readmeCache = { repo, el: host };
  }
}

class ThemeDetailView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.themeName = '';
    this.repoHint = '';
    this.displayName = '';
  }

  getViewType() {
    return THEME_DETAIL_VIEW;
  }

  getDisplayText() {
    return (this.displayName || this.themeName || __nw('主题', "Themes")) + __nw(' 详情', " details");
  }

  getIcon() {
    return 'palette';
  }

  getState() {
    return {
      name: this.themeName,
      repo: this.repoHint,
      displayName: this.displayName
    };
  }

  updateTabTitle(name) {
    if (name) this.displayName = name;
    if (!this.displayName) this.displayName = this.themeName;
    try {
      if (this.leaf && typeof this.leaf.updateHeader === 'function') {
        this.leaf.updateHeader();
      }
    } catch (e) {
      // ignore
    }
  }

  async setState(state) {
    if (state) {
      if (state.name) this.themeName = state.name;
      if (state.repo) this.repoHint = state.repo;
      if (state.displayName) this.displayName = state.displayName;
    }
    await super.setState(state);
    this.updateTabTitle();
    window.setTimeout(() => this.updateTabTitle(), 60);
    if (this.themeName && this.contentEl) this.render();
  }

  async onOpen() {
    if (this.themeName) this.render();
  }

  async onClose() {
    this.contentEl.empty();
    this._readmeCache = null;
  }

  renderRepoLink(host, repo) {
    host.empty();
    host.createSpan({ text: __nw('GitHub 仓库地址：', "GitHub repository: ") });
    const url = 'https://github.com/' + repo;
    host.createEl('a', {
      cls: 'dt-detail-repo-link external-link',
      text: url,
      href: url,
      attr: { target: '_blank', rel: 'noopener' }
    });
  }

  // 计算当前主题的展示数据（render 与后台局部刷新共用）
  collectMeta() {
    const css = this.app.customCss;
    const installedInfo =
      css && css.themes ? css.themes[this.themeName] || null : null;
    const legacy = !!(css && (css.oldThemes || []).includes(this.themeName));
    const installed = !!installedInfo || legacy;
    const active = !!(css && (css.theme || '') === this.themeName);
    const cachedMarket = Array.isArray(this.plugin._themeMarket)
      ? this.plugin._themeMarket
      : null;
    const statsAll = this.plugin._themeStats || null;
    const entry = cachedMarket
      ? cachedMarket.find((item) => item.name === this.themeName) || null
      : null;
    const repo = (entry && entry.repo) || this.repoHint || null;
    const manifest = repo ? this.plugin.getCachedThemeManifest(repo) : null;
    const stat = statsAll ? statsAll[this.themeName] || null : null;
    const name = (entry && entry.name) || this.themeName;
    const author =
      (entry && entry.author) ||
      (manifest && manifest.author) ||
      (installedInfo && installedInfo.author) ||
      __nw('未知', "Unknown");
    const authorUrl =
      (manifest && manifest.authorUrl) ||
      (installedInfo && installedInfo.authorUrl) ||
      null;
    const version =
      (manifest && manifest.version) ||
      (installedInfo && installedInfo.version) ||
      null;
    const installedVersion =
      installedInfo && installedInfo.version ? installedInfo.version : null;
    const downloads = stat
      ? stat.download != null
        ? stat.download
        : stat.downloads
      : 0;
    const updated = stat ? formatUpdated(stat.updated) : '';
    return {
      name,
      active,
      installed,
      version,
      installedVersion,
      author,
      authorUrl,
      repo,
      downloads,
      updated
    };
  }

  fillTitleMeta(titleWrap, meta) {
    titleWrap.empty();
    titleWrap.createDiv({ cls: 'dt-detail-title', text: meta.name });
    if (meta.active) {
      titleWrap.createSpan({ cls: 'dt-badge', text: __nw('使用中', "In use") });
    } else if (meta.installed) {
      titleWrap.createSpan({ cls: 'dt-badge', text: __nw('已安装', "Installed") });
    } else if (meta.version) {
      titleWrap.createSpan({ cls: 'dt-detail-version', text: 'v' + meta.version });
    }
  }

  fillInfo(info, meta) {
    info.empty();
    if (meta.downloads) {
      const downloadsEl = info.createDiv({ cls: 'dt-detail-downloads' });
      const iconEl = downloadsEl.createDiv({ cls: 'dt-detail-download-icon' });
      setIcon(iconEl, 'download-cloud');
      downloadsEl.createSpan({
        cls: 'dt-detail-download-text',
        text: formatDownloads(meta.downloads)
      });
    }
    info.createDiv({
      cls: 'dt-detail-line',
      text:
        __nw('版本：', "Version: ") +
        (meta.version || __nw('未知', "Unknown")) +
        (meta.installedVersion
          ? __nw('（当前已安装版本：', " (currently installed: ") +
            meta.installedVersion +
            __nw('）', ")")
          : '')
    });
    const authorLine = info.createDiv({ cls: 'dt-detail-line' });
    authorLine.createSpan({ text: __nw('作者：', "Author: ") });
    if (meta.authorUrl && meta.author !== __nw('未知', "Unknown")) {
      authorLine.createEl('a', {
        cls: 'dt-detail-author-link external-link',
        text: meta.author,
        href: meta.authorUrl,
        attr: { target: '_blank', rel: 'noopener' }
      });
    } else {
      authorLine.createSpan({ text: meta.author });
    }
    const repoEl = info.createDiv({ cls: 'dt-detail-line dt-detail-repo' });
    if (meta.repo) {
      this.renderRepoLink(repoEl, meta.repo);
    } else {
      repoEl.setText(
        __nw('GitHub 仓库地址：未找到', "GitHub repository: not found")
      );
    }
    if (meta.updated) {
      const updatedEl = info.createDiv({ cls: 'dt-detail-line dt-detail-updated' });
      updatedEl.createSpan({ text: __nw('上次更新：', "Last updated: ") });
      if (meta.repo) {
        updatedEl.createEl('a', {
          cls: 'dt-detail-updated-link external-link',
          text: meta.updated,
          href: 'https://github.com/' + meta.repo + '/releases/latest',
          attr: { target: '_blank', rel: 'noopener' }
        });
      } else {
        updatedEl.createSpan({ text: meta.updated });
      }
    }
  }

  // 后台刷新后只局部更新标题与信息区，不重建整页，避免详情页闪烁
  updateMeta() {
    const meta = this.collectMeta();
    const prev = this._metaState || {};
    if (
      !!meta.installed !== !!prev.installed ||
      !!meta.active !== !!prev.active
    ) {
      // 安装 / 启用状态变化会影响操作按钮，才整页重绘
      this.render({ refresh: false });
      return;
    }
    this._metaState = { installed: meta.installed, active: meta.active };
    const titleWrap = this.contentEl.querySelector('.dt-detail-title-wrap');
    const info = this.contentEl.querySelector('.dt-detail-info');
    if (titleWrap) this.fillTitleMeta(titleWrap, meta);
    if (info) this.fillInfo(info, meta);
  }

  async render(options) {
    const refresh = !options || options.refresh !== false;
    const autoRefresh = !!(options && options.refresh === false);
    const root = this.contentEl;
    // 后台自动重绘时保留滚动位置，避免页面跳动
    const scroller = root.closest('.view-content') || root.parentElement;
    const prevScroll = autoRefresh && scroller ? scroller.scrollTop : 0;
    root.empty();
    root.addClass('dt-detail');
    root.addClass('dt-detail-view');
    root.addClass('dt-theme-detail');

    if (!this.themeName) {
      emptyBlock(root, __nw('没有指定主题。', "No theme specified."));
      return;
    }

    const css = this.app.customCss;
    const installedInfo =
      css && css.themes ? css.themes[this.themeName] || null : null;
    const legacy = !!(css && (css.oldThemes || []).includes(this.themeName));
    const installed = !!installedInfo || legacy;
    const active = !!(css && (css.theme || '') === this.themeName);

    // Capture the name up front: setState can render a different theme while
    // this async body is awaiting network data.
    const themeName = this.themeName;
    const token = (this._renderToken = (this._renderToken || 0) + 1);

    let cachedMarket = Array.isArray(this.plugin._themeMarket)
      ? this.plugin._themeMarket
      : null;
    let statsAll = this.plugin._themeStats || null;
    let entry = cachedMarket
      ? cachedMarket.find((item) => item.name === themeName) || null
      : null;
    let repo = (entry && entry.repo) || this.repoHint || null;
    let manifest = repo ? this.plugin.getCachedThemeManifest(repo) : null;

    // Without any cached listing, wait for the first fetch; otherwise paint
    // immediately and refresh in the background.
    if (!cachedMarket) {
      root.createDiv({
        cls: 'dt-loading',
        text: __nw('正在加载主题信息…', "Loading theme information…")
      });
      try {
        cachedMarket = await this.plugin.getThemeMarket();
      } catch (e) {
        cachedMarket = null;
      }
      if (!root.isConnected || themeName !== this.themeName || token !== this._renderToken) return;
      entry = cachedMarket
        ? cachedMarket.find((item) => item.name === themeName) || null
        : null;
      repo = (entry && entry.repo) || this.repoHint || null;
      if (!statsAll) {
        try {
          statsAll = await this.plugin.getThemeStats();
        } catch (e) {
          statsAll = null;
        }
      }
      if (repo && !manifest) {
        try {
          manifest = await this.plugin.fetchThemeManifest(repo);
        } catch (e) {
          manifest = null;
        }
      }
      if (!root.isConnected || themeName !== this.themeName || token !== this._renderToken) return;
      root.empty();
    }

    const stat = statsAll ? statsAll[themeName] || null : null;

    const name = (entry && entry.name) || this.themeName;
    this.updateTabTitle(name);

    const author =
      (entry && entry.author) ||
      (manifest && manifest.author) ||
      (installedInfo && installedInfo.author) ||
      __nw('未知', "Unknown");
    const authorUrl =
      (manifest && manifest.authorUrl) ||
      (installedInfo && installedInfo.authorUrl) ||
      null;
    const version =
      (manifest && manifest.version) ||
      (installedInfo && installedInfo.version) ||
      null;
    const installedVersion =
      installedInfo && installedInfo.version ? installedInfo.version : null;
    const downloads = stat
      ? stat.download != null
        ? stat.download
        : stat.downloads
      : 0;
    const updated = stat ? formatUpdated(stat.updated) : '';

    const header = root.createDiv({ cls: 'dt-detail-header' });
    const titleWrap = header.createDiv({ cls: 'dt-detail-title-wrap' });
    const meta = {
      name,
      active,
      installed,
      version,
      installedVersion,
      author,
      authorUrl,
      repo,
      downloads,
      updated
    };
    // 记录安装 / 启用状态：后台刷新时状态未变只局部更新信息区
    this._metaState = { installed, active };
    this.fillTitleMeta(titleWrap, meta);

    const info = root.createDiv({ cls: 'dt-detail-info' });
    this.fillInfo(info, meta);

    const actions = root.createDiv({ cls: 'dt-detail-actions' });

    if (installed) {
      if (!active) {
        const useBtn = actions.createEl('button', {
          cls: 'dt-btn mod-cta',
          text: __nw('使用', "Use")
        });
        useBtn.addEventListener('click', async () => {
          if (useBtn.disabled) return;
          useBtn.disabled = true;
          try {
            css.setTheme(name);
            new Notice(__nw(`已使用主题：${name}`, `Applied theme: ${name}`));
          } catch (e) {
            new Notice(__nw('使用失败：', "Apply failed: ") + errText(e));
          }
          await this.render();
        });
      } else {
        // 与原生主题详情一致：正在使用的主题显示「禁用该主题」，点击后切回默认主题
        const disableBtn = actions.createEl('button', {
          cls: 'dt-btn',
          text: __nw('禁用该主题', "Disable theme")
        });
        disableBtn.addEventListener('click', async () => {
          if (disableBtn.disabled) return;
          disableBtn.disabled = true;
          try {
            css.setTheme('');
            new Notice(__nw(`已禁用主题：${name}`, `Disabled theme: ${name}`));
          } catch (e) {
            new Notice(__nw('禁用失败：', "Disable failed: ") + errText(e));
          }
          await this.render();
        });
      }

      const uninstallBtn = actions.createEl('button', {
        cls: 'dt-btn',
        text: __nw('卸载', "Uninstall")
      });
      uninstallBtn.addEventListener('click', () => {
        new ConfirmModal(this.app, {
          title: __nw(`卸载主题 ${name}？`, `Uninstall theme ${name}?`),
          message: __nw('主题文件夹会被删除，操作无法撤销。', "The theme folder will be deleted. This cannot be undone."),
          confirmText: __nw('卸载', "Uninstall"),
          onConfirm: async () => {
            try {
              await css.removeTheme(name);
            } catch (e) {
              new Notice(__nw('卸载失败：', "Uninstall failed: ") + errText(e));
            }
            this.render();
          }
        }).open();
      });
    } else {
      const installBtn = actions.createEl('button', {
        cls: 'dt-btn mod-cta',
        text: __nw('安装', "Install")
      });
      installBtn.addEventListener('click', async () => {
        if (installBtn.disabled) return;
        if (!repo) {
          new Notice(__nw('没有找到主题仓库，无法安装。', "Theme repository not found; cannot install."));
          return;
        }
        installBtn.disabled = true;
        installBtn.setText(__nw('安装中…', "Installing…"));
        const ok = await this.plugin.installThemeFromMarket({
          name,
          repo
        });
        if (ok) {
          await this.render();
        } else {
          installBtn.disabled = false;
          installBtn.setText(__nw('安装', "Install"));
        }
      });
    }

    if (repo) {
      // 同一仓库的 README 已渲染过时直接复用，避免重绘时整块重新加载闪烁
      const cached = this._readmeCache;
      if (cached && cached.repo === repo && cached.el) {
        cached.el.remove();
        root.appendChild(cached.el);
      } else {
        const readmeEl = root.createDiv({ cls: 'dt-detail-readme markdown-rendered' });
        renderReadmeInto(this.app, this.plugin, this, repo, readmeEl).then((ok) => {
          if (ok && readmeEl.isConnected) {
            this._readmeCache = { repo, el: readmeEl };
          }
        });
      }
    }

    const footer = root.createDiv({ cls: 'dt-detail-footer' });
    footer.createDiv({
      text: __nw('主题数据来自 Obsidian 官方 community-css-themes.json，README 来自主题仓库。', "Theme data comes from Obsidian's official community-css-themes.json; READMEs come from theme repositories.")
    });

    if (autoRefresh && scroller) scroller.scrollTop = prevScroll;
    if (refresh) this.refreshLatest(themeName, repo, entry, manifest);
  }

  // Fetch the latest manifest first (small and fast) and repaint as soon as
  // it lands, then fetch the big listings and stats and repaint again if
  // anything changed. Cached data keeps the page usable meanwhile.
  async refreshLatest(themeName, beforeRepo, beforeEntry, beforeManifest) {
    if (this._refreshingLatest === themeName) return;
    this._refreshingLatest = themeName;
    const stillHere = () =>
      this.contentEl.isConnected && themeName === this.themeName;
    try {
      const before = stableStringify([beforeEntry || null, beforeManifest || null]);
      let repo = beforeRepo;
      if (repo) {
        try {
          await this.plugin.fetchThemeManifest(repo, true);
        } catch (e) {
          // keep cached manifest
        }
        if (stillHere()) {
          const manifest = this.plugin.getCachedThemeManifest(repo);
          if (stableStringify([beforeEntry || null, manifest || null]) !== before) {
            // 数据变化只局部更新信息区，不重建整页（避免闪烁）
            this.updateMeta();
            return;
          }
        }
      }

      const marketBefore = stableStringify(this.plugin._themeMarket);
      const statsBefore = stableStringify(this.plugin._themeStats);
      await Promise.all([
        this.plugin.getThemeMarket(true).catch(() => null),
        this.plugin.getThemeStats(true).catch(() => null)
      ]);
      if (!stillHere()) return;
      const market = Array.isArray(this.plugin._themeMarket)
        ? this.plugin._themeMarket
        : null;
      const entry = market
        ? market.find((item) => item.name === themeName) || null
        : beforeEntry;
      const newRepo = (entry && entry.repo) || beforeRepo || null;
      if (newRepo && newRepo !== repo) {
        repo = newRepo;
        try {
          await this.plugin.fetchThemeManifest(repo, true);
        } catch (e) {
          // ignore
        }
        if (!stillHere()) return;
      }
      const manifest = repo ? this.plugin.getCachedThemeManifest(repo) : null;
      // 只比较内容：列表 / 统计数据内容未变时不重绘；有变化也只局部更新
      if (
        stableStringify([entry || null, manifest || null]) !== before ||
        stableStringify(this.plugin._themeMarket) !== marketBefore ||
        stableStringify(this.plugin._themeStats) !== statsBefore
      ) {
        this.updateMeta();
      }
    } finally {
      if (this._refreshingLatest === themeName) this._refreshingLatest = null;
    }
  }
}

// 在标签页里显示插件设置页（与 Function 插件同一套做法）
class PluginSettingsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.pluginId = '';
    this.tab = null;
    this.wrap = null;
    this.hostEl = null;
    this.bound = false;
    this.defDisposers = [];
    this.containerRestoreTimer = null;
    this.containerOriginals = new WeakMap();
    this.definitionPages = [];
    this.pageBarEl = null;
    this.renderHadError = false;
  }

  getViewType() {
    return SETTINGS_VIEW;
  }

  getPluginName() {
    const manifest = this.app.plugins.manifests && this.app.plugins.manifests[this.pluginId];
    if (manifest && manifest.name) return manifest.name;

    const core = this.app.internalPlugins && this.app.internalPlugins.plugins[this.pluginId];
    if (core && core.instance && core.instance.name) return core.instance.name;

    return this.pluginId || __nw('插件', "Plugins");
  }

  getDisplayText() {
    return this.getPluginName() + __nw(' 设置', " settings");
  }

  getIcon() {
    return 'settings';
  }

  getState() {
    return { id: this.pluginId };
  }

  async setState(state) {
    if (state && state.id) this.pluginId = state.id;
    await super.setState(state);

    const updateTitle = () => {
      try {
        if (this.leaf && typeof this.leaf.updateHeader === 'function') {
          this.leaf.updateHeader();
        }
      } catch (e) {
        // ignore
      }
    };
    updateTitle();
    window.setTimeout(updateTitle, 60);

    if (this.pluginId && this.contentEl) this.render();
  }

  async onOpen() {
    if (this.pluginId) this.render();
  }

  async onClose() {
    if (this.containerRestoreTimer) {
      window.clearTimeout(this.containerRestoreTimer);
      this.containerRestoreTimer = null;
    }
    // 标签页打开期间，设置页容器挂在这个视图里；关闭时把它摘出来（保留内容），
    // 方便设置窗口之后再次接管。
    const original = this.tab ? this.containerOriginals.get(this.tab) : null;
    if (original && this.hostEl && original.parentNode === this.hostEl) {
      try {
        original.remove();
      } catch (e) {
        // ignore
      }
    }
    this.disposeDefinitions();
  }

  disposeDefinitions() {
    for (const dispose of this.defDisposers) {
      try {
        dispose();
      } catch (e) {
        // ignore
      }
    }
    this.defDisposers = [];
  }

  getDefinitionTabs() {
    if (!this.tab) return [];
    try {
      if (typeof this.tab.getSettingDefinitions === 'function') {
        const defs = this.tab.getSettingDefinitions();
        if (Array.isArray(defs) && defs.length) return defs;
      }
    } catch (e) {
      // fall back to the containerEl renderer
    }
    return [];
  }

  // 声明式设置页（如 Claudian）用设置定义描述页面，这里自己建 Setting 实例渲染，
  // 这样标签页和设置窗口各自持有自己的 DOM。
  renderDefinitions(defs) {
    const host = this.hostEl;
    host.addClass('vertical-tab-content');
    const group = host.createDiv({ cls: 'setting-group' });
    const items = group.createDiv({ cls: 'setting-items' });

    for (const def of defs) {
      if (!def || typeof def.render !== 'function') continue;
      const setting = new Setting(items);
      try {
        const dispose = def.render(setting, this.tab);
        if (typeof dispose === 'function') this.defDisposers.push(dispose);
      } catch (e) {
        console.error('[Market] failed to render a setting definition', e);
      }
    }
  }

  findTab() {
    const setting = this.app.setting;
    if (!setting) return null;
    if (typeof setting.findTabById === 'function') {
      return setting.findTabById(this.pluginId);
    }
    const all = (setting.pluginTabs || []).concat(setting.settingTabs || []);
    return all.find((tab) => tab.id === this.pluginId) || null;
  }

  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass('dt-settings-view');

    if (!this.pluginId) {
      emptyBlock(root, __nw('没有指定插件。', "No plugin specified."));
      return;
    }

    const header = root.createDiv({ cls: 'dt-settings-header' });
    header.createDiv({
      cls: 'dt-settings-title',
      text: this.getPluginName() + __nw(' 设置', " settings")
    });
    const nativeButton = header.createEl('button', {
      cls: 'dt-btn',
      text: __nw('在设置中打开', "Open in settings")
    });
    nativeButton.addEventListener('click', () => this.openInSettings());

    this.wrap = root.createDiv({ cls: 'dt-settings-content' });
    this.tab = this.findTab();
    this.definitionPages = [];
    this.pageBarEl = null;

    if (!this.tab) {
      emptyBlock(
        this.wrap,
        __nw('这个插件没有提供设置页面。', "This plugin does not provide a settings page."),
        __nw('它可能还没有注册设置标签页，或者需要先启用插件。', "It may not have registered a settings tab yet, or the plugin may need to be enabled first.")
      );
      return;
    }

    this.hostEl = this.wrap.createDiv({ cls: 'dt-settings-tab-host' });
    this.renderIntoTabHost();

    if (!this.bound) {
      this.bound = true;
      this.registerDomEvent(
        this.contentEl,
        'click',
        (evt) => this.handleDefinitionPageClick(evt),
        true
      );
      this.registerEvent(
        this.app.workspace.on('active-leaf-change', (leaf) => {
          if (leaf === this.leaf) this.reattach();
        })
      );
      // 打开设置窗口会把设置页容器从本视图拿走，关闭后取回来
      this.registerEvent(
        this.app.workspace.on('market:settings-closed', () => {
          if (!this.tab || !this.hostEl || this.isSettingsOpen()) return;
          const original = this.containerOriginals.get(this.tab);
          // 容器还在本视图里，说明没被设置窗口拿走
          if (original && original.parentNode === this.hostEl) return;
          this.renderIntoTabHost();
        })
      );
    }
  }

  isSettingsOpen() {
    const modalEl = this.app.setting && this.app.setting.modalEl;
    try {
      return !!(modalEl && typeof modalEl.isShown === 'function' && modalEl.isShown());
    } catch (e) {
      return false;
    }
  }

  renderTab() {
    if (!this.tab) return false;
    try {
      // renderTab() 是设置窗口自己用的入口：声明式定义和经典 display() 都由它分派
      if (typeof this.tab.renderTab === 'function') {
        this.tab.renderTab();
      } else if (typeof this.tab.display === 'function') {
        this.tab.display();
      }
      return true;
    } catch (e) {
      this.renderHadError = true;
      console.error('[Market] failed to render plugin settings', e);
      new Notice(__nw('渲染插件设置失败，将在设置窗口中打开。', "Could not render plugin settings here; opening in the settings window."));
      return false;
    }
  }

  definitionItems(def) {
    if (Array.isArray(def.items)) return def.items;
    if (def.page && Array.isArray(def.page.items)) return def.page.items;
    return [];
  }

  renderDefinitionItems(items) {
    const tab = this.tab;
    if (!tab) return false;
    const previous = tab.settingItems;
    try {
      tab.settingItems = items;
      return this.renderTab();
    } finally {
      tab.settingItems = previous;
    }
  }

  openDefinitionPage(def) {
    this.definitionPages.push(def);
    this.renderCurrentDefinitionPage();
  }

  backDefinitionPage() {
    if (!this.definitionPages.length) return;
    this.definitionPages.pop();
    this.renderCurrentDefinitionPage();
  }

  renderCurrentDefinitionPage() {
    if (!this.tab || !this.hostEl) return;
    const def = this.definitionPages[this.definitionPages.length - 1];
    if (!def) {
      this.removePageBar();
      this.renderTab();
      return;
    }
    const items = this.definitionItems(def);
    if (!items.length) {
      this.definitionPages.pop();
      this.renderCurrentDefinitionPage();
      return;
    }
    if (!this.renderDefinitionItems(items)) {
      this.renderFallback();
      return;
    }
    this.renderPageBar(def);
  }

  removePageBar() {
    if (this.pageBarEl) {
      try {
        this.pageBarEl.remove();
      } catch (e) {
        // ignore
      }
      this.pageBarEl = null;
    }
  }

  renderPageBar(def) {
    if (!this.hostEl) return;
    this.removePageBar();
    const bar = this.hostEl.createDiv({ cls: 'dt-settings-page-bar' });
    const back = bar.createEl('button', {
      cls: 'dt-btn',
      text: __nw('← 返回', "← Back")
    });
    back.addEventListener('click', () => this.backDefinitionPage());
    bar.createDiv({ cls: 'dt-settings-page-title', text: def.name || '' });
    this.hostEl.prepend(bar);
    this.pageBarEl = bar;
  }

  handleDefinitionPageClick(evt) {
    if (!this.tab || !this.hostEl) return;
    const target = evt.target;
    if (!target || typeof target.closest !== 'function') return;
    const row = target.closest('.setting-item.mod-navigable');
    if (!row || !this.hostEl.contains(row)) return;
    let def = null;
    try {
      if (typeof this.tab.getDefinitionForElement === 'function') {
        def = this.tab.getDefinitionForElement(row);
      }
    } catch (e) {
      // ignore
    }
    if (!def || def.type !== 'page') return;
    // 行自带的处理会让全局设置窗口推进页面栈，这里改成在标签页内渲染
    evt.preventDefault();
    evt.stopPropagation();
    evt.stopImmediatePropagation();
    this.openDefinitionPage(def);
  }

  createTabContainer() {
    const div = document.createElement('div');
    div.classList.add('vertical-tab-content');
    return div;
  }

  renderIntoTabHost() {
    if (!this.tab || !this.hostEl) return;
    const host = this.hostEl;
    this.disposeDefinitions();
    this.definitionPages = [];
    this.pageBarEl = null;
    this.renderHadError = false;

    if (this.containerRestoreTimer) {
      window.clearTimeout(this.containerRestoreTimer);
      this.containerRestoreTimer = null;
    }

    // 直接接管标签页自己的页面容器，而不是换成一个新元素：插件可能把控件
    // 绑定在 onLoad 时看到的容器上，核心设置窗口也是把它挂到自己的内容区。
    const currentContainer = this.tab.containerEl;
    const staleHost =
      currentContainer === host ||
      (currentContainer &&
        currentContainer.classList &&
        currentContainer.classList.contains('dt-settings-tab-host'));
    let originalContainer =
      !staleHost && currentContainer
        ? currentContainer
        : this.containerOriginals.get(this.tab);
    if (!originalContainer) {
      originalContainer = this.createTabContainer();
    }
    this.containerOriginals.set(this.tab, originalContainer);
    if (originalContainer && !originalContainer.className) {
      originalContainer.classList.add('vertical-tab-content');
    }

    let attempts = 0;
    const mount = () => {
      host.empty();
      host.appendChild(originalContainer);
      // 设置窗口可能留下卡住的页面切换 transform，挂载后重建清掉
      try {
        if (this.plugin.repairFrozenTab(this.tab)) {
          originalContainer = this.tab.containerEl;
          this.containerOriginals.set(this.tab, originalContainer);
        }
      } catch (e) {
        // ignore
      }
      originalContainer.classList.add('dt-hosted-settings-page');
      this.tab.containerEl = originalContainer;
    };

    const finishWithFallback = () => {
      host.empty();
      if (!this.renderHadError) {
        const defs = this.getDefinitionTabs();
        if (defs.length) {
          this.renderDefinitions(defs);
          const names = Array.from(
            host.querySelectorAll('.setting-item-name')
          );
          const hasContent =
            !!host.textContent.trim() ||
            names.some((el) => el.textContent.trim());
          if (hasContent) return;
        }
      }
      this.renderFallback();
    };

    const tryRender = () => {
      if (!this.tab || !this.hostEl) return;
      // 设置窗口正开着时不要抢它的页面容器
      if (this.isSettingsOpen()) return;
      attempts += 1;
      try {
        mount();
      } catch (e) {
        return;
      }
      if (!this.renderTab()) {
        finishWithFallback();
        return;
      }
      const firstText = host.textContent.trim();
      if (!firstText) {
        const firstNames = Array.from(
          host.querySelectorAll('.setting-item-name')
        );
        const noneNamed =
          !firstNames.length ||
          firstNames.every((el) => !el.textContent.trim());
        if (noneNamed) {
          finishWithFallback();
          return;
        }
      }
      this.containerRestoreTimer = window.setTimeout(() => {
        this.containerRestoreTimer = null;
        if (!this.tab || !this.hostEl) return;
        const count = host.querySelectorAll('.setting-item').length;
        const empty = !host.textContent.trim();
        // 有些设置页（Excalidraw）先画出页面外壳，稍后才填控件，外壳阶段继续重试
        if (count <= 1 && attempts < (empty ? 3 : 10)) {
          tryRender();
          return;
        }
        const names = Array.from(
          host.querySelectorAll('.setting-item-name')
        );
        const allNamesEmpty =
          names.length > 0 &&
          names.every((el) => !el.textContent.trim());
        if (
          allNamesEmpty ||
          (!host.childElementCount && !host.textContent.trim()) ||
          (this.renderHadError &&
            !host.querySelector('input, select, textarea, button'))
        ) {
          finishWithFallback();
        }
      }, 600);
    };

    tryRender();
  }

  openInSettings() {
    try {
      this.app.setting.open();
      this.app.setting.openTabById(this.pluginId);
    } catch (e) {
      new Notice(__nw('无法打开设置：', "Could not open settings: ") + errText(e));
    }
  }

  renderFallback() {
    const host = this.hostEl;
    if (!host) return;
    host.empty();
    const box = emptyBlock(
      host,
      __nw('这个设置页只能在 Obsidian 设置窗口中显示。', "This settings page can only be shown in the Obsidian settings window."),
      __nw('它把控件直接绑定在设置窗口的容器上，无法在标签页里独立渲染。', "It binds its controls directly to the settings window container and cannot render independently in a tab.")
    );
    const button = box.createEl('button', {
      cls: 'dt-btn mod-cta',
      text: __nw('在设置中打开', "Open in settings")
    });
    button.addEventListener('click', () => this.openInSettings());
  }

  reattach() {
    if (!this.tab || !this.hostEl) return;
    // 设置窗口可能正拿着页面容器，别在弹窗打开时抢回来
    if (this.isSettingsOpen()) return;
    this.renderIntoTabHost();
  }
}

module.exports = MarketPlugin;
module.exports.default = MarketPlugin;
