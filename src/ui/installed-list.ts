import type { App } from 'obsidian';
import type { VaultFetchController } from '../controller';
import { installedListRoot } from '../obsidian-host';
import { t } from './strings';

// Scope the presentation change to the installed list. Never filter the
// registry, the update map, plugin settings tabs or their search index.
export function foldRows(root: HTMLElement, ids: Set<string>): () => void {
  const folded = new Set<HTMLElement>();
  // Bind in the live document before insertion. The cached tab can still
  // belong to a closed settings window where new click handlers are dropped.
  const button = createEl('button', { cls: 'vf-private-summary' });
  let expanded = false;
  const restore = () => {
    for (const row of folded) row.removeClass('vf-folded-private');
    folded.clear();
  };
  const render = () => {
    restore();
    const list = root.querySelector<HTMLElement>('.setting-group.mod-list > .setting-items');
    const rows = Array.from(list?.querySelectorAll<HTMLElement>(':scope > .setting-item[data-plugin-id]') ?? [])
      .filter(row => ids.has(row.dataset.pluginId ?? '') && !row.hidden && !row.hasClass('is-hidden'));
    if (!list || !rows.length) { button.remove(); return; }
    const text = t(expanded ? 'collapsePrivate' : 'showPrivate').replace('{n}', String(rows.length));
    if (button.textContent !== text) button.setText(text);
    button.setAttr('aria-expanded', String(expanded));
    if (list.previousElementSibling !== button) list.before(button);
    if (!expanded) for (const row of rows) {
      row.addClass('vf-folded-private');
      folded.add(row);
    }
  };
  button.onclick = () => { expanded = !expanded; render(); };
  render();
  const observer = new MutationObserver(render);
  observer.observe(root, { childList: true, subtree: true });
  return () => { observer.disconnect(); restore(); button.remove(); };
}

export class InstalledList {
  private key = '';
  private cleanup?: () => void;
  private generation = 0;
  constructor(private app: App) {}

  sync(controller: VaultFetchController, enabled: boolean): void {
    const root = enabled ? installedListRoot(this.app) : undefined;
    const key = root ? JSON.stringify(controller.settings.sources.map(s =>
      [s.pluginId, s.repository, s.secretName || controller.settings.secretName, controller.installed(s)?.version])) : '';
    if (this.key === key) return;
    this.dispose();
    if (!root) return;
    this.key = key;
    const generation = this.generation;
    const active = () => generation === this.generation;
    void controller.privatePlugins(active).then(ids => {
      if (active() && ids.size) this.cleanup = foldRows(root, ids);
    }).catch(() => { if (active()) this.dispose(); });
  }

  dispose(): void {
    this.generation++;
    this.key = '';
    this.cleanup?.();
    this.cleanup = undefined;
  }
}
