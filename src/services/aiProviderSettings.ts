export type AiProvider = 'openrouter' | 'openai' | 'anthropic' | 'deepseek';

export interface AiProviderSettings {
  provider: AiProvider;
  model: string;
}

const STORAGE_KEY = 'pms-ai-provider-settings';
const DEFAULT_SETTINGS: AiProviderSettings = {
  provider: 'openrouter',
  model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
};

export function readAiProviderSettings(): AiProviderSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AiProviderSettings>;
    if (!['openrouter', 'openai', 'anthropic', 'deepseek'].includes(parsed.provider ?? '')) return DEFAULT_SETTINGS;
    return { provider: parsed.provider as AiProvider, model: typeof parsed.model === 'string' ? parsed.model : '' };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveAiProviderSettings(settings: AiProviderSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}
