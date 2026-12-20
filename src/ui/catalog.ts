import { SecretComponent, Setting, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { gt, valid } from 'semver';
import { normalizeRepository } from '../core/github';
import { safeError, VaultFetchController } from '../controller';
import type { PreparedRelease } from '../types';
import { showRelease } from './release';
import { t } from './strings';

export function catalog(parent: HTMLElement, app: App, controller: VaultFetchController): () => void {
  const root = parent.createDiv({ cls: 'vf-catalog' });
  const bar = root.createDiv({ cls: 'vf-search' });
  const input = bar.createEl('input', { attr: { type: 'search', placeholder: t('search'), 'aria-label': t('search'), maxlength: '250' } });
  const refresh = bar.createEl('button', { attr: { title: t('refresh'), 'aria-label': t('refresh') } });
  setIcon(refresh, 'refresh-cw');
  const credentials = bar.createEl('button', { attr: { 'aria-expanded': 'false', 'aria-label': t('token'), title: t('token') } });
  setIcon(credentials, 'key-round');
  const override = root.createDiv();
  override.hidden = true;
  const actions = root.createDiv({ cls: 'vf-search-actions' });
  const remote = actions.createEl('button', { text: t('publicSearch') });
  const direct = actions.createEl('button', { text: t('openRepo') });
  const results = root.createDiv({ cls: 'vf-results' });
  const status = root.createDiv({ cls: 'vf-hint', attr: { 'aria-live': 'polite' } });
  const more = root.createEl('button', { text: t('more') });
  let generation = 0;
  let secret = '';
  let page = 0;
  let publicQuery = '';
  let exact = '';
  let selected: HTMLElement | undefined;
  let loading = false;
  let message = '';
  const cards = new Map<string, { el: HTMLElement; text: string }>();

  function close() {
    selected?.empty();
    selected = undefined;
  }

  function filter() {
    const query = input.value.trim();
    try { exact = normalizeRepository(query); } catch { exact = ''; }
    remote.hidden = !query || !!exact || query.includes('/') || !!publicQuery;
    direct.hidden = !exact || cards.has(exact.toLowerCase());
    let visible = 0;
    for (const { el, text } of cards.values()) {
      el.hidden = !publicQuery && !text.includes((exact || query).toLowerCase());
      if (!el.hidden) visible++;
    }
    status.setText(selected && exact ? '' : message || (loading ? t('discovering') : visible ? '' :
      !query && (controller.settings.sources.length || (!secret && !controller.settings.secretName)) ? '' : t('noResults')));
  }

  function add(release: PreparedRelease) {
    const { manifest: m, repository } = release;
    const key = repository.toLowerCase();
    if (cards.has(key) || controller.source(repository)) return;
    const installed = controller.installed({ pluginId: m.id });
    const el = results.createDiv({ cls: 'vf-plugin' });
    cards.set(key, { el, text: [repository, m.name, m.id, m.author].join(' ').toLowerCase() });
    const line = new Setting(el).setName(m.name);
    line.settingEl.addClass('vf-select');
    const update = installed && valid(installed.version) && gt(m.version, installed.version);
    const version = installed && installed.version !== m.version ? installed.version + ' → ' + m.version : m.version;
    line.setDesc(repository + ' · ' + version);
    const preview = el.createDiv({ cls: 'vf-preview' });
    line.addButton(b => {
      const action = installed ? update ? t('adoptUpdate') : t('adopt') : t('install');
      b.buttonEl.setAttr('aria-label', action + ' · ' + m.name + ' · ' + version);
      b.setButtonText(action).onClick(() => {
        const same = selected === preview;
        close();
        if (same) return;
        selected = preview;
        showRelease(preview, controller, repository, secret, '', close, release);
      });
    });
    filter();
  }

  async function load(query = '', next = false) {
    const id = ++generation;
    if (!next) {
      close();
      results.empty();
      cards.clear();
      page = 0;
    }
    publicQuery = query;
    message = '';
    more.hidden = true;
    loading = !!(query || secret || controller.settings.secretName);
    refresh.hidden = !loading && !controller.settings.secretName;
    filter();
    if (!loading) return;
    try {
      const result = await controller.discover(page + 1, query, secret, () => generation === id, add);
      if (id !== generation) return;
      page++;
      more.hidden = !result.more;
      if (result.skipped) message = t('partial');
    } catch (error) {
      if (id === generation) message = safeError(error);
    } finally {
      if (id === generation) { loading = false; filter(); }
    }
  }

  credentials.onclick = () => {
    override.hidden = !override.hidden;
    credentials.setAttr('aria-expanded', String(!override.hidden));
    if (!override.hidden && !override.childElementCount) {
      new Setting(override).setName(t('override')).setDesc(t('overrideHelp')).addComponent(el =>
        new SecretComponent(app, el).setValue(secret).onChange(value => { secret = value ?? ''; void load(); }));
    }
  };
  refresh.onclick = () => { input.value = ''; void load(); };
  input.oninput = () => {
    close();
    if (publicQuery) void load();
    else filter();
  };
  more.onclick = () => { void load(publicQuery, true); };
  remote.onclick = () => { void load(input.value.trim()); };
  direct.onclick = () => {
    if (!exact) return;
    close();
    const repo = exact;
    if (controller.source(repo)) { status.setText(t('managed')); return; }
    selected = results.createDiv({ cls: 'vf-preview' });
    status.setText('');
    showRelease(selected, controller, repo, secret, '', close);
  };
  void load();
  return () => { generation++; close(); root.remove(); };
}
