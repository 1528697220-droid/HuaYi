import { useEffect } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { useSettingsStore } from '@/stores/settingsStore';
import { JIK_BASE_URL } from '../models/providers/jik';

type Rates = Record<string, number>;
export const useJikAccountPrices = create<{ rates?: Rates }>(() => ({}));

export async function readJikPrices(key: string): Promise<Rates> {
  if (isTauri()) return invoke<Rates>('get_jik_model_prices', { apiKey: key });
  const get = async (endpoint: 'models' | 'pricing') => {
    const response = await fetch(`/__provider_proxy?url=${encodeURIComponent(`${JIK_BASE_URL}/${endpoint}`)}`, {
      headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`JIK HTTP ${response.status}`);
    return response.json();
  };
  const rates: Rates = {};
  const pricing = await get('pricing').catch(() => null);
  if (Array.isArray(pricing?.items)) {
    for (const item of pricing.items) {
      if (typeof item?.model === 'string' && item.model && Number.isFinite(item.price) && item.price >= 0) {
        rates[item.model] = item.price / 100;
      }
    }
    if (Object.keys(rates).length) return rates;
  }
  const catalog = await get('models');
  for (const model of catalog.data) {
    const price = model.pricing?.your_price;
    if (typeof model.id === 'string' && typeof price === 'number' && Number.isFinite(price) && price >= 0) rates[model.id] = price;
  }
  return rates;
}

export function useSyncJikAccountPrices() {
  const key = useSettingsStore(s => s.providerEnabled.jik ? s.apiKeys.jik?.trim() : '');
  useEffect(() => {
    useJikAccountPrices.setState({ rates: undefined });
    if (!key) return;
    let active = true;
    const refresh = () => {
      void readJikPrices(key).then(rates => {
        if (active) useJikAccountPrices.setState({ rates });
      }).catch(() => {
        if (active) useJikAccountPrices.setState({ rates: undefined });
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [key]);
}
