import { expect, it, vi } from 'vitest';
import type { App, Setting, SettingDefinitionItem, SettingDefinitionRender, SettingGroup } from 'obsidian';
import type VaultFetchPlugin from '../src/main';
import { defaultSettings } from '../src/settings';

const ui = vi.hoisted(() => {
  const links: (string | undefined)[] = [];
  class Element {
    children: Element[] = [];
    parent?: Element;
    open = false;
    text = '';
    value = '';
    hidden = false;
    oninput?: () => void;
    onclick?: () => void;
    setText(value: string) { this.text = value; }
    createSpan() { return this.createDiv(); }
    addClass() { return this; }
    empty() { for (const child of this.children) child.parent = undefined; this.children = []; }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = undefined; }
    createDiv() { const child = new Element(); child.parent = this; this.children.push(child); return child; }
    createEl(tag: string, opts?: { attr?: { href?: string } }) {
      if (tag === 'a') links.push(opts?.attr?.href);
      return this.createDiv();
    }
    setAttr() { return this; }
  }
  class Row {
    descEl = new Element();
    controlEl = new Element();
    setDisabled() { return this; }
    settingEl: Element;
    constructor(parent: Element = new Element()) { this.settingEl = parent.createDiv(); }
    setName() { return this; } setDesc() { return this; } setHeading() { return this; }
    addComponent() { return this; } addToggle() { return this; } addButton() { return this; }
  }
  return { Element, Row, links };
});
vi.mock('obsidian', () => ({
  App: class {}, PluginSettingTab: class {
    containerEl = new ui.Element();
    settingItems: SettingDefinitionItem[] = [];
    constructor(public app: App) {}
    getSettingDefinitions(): SettingDefinitionItem[] { return []; }
    update() { this.settingItems = this.getSettingDefinitions(); }
  },
  setIcon: vi.fn(), Setting: ui.Row, SecretComponent: class {}, Modal: class {}, Notice: class {}, getLanguage: () => 'en',
}));
import { VaultFetchSettingsTab } from '../src/ui/settings-tab';

function setup(ready = true) {
  const listeners = new Set<() => void>();
  const controller = { settings: defaultSettings(), installed: () => undefined, status: () => ({ kind: 'idle' }), busy: () => false };
  const plugin = { controller: ready ? controller : undefined, initializationError: '',
    subscribe: (callback: () => void) => { listeners.add(callback); return () => { listeners.delete(callback); }; } };
  const tab = new VaultFetchSettingsTab({} as App, plugin as unknown as VaultFetchPlugin);
  return { tab, plugin, controller, listeners };
}
const rows = (items: SettingDefinitionItem[]): SettingDefinitionRender[] => items.flatMap(item =>
  'items' in item ? rows(item.items as SettingDefinitionItem[] ?? []) : item as SettingDefinitionRender);

it('refreshes search definitions when initialization finishes while the tab is hidden', () => {
  const { tab, plugin, controller } = setup(false);
  const update = vi.spyOn(tab, 'update');
  tab.refreshIndex();
  expect(rows(tab.settingItems).map(item => item.name)).toEqual(['VaultFetch']);
  plugin.controller = controller;
  tab.refreshIndex();
  expect(rows(tab.settingItems).map(item => item.name)).toContain('Default GitHub credential');
  tab.refreshIndex();
  expect(update).toHaveBeenCalledTimes(2);
});

it('indexes added source identities without rebuilding the index for status-only changes', () => {
  const { tab, controller } = setup();
  const update = vi.spyOn(tab, 'update'); tab.refreshIndex();
  controller.settings.sources.push({ repository: 'example/sample', pluginId: 'sample-plugin', name: 'Synthetic source', secretName: '', pinnedTag: '', autoUpdate: false, installedTag: '', installedVersion: '' });
  tab.refreshIndex();
  expect(rows(tab.settingItems).flatMap(item => item.aliases ?? [])).toContain('example/sample');
  tab.refreshIndex(); expect(update).toHaveBeenCalledTimes(2);
});

it('reuses a native row without accumulating lists or allowing stale cleanup to unsubscribe its replacement', () => {
  const { tab, listeners } = setup();
  const list = rows(tab.getSettingDefinitions())[0]!;
  const setting = new ui.Row();
  const first = list.render(setting as unknown as Setting, {} as SettingGroup);
  const second = list.render(setting as unknown as Setting, {} as SettingGroup);
  expect(setting.settingEl.children).toHaveLength(1);
  expect(listeners.size).toBe(1);
  if (typeof first === 'function') first();
  expect(setting.settingEl.children).toHaveLength(1); expect(listeners.size).toBe(1);
  if (typeof second === 'function') second();
  expect(setting.settingEl.children).toHaveLength(0); expect(listeners.size).toBe(0);
});

it('opens GitHub access for setup and keeps the creation link when linked', () => {
  const { tab, controller } = setup();
  const credential = () => rows(tab.getSettingDefinitions()).find(row => row.name === 'Default GitHub credential')!;
  const setting = new ui.Row();
  const render = () => {
    credential().render(setting as unknown as Setting, {} as SettingGroup);
    return setting.settingEl.children[0]!.children[0]!;
  };
  ui.links.length = 0;
  expect(render().open).toBe(true);
  controller.settings.secretName = 'local-name';
  expect(render().open).toBe(false);
  expect(ui.links).toEqual(Array(2).fill('https://github.com/settings/personal-access-tokens/new?name=Obsidian-VaultFetch&expires_in=365&contents=read'));
});

it('keeps update toggles searchable and shows a single collapsed group by default', () => {
  const { tab } = setup();
  const items = rows(tab.getSettingDefinitions());
  expect(items.map(row => row.name)).toEqual(['Plugin manager', 'Default GitHub credential', 'Updates', 'Collapse private plugins in Community plugins']);
  const updates = items[2]!;
  expect(updates.aliases).toContain('Check on startup');
  const setting = new ui.Row();
  updates.render(setting as unknown as Setting, {} as SettingGroup);
  const section = setting.settingEl.children[0]!.children[0]!;
  expect(section.open).toBe(false);
  expect(section.children[0]?.children[2]?.text).toBe('Check on startup');
});

it('filters the linked catalog locally and only sends the query on explicit public search', async () => {
  const { tab, controller } = setup();
  controller.settings.secretName = 'linked';
  const discover = vi.fn(async (_page: number, query: string, _name: string, active: () => boolean,
    add: (item: unknown) => void) => {
    if (!query && active()) {
      for (const name of ['Blue', 'Red']) add({ repository: 'example/' + name, manifest: { name, id: name.toLowerCase(), version: '1.0.0' } });
    }
    return { more: false, skipped: 0 };
  });
  Object.assign(controller, { discover, source: () => undefined });
  const setting = new ui.Row();
  const item = rows(tab.getSettingDefinitions())[0]!;
  expect(discover).not.toHaveBeenCalled();
  item.render(setting as unknown as Setting, {} as SettingGroup);
  await Promise.resolve();
  const group = setting.settingEl.children[0]!.children[2]!;
  const search = group.children[0]!.children[0]!;
  const cards = group.children[3]!;
  expect(cards.children).toHaveLength(2);
  search.value = 'blU';
  search.oninput?.();
  expect(cards.children.map(item => item.hidden)).toEqual([false, true]);
  expect(discover).toHaveBeenCalledTimes(1);
  group.children[2]!.children[0]!.onclick?.();
  expect(discover.mock.calls[1]?.[1]).toBe('blU');
  tab.hide();
  expect(discover.mock.calls[1]?.[3]()).toBe(false);
});
