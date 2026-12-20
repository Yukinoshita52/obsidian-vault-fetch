import { Notice, SecretComponent, Setting } from 'obsidian';
import type VaultFetchPlugin from '../main';
import { safeError, VaultFetchController } from '../controller';
import type { ManagedSource, PreparedRelease } from '../types';
import { t } from './strings';

export function releaseSelector(parent: HTMLElement, controller: VaultFetchController, repository: string,
  secret: string, pinned: string, change: (tag: string) => void): void {
  const row = new Setting(parent).setName(t('tag'));
  row.addDropdown(drop => {
    drop.addOption('', t('latest'));
    if (pinned) drop.addOption(pinned, pinned);
    drop.setValue(pinned).onChange(change);
    void controller.versions(repository, secret).then(versions => {
      for (const v of versions) {
        if (v.tag !== pinned) drop.addOption(v.tag, v.tag + (v.prerelease ? ' · ' + t('pre') : ''));
      }
    }).catch(error => row.setDesc(safeError(error)));
  });
}

export function showRelease(parent: HTMLElement, controller: VaultFetchController, repository: string,
  secretName: string, initialTag: string, cancel: () => void, initial?: PreparedRelease): void {
  const source = controller.source(repository);
  const defaultSecret = controller.settings.secretName;
  let generation = 0;
  let expectedId = source?.pluginId ?? initial?.manifest.id;
  parent.empty();
  const selector = parent.createDiv();
  const body = parent.createDiv();
  const current = (n: number) => n === generation && controller.settings.secretName === defaultSecret &&
    controller.source(repository) === source && parent.contains(body);
  const preview = async (tag: string, ready?: PreparedRelease) => {
    const n = ++generation;
    body.empty();
    body.setText(t('previewing'));
    try {
      const release = ready ?? await controller.preview(repository, tag, secretName);
      const m = release.manifest;
      if (!current(n)) return;
      const existing = controller.installed({ pluginId: m.id });
      const present = !!existing || await controller.hasExistingPlugin(m.id);
      if (!current(n)) return;
      body.empty();
      if ((expectedId && expectedId !== m.id) || controller.settings.sources.some(s => s.pluginId === m.id && s !== source)) {
        body.createDiv({ text: t('conflict'), cls: 'vault-fetch-error' });
        return;
      }
      expectedId = m.id;
      const adopt = present && !source;
      const info = [m.id, t('compatibility') + ' ' + m.minAppVersion];
      if (m.isDesktopOnly) info.push(t('desktopOnly'));
      body.createDiv({ text: m.name + ' · ' + (existing ? existing.version + ' → ' : '') + m.version, cls: 'vf-release-title' });
      body.createEl('a', { text: repository, cls: 'external-link', attr: {
        href: release.url, target: '_blank', rel: 'noopener noreferrer' } });
      body.createDiv({ text: info.join(' · '), cls: 'vault-fetch-muted' });
      if (tag) body.createDiv({ text: t('pinHelp') });
      if (release.notes) {
        const notes = body.createEl('details');
        notes.createEl('summary', { text: t('notes') });
        notes.createDiv({ text: release.notes.slice(0, 1500), cls: 'vault-fetch-notes' });
      }
      let enable = !present;
      if (!present) new Setting(body).setName(t('enable')).addToggle(toggle =>
        toggle.setValue(true).onChange(value => { enable = value; }));
      body.createDiv({ text: present ? t('adoptHelp') : t('executeHelp'), cls: 'vault-fetch-muted' });
      const error = body.createDiv({ cls: 'vault-fetch-error', attr: { role: 'alert' } });
      new Setting(body).addButton(b => b.setButtonText(t('cancel')).onClick(cancel))
        .addButton(b => b.setButtonText(adopt ? t('confirmAdopt') : source ? t('reinstall') : t('install'))
          .setCta().onClick(() => {
            if (!current(n) || controller.busy(repository) || parent.inert) return;
            parent.inert = true;
            b.setDisabled(true).setButtonText(t('installing'));
            void controller.install(release, { secretName, pinnedTag: tag, enableAfterInstall: enable,
              adoptExisting: adopt, allowMissing: true }).then(() => {
              new Notice(t('installed') + ' · ' + m.name + ' ' + m.version);
              cancel();
            }).catch(reason => {
              error.setText(safeError(reason));
              b.setDisabled(false).setButtonText(t('retry'));
            }).finally(() => { parent.inert = false; });
          }));
    } catch (error) {
      if (current(n)) { body.empty(); body.createDiv({ text: safeError(error), cls: 'vault-fetch-error' }); }
    }
  };
  releaseSelector(selector, controller, repository, secretName, initialTag, tag => { void preview(tag); });
  void preview(initialTag, initial);
}

export function showOptions(parent: HTMLElement, plugin: VaultFetchPlugin, source: ManagedSource): void {
  const controller = plugin.controller;
  if (!controller) return;
  parent.empty();
  let { secretName, pinnedTag, autoUpdate } = source;
  const selector = parent.createDiv();
  const auto = new Setting(parent).setName(t('auto')).setDesc(t('autoHelp')).setDisabled(!!pinnedTag)
    .addToggle(toggle => toggle.setValue(autoUpdate).onChange(value => { autoUpdate = value; }));
  const versions = () => {
    selector.empty();
    releaseSelector(selector, controller, source.repository, secretName, pinnedTag, tag => {
      pinnedTag = tag;
      auto.setDisabled(!!tag);
    });
  };
  versions();
  new Setting(parent).setName(t('override')).setDesc(t('overrideHelp')).addComponent(el =>
    new SecretComponent(plugin.app, el).setValue(secretName).onChange(name => { secretName = name ?? ''; versions(); }));
  new Setting(parent).addButton(button => button.setButtonText(t('save')).setCta().onClick(() => {
    button.setDisabled(true);
    void plugin.run(async () => {
      try { await controller.updateOptions(source.repository, { secretName, pinnedTag, autoUpdate: !pinnedTag && autoUpdate }); }
      finally { button.setDisabled(false); }
    });
  }));
}
