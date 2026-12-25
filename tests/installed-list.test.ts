import { expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { InstalledList } from '../src/ui/installed-list';
import type { VaultFetchController } from '../src/controller';

vi.mock('obsidian', () => ({ getLanguage: () => 'en' }));

it('folds only verified rows, handles search rebuilds, and restores rows on stop and unload', async () => {
  let rerender = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('MutationObserver', class {
    constructor(fn: () => void) { rerender = fn; }
    observe() {}
    disconnect = disconnect;
  });
  try {
    const row = (pluginId: string) => {
      const classes = new Set<string>();
      return { dataset: { pluginId }, classes, hasClass: (name: string) => classes.has(name),
        addClass: (name: string) => classes.add(name), removeClass: (name: string) => classes.delete(name) };
    };
    let rows = [row('private'), row('public'), row('unmanaged')];
    const button = { setAttr() {}, setText() {}, onclick: () => {}, remove: vi.fn() };
    const createElement = vi.fn(() => button);
    const list = { querySelectorAll: () => rows, before: vi.fn() };
    // The native tab may still belong to an inactive settings window that drops new handlers.
    vi.stubGlobal('createEl', createElement);
    const sidebarRow = row('private');
    const sidebarTab = { id: 'private', containerEl: sidebarRow };
    const containerEl = { createEl: () => ({ ...button, set onclick(_fn: () => void) {} }),
      querySelector: vi.fn((selector: string) => selector === '.setting-group.mod-list > .setting-items' ? list : null) };
    const settingTabs = [{ id: 'community-plugins', containerEl }, sidebarTab];
    const app = { setting: { settingTabs } } as unknown as App;
    const view = new InstalledList(app);
    const settings = { sources: [{ pluginId: 'private' }, { pluginId: 'public' }] };
    const controller = { settings, installed: () => ({ version: '1.0.0' }),
      privatePlugins: async () => new Set(settings.sources.map(s => s.pluginId).filter(id => id === 'private')) } as unknown as VaultFetchController;
    const hidden = () => rows.filter(r => r.classes.has('vf-folded-private')).map(r => r.dataset.pluginId);
    view.sync(controller, false);
    expect(hidden()).toEqual([]);
    view.sync(controller, true);
    await Promise.resolve();
    expect(hidden()).toEqual(['private']);
    expect(createElement).not.toHaveBeenCalled();
    expect(list.before).not.toHaveBeenCalled();
    expect(settingTabs).toContain(sidebarTab);
    expect(sidebarRow.classes.size).toBe(0);
    rows = [row('private')];
    rerender();
    expect(hidden()).toEqual(['private']);
    const first = settings.sources.shift()!;
    view.sync(controller, true);
    await Promise.resolve();
    expect(hidden()).toEqual([]);
    settings.sources.push(first);
    view.sync(controller, true);
    view.dispose();
    await Promise.resolve();
    expect(hidden()).toEqual([]);
    view.sync(controller, true);
    await Promise.resolve();
    expect(hidden()).toEqual(['private']);
    view.dispose();
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(hidden()).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});
