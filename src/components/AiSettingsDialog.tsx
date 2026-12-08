import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { KeyRound, X } from 'lucide-react';
import { readAiProviderSettings, saveAiProviderSettings, type AiProvider, type AiProviderSettings } from '../services/aiProviderSettings';

interface OpenRouterModel { id: string; name: string }

export function AiSettingsDialog({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<AiProviderSettings>(readAiProviderSettings);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [apiKey, setApiKey] = useState('');
  const [keySaved, setKeySaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setKeySaved(false);
    void invoke<boolean>('has_ai_api_key', { provider: settings.provider }).then(value => { if (active) setKeySaved(value); }).catch(reason => { if (active) setError(String(reason)); });
    if (settings.provider === 'openrouter') {
      void invoke<OpenRouterModel[]>('list_openrouter_models').then(value => {
        if (active) setModels(value.sort((a, b) => a.name.localeCompare(b.name)));
      }).catch(reason => { if (active) setError(String(reason)); });
    }
    return () => { active = false; };
  }, [settings.provider]);

  function updateSettings(next: AiProviderSettings) {
    setSettings(next);
    saveAiProviderSettings(next);
  }

  async function saveKey() {
    setBusy(true); setError(''); setNotice('');
    try {
      await invoke('save_ai_api_key', { provider: settings.provider, apiKey });
      setApiKey(''); setKeySaved(true); setNotice('API key saved in the system credential store.');
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }

  async function removeKey() {
    setBusy(true); setError(''); setNotice('');
    try {
      await invoke('clear_ai_api_key', { provider: settings.provider });
      setApiKey(''); setKeySaved(false); setNotice('Saved API key removed.');
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }

  const providers: { id: AiProvider; name: string }[] = [
    { id: 'openrouter', name: 'OpenRouter' },
    { id: 'openai', name: 'OpenAI' },
    { id: 'anthropic', name: 'Anthropic' },
    { id: 'deepseek', name: 'DeepSeek' },
  ];

  return <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="ai-settings-title" className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-card text-text-primary shadow-2xl">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <div><h2 id="ai-settings-title" className="text-base font-semibold">AI settings</h2><p className="mt-1 text-xs text-muted-foreground">Choose a provider and configure its API key and model.</p></div>
        <button type="button" onClick={onClose} aria-label="Close AI settings" className="rounded-lg p-2 text-muted-foreground hover:bg-accent"><X size={18}/></button>
      </header>
      <div className="space-y-5 p-5">
        <label className="block space-y-1.5"><span className="text-sm font-medium">Provider</span>
          <select value={settings.provider} onChange={event => updateSettings({ provider: event.target.value as AiProvider, model: event.target.value === 'openrouter' ? 'nvidia/nemotron-3-ultra-550b-a55b:free' : '' })} className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm">
            {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </select>
        </label>
        <label className="block space-y-1.5"><span className="text-sm font-medium">Model</span>
          {settings.provider === 'openrouter' ? <>
            <select value={settings.model} onChange={event => updateSettings({ ...settings, model: event.target.value })} className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm">
              {settings.model && !models.some(model => model.id === settings.model) && <option value={settings.model}>{settings.model}</option>}
              {!models.length && <option value={settings.model}>{settings.model || 'Loading models…'}</option>}
              {models.map(model => <option key={model.id} value={model.id}>{model.name} · {model.id}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">Model list is loaded from OpenRouter. Some models require provider-specific billing or access.</p>
          </> : <>
            <input value={settings.model} onChange={event => updateSettings({ ...settings, model: event.target.value })} placeholder="Enter the model ID from your provider" className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm" />
            <p className="text-xs text-muted-foreground">Use a model ID enabled for your {providers.find(provider => provider.id === settings.provider)?.name} account.</p>
          </>}
        </label>
        <div className="space-y-2">
          <label htmlFor="ai-api-key" className="block text-sm font-medium">{providers.find(provider => provider.id === settings.provider)?.name} API key</label>
          <div className="flex gap-2"><input id="ai-api-key" type="password" autoComplete="new-password" value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder={keySaved ? 'Saved securely · enter a new key to replace' : 'Paste API key'} className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2.5 text-sm" />
            <button type="button" disabled={busy || !apiKey.trim()} onClick={() => void saveKey()} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"><KeyRound size={15}/>Save</button>
          </div>
          {keySaved && <button type="button" disabled={busy} onClick={() => void removeKey()} className="text-xs text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground">Remove saved API key</button>}
        </div>
        {error && <p role="alert" className="rounded-lg border border-critical/25 bg-critical-soft p-3 text-xs text-critical">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-success/25 bg-success-soft p-3 text-xs text-success">{notice}</p>}
        <p className="text-xs leading-5 text-muted-foreground">The API key is stored using the operating system credential store. Patient context is sent to the selected provider when you ask an AI insight question.</p>
      </div>
      <footer className="flex justify-end border-t border-border px-5 py-3"><button type="button" onClick={onClose} disabled={!settings.model.trim()} className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-accent">Done</button></footer>
    </section>
  </div>;
}
