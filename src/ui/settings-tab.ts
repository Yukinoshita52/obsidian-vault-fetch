import { App, PluginSettingTab, SecretComponent, Setting, setIcon } from 'obsidian';
import type { ButtonComponent, SettingDefinitionItem, SettingDefinitionRender } from 'obsidian';
import type VaultFetchPlugin from '../main';
import type { VaultFetchController } from '../controller';
import type { ManagedSource } from '../types';
import { catalog } from './catalog';
import { showOptions, showRelease } from './release';
import { t } from './strings';

const tokenUrl = 'https://github.com/settings/personal-access-tokens/new?name=Obsidian-VaultFetch&expires_in=365&contents=read';

function panel(setting: Setting, cls: string): HTMLElement {
  setting.settingEl.empty();
  setting.settingEl.addClass('vault-fetch-row');
  return setting.settingEl.createDiv({ cls });
}

function icon(parent: HTMLElement, name: string): void {
  const el = parent.createSpan({ cls: 'vf-icon', attr: { 'aria-hidden': 'true' } });
  setIcon(el, name);
}

export class VaultFetchSettingsTab extends PluginSettingTab {
  private unsubscribe?: () => void;
  private stopCatalog?: () => void;
  private indexedState = '';
  private expanded = new Map<string, boolean>();

  constructor(app: App, private readonly plugin: VaultFetchPlugin) { super(app, plugin); }

  refreshIndex(): void {
    const controller = this.plugin.controller;
    const state = JSON.stringify({ ready: !!controller, linked: controller?.settings.secretName,
      error: this.plugin.initializationError,
      sources: controller?.settings.sources.map(source => [source.repository, source.name]) });
    if (state === this.indexedState) return;
    this.update();
    this.indexedState = state;
  }

  private watch(callback: () => void): () => void {
    this.unsubscribe?.();
    const unsubscribe = this.plugin.subscribe(callback);
    this.unsubscribe = unsubscribe;
    return () => { unsubscribe(); if (this.unsubscribe === unsubscribe) this.unsubscribe = undefined; };
  }

  private section(parent: HTMLElement, key: string, name: string, symbol: string, open = false) {
    const details = parent.createEl('details', { cls: 'vf-section' });
    details.open = this.expanded.get(key) ?? open;
    const head = details.createEl('summary');
    icon(head, symbol);
    head.createSpan({ text: name, cls: 'vf-name' });
    const hint = head.createSpan({ cls: 'vf-hint' });
    icon(head, 'chevron-right');
    details.ontoggle = () => {
      if (details.isConnected) this.expanded.set(key, details.open);
    };
    return { hint, body: details.createDiv({ cls: 'vf-body' }) };
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    this.containerEl.addClass('vault-fetch');
    const controller = this.plugin.controller;
    if (!controller) {
      return [{ name: 'VaultFetch', desc: this.plugin.initializationError || t('loading'),
        render: () => this.watch(() => this.update()) }];
    }
    const { sources } = controller.settings;
    const rows: SettingDefinitionRender[] = [
      { name: t('sources'), aliases: ['VaultFetch', t('checkAll'), t('add'), ...sources.flatMap(s => [s.name, s.repository])],
        render: setting => this.overview(setting, controller) },
      { name: t('secret'), aliases: [t('credentials'), t('createToken')], render: setting => {
        const linked = !!controller.settings.secretName;
        const root = panel(setting, 'vf-section-wrap');
        const { hint, body } = this.section(root, 'access', t('credentials'), 'github', !linked);
        hint.setText(linked ? t('linked') : t('optional'));
        const token = new Setting(body).setName(t('secret'));
        token.settingEl.addClass('vf-token');
        token.descEl.createEl('a', { text: t('createToken'), cls: 'external-link',
          attr: { href: tokenUrl, target: '_blank', rel: 'noopener noreferrer' } });
        token.descEl.createSpan({ text: ' ' + t('secretHelp') });
        token.addComponent(el => new SecretComponent(this.app, el).setValue(controller.settings.secretName).onChange(name => {
          void this.plugin.run(() => controller.mutate(next => { next.secretName = name ?? ''; }));
        }));
        return () => root.remove();
      } },
      { name: t('updates'), aliases: [t('startup'), t('automatic')], render: setting => {
        const root = panel(setting, 'vf-section-wrap');
        const { hint, body } = this.section(root, 'updates', t('updates'), 'refresh-cw');
        const startup = new Setting(body).setName(t('startup')).setDesc(t('startupHelp'));
        const automatic = new Setting(body).setName(t('automatic')).setDesc(t('automaticHelp'));
        const refresh = () => {
          const { checkOnStartup, applyUpdatesOnStartup } = controller.settings;
          hint.setText(!checkOnStartup ? t('manual') : applyUpdatesOnStartup ? t('automatic') : t('onLaunch'));
          startup.setDisabled(false);
          automatic.setDisabled(!checkOnStartup);
        };
        const change = (key: 'checkOnStartup' | 'applyUpdatesOnStartup', value: boolean) => {
          void this.plugin.run(async () => {
            startup.setDisabled(true);
            automatic.setDisabled(true);
            try { await controller.mutate(next => { next[key] = value; }); }
            finally {
              refresh();
              if (controller.settings[key] !== value) this.update();
            }
          });
        };
        startup.addToggle(toggle => toggle.setValue(controller.settings.checkOnStartup)
          .onChange(value => change('checkOnStartup', value)));
        automatic.addToggle(toggle => toggle.setValue(controller.settings.applyUpdatesOnStartup)
          .onChange(value => change('applyUpdatesOnStartup', value)));
        refresh();
        return () => root.remove();
      } },
      { name: t('fold'), desc: t('foldHelp'), render: setting => {
        setting.setName(t('fold')).setDesc(t('foldHelp')).addToggle(toggle => toggle.setValue(this.plugin.foldPrivate)
          .onChange(enabled => this.plugin.setFoldPrivate(enabled)));
      } },
    ];
    return rows;
  }

  private overview(setting: Setting, controller: VaultFetchController): () => void {
    const root = panel(setting, 'vf-overview');
    const hero = root.createDiv({ cls: 'vf-hero' });
    const title = hero.createDiv({ cls: 'vf-title' });
    icon(title, 'blocks');
    title.createEl('strong', { text: t('sources') });
    const summary = hero.createDiv({ cls: 'vf-summary', attr: { 'aria-live': 'polite' } });
    const actions = new Setting(hero);
    actions.settingEl.addClass('vf-actions');
    this.stopCatalog?.();
    const list = root.createDiv({ cls: 'vf-list' });
    const stop = this.stopCatalog = catalog(root, this.app, controller);
    let check: ButtonComponent | undefined;
    const render = () => {
      const { sources } = controller.settings;
      const statuses = sources.map(s => controller.status(s.repository).kind);
      const count = (key: 'available' | 'error' | 'current') => statuses.filter(kind => kind === key).length;
      const info = [t('total').replace('{n}', String(sources.length))];
      if (count('available')) info.push(t('updatesReady').replace('{n}', String(count('available'))));
      if (count('error')) info.push(t('issues').replace('{n}', String(count('error'))));
      if (count('current') === sources.length) info.push(t('current'));
      actions.settingEl.hidden = !sources.length;
      summary.setText(sources.length ? info.join(' · ') : t('empty'));
      if (sources.length && !check) actions.addButton(b => {
        check = b.setButtonText(t('checkAll')).onClick(() => { void this.plugin.run(() => controller.checkAll()); });
      });
      check?.setDisabled(controller.busy()).setButtonText(statuses.includes('checking') ? t('checking') : t('checkAll'));
      if (check) check.buttonEl.hidden = !sources.length;
      list.empty();
      for (const source of sources) this.source(list, source, controller);
    };
    render();
    const unwatch = this.watch(render);
    return () => { unwatch(); stop(); if (this.stopCatalog === stop) this.stopCatalog = undefined; root.remove(); };
  }

  private source(list: HTMLElement, source: ManagedSource, controller: VaultFetchController): void {
    const { repository, pinnedTag } = source;
    const status = controller.status(repository);
    const installed = controller.installed(source);
    const busy = controller.busy(repository);
    const card = list.createDiv({ cls: 'vf-plugin' });
    const line = new Setting(card).setName(source.name);
    line.controlEl.addClass('vf-plugin-controls');
    const info = [installed?.version ?? t('missing')];
    if (pinnedTag) info.push(t('fixed') + ' ' + pinnedTag);
    if (status.kind === 'checking' || status.kind === 'installing' || status.kind === 'current') info.push(t(status.kind));
    if (status.kind === 'available') info.push('→ ' + status.release.manifest.version);
    line.setDesc(info.join(' · '));
    if (status.kind === 'error') line.descEl.createDiv({ text: status.message, cls: 'vault-fetch-error', attr: { role: 'alert' } });
    const detail = card.createDiv({ cls: 'vf-preview' });
    const reinstall = () => showRelease(detail, controller, repository, source.secretName, pinnedTag, () => detail.empty());
    if (status.kind === 'available') line.addButton(b => b.setButtonText(t('update')).setCta().setDisabled(busy).onClick(() => {
      void this.plugin.run(() => controller.install(status.release, { secretName: source.secretName, pinnedTag, enableAfterInstall: false, adoptExisting: false }));
    }));
    else line.addButton(b => b.setButtonText(installed ? t('check') : t('reinstall')).setDisabled(busy).onClick(() => {
      if (!installed) reinstall();
      else void this.plugin.run(() => controller.check(repository));
    }));
    if (installed) line.addToggle(toggle => {
      toggle.setValue(controller.enabled(source)).setDisabled(busy)
        .onChange(enabled => { void this.plugin.run(() => controller.setEnabled(source, enabled)); });
      toggle.toggleEl.setAttr('aria-label', t('enablePlugin') + ' · ' + source.name);
    });
    const more = card.createDiv({ cls: 'vf-options' });
    more.hidden = !this.expanded.get(repository);
    line.addExtraButton(b => {
      b.setIcon('chevron-down').setTooltip(t('options')).onClick(() => {
        more.hidden = !more.hidden;
        if (more.hidden) detail.empty();
        this.expanded.set(repository, !more.hidden);
        b.extraSettingsEl.setAttr('aria-expanded', String(!more.hidden));
      });
      b.extraSettingsEl.setAttr('aria-expanded', String(!more.hidden));
    });
    more.createEl('a', { text: repository, cls: 'external-link', attr: {
      href: 'https://github.com/' + repository, target: '_blank', rel: 'noopener noreferrer' } });
    const options = new Setting(more);
    options.settingEl.addClass('vf-actions');
    options.addButton(b => b.setButtonText(t('options')).setDisabled(busy).onClick(() => showOptions(detail, this.plugin, source)));
    if (installed) options.addButton(b => b.setButtonText(t('reinstall')).setDisabled(busy).onClick(() => reinstall()));
    new Setting(more).setDesc(t('stopHelp')).addButton(b => b.setButtonText(t('stop')).setDisabled(busy).onClick(() => {
      void this.plugin.run(() => controller.remove(repository));
    }));
    if (installed) {
      const removal = more.createDiv();
      const reset = () => {
        removal.empty();
        new Setting(removal).setDesc(t('removeHelp')).addButton(b =>
          b.setButtonText(t('uninstall')).setDisabled(busy).onClick(() => {
            removal.empty();
            new Setting(removal).setName(source.name).setDesc(t('uninstallHelp').replace('{id}', source.pluginId))
              .addButton(cancel => cancel.setButtonText(t('cancel')).onClick(reset))
              .addButton(confirm => confirm.setButtonText(t('confirmUninstall')).setDestructive().onClick(() => {
                confirm.setDisabled(true);
                void this.plugin.run(() => controller.remove(repository, source));
              }));
          }));
      };
      reset();
    }
  }

  hide(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.stopCatalog?.();
    this.stopCatalog = undefined;
    this.expanded.clear();
  }
}
