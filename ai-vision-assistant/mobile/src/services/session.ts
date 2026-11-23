import AsyncStorage from '@react-native-async-storage/async-storage';
import { getRandomBytesAsync } from 'expo-crypto';
import { normalizeServer } from './api';

const pending = new Map<string, Promise<string>>();

export function memorySession(server: string) {
  const key = 'ai-vision-memory:' + normalizeServer(server);
  const present = pending.get(key);
  if (present) return present;
  const load = (async () => {
    const saved = await AsyncStorage.getItem(key);
    if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
    const address = new URL(normalizeServer(server));
    if (address.protocol === 'https:' && address.pathname === '/api') {
      const legacy = await AsyncStorage.getItem('ai-vision-memory:http://' + address.hostname + ':8000');
      if (legacy && /^[a-f0-9]{64}$/.test(legacy)) {
        await AsyncStorage.setItem(key, legacy);
        return legacy;
      }
    }
    const token = Array.from(await getRandomBytesAsync(32),
      byte => byte.toString(16).padStart(2, '0')).join('');
    await AsyncStorage.setItem(key, token);
    return token;
  })();
  pending.set(key, load);
  void load.catch(() => { if (pending.get(key) === load) pending.delete(key); });
  return load;
}
