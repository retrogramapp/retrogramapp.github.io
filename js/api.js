// Picks the real Supabase backend if keys are set, otherwise demo mode.
// Append ?demo=1 to preview with local sample accounts without touching live data.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=20';

const forceDemo = new URLSearchParams(location.search).get('demo') === '1';
export const DEMO = forceDemo || !(SUPABASE_URL && SUPABASE_ANON_KEY);

const mod = DEMO ? await import('./api-demo.js?v=20') : await import('./api-supabase.js?v=20');
export const api = mod.api;
