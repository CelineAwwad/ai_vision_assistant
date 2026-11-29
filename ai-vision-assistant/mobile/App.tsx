import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';
import Live from './src/screens/Live';
import Scan from './src/screens/Scan';
import History from './src/screens/History';
import SettingsScreen from './src/screens/SettingsScreen';
import { colors, Notice } from './src/components/ui';
import type { Settings } from './src/types';
const KEY = 'ai-vision-settings-v1';
const defaults: Settings = { server: '', autoSpeak: false, rate: 0.9, language: 'en-US' };
type Tab = 'Scan' | 'Live' | 'History' | 'Settings';
const tabs: { name: Tab; icon: keyof typeof Ionicons.glyphMap }[] = [{ name: 'Scan', icon: 'scan-outline' }, { name: 'Live', icon: 'videocam-outline' }, { name: 'History', icon: 'time-outline' }, { name: 'Settings', icon: 'options-outline' }];
export default function App() {
  const [tab, setTab] = useState<Tab>('Live'); const [settings, setSettings] = useState(defaults); const [ready, setReady] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    AsyncStorage.getItem(KEY).then(value => {
      if (!value) return;
      const saved = JSON.parse(value) as Partial<Settings>;
      setSettings({ server: typeof saved.server === 'string' ? saved.server : '', autoSpeak: saved.autoSpeak === true, rate: typeof saved.rate === 'number' ? Math.min(1.3, Math.max(0.5, saved.rate)) : 0.9, language: saved.language === 'ar' ? 'ar' : 'en-US' });
    }).catch(() => setError('Saved settings could not be loaded. Please configure them again.')).finally(() => setReady(true));
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') stop(); });
    return () => { subscription.remove(); stop(); };
  }, []);
  const speaking = useRef(0);
  const speechActive = useRef(false);
  const voices = useRef<Promise<Speech.Voice[]> | undefined>(undefined);
  const stop = () => { speaking.current++; speechActive.current = false; void Speech.stop(); };
  function speak(text: string, language = settings.language, onlyWhenIdle = false) {
    if (onlyWhenIdle && speechActive.current) return;
    speechActive.current = true;
    const generation = ++speaking.current;
    const locale = language === 'ar' ? 'ar-SA' : language === 'en' ? 'en-US' : language;
    const family = locale.split('-')[0].toLowerCase();
    voices.current ??= Speech.getAvailableVoicesAsync().catch(() => []);
    const finish = () => { if (generation === speaking.current) speechActive.current = false; };
    const failed = () => {
      finish();
      if (generation === speaking.current) setError('Speech is unavailable. You can read the results on screen.');
    };
    void Promise.all([onlyWhenIdle ? Promise.resolve() : Speech.stop(), voices.current]).then(([, options]) => {
      if (generation !== speaking.current) return;
      const candidates = options.filter(voice => voice.language.toLowerCase().split(/[-_]/)[0] === family);
      const exact = candidates.filter(voice => voice.language.replace('_', '-').toLowerCase() === locale.toLowerCase());
      const selected = exact.find(voice => voice.quality === Speech.VoiceQuality.Enhanced)
        ?? candidates.find(voice => voice.quality === Speech.VoiceQuality.Enhanced) ?? exact[0] ?? candidates[0];
      Speech.speak(text, { rate: settings.rate, language: locale, voice: selected?.identifier,
        onDone: finish, onStopped: finish, onError: failed });
    }).catch(failed);
  }
  function navigate(next: Tab) { stop(); setTab(next); AccessibilityInfo.announceForAccessibility(next); }
  async function save(value: Settings) { await AsyncStorage.setItem(KEY, JSON.stringify(value)); setSettings(value); }
  return <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
    <StatusBar style="dark" />
    <View style={{ paddingHorizontal: 24, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: colors.line }}><Ionicons name="aperture-outline" size={24} color={colors.teal} accessible={false} /><Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700' }}>AI Vision</Text><Text style={{ marginLeft: 'auto', color: colors.muted, fontSize: 12 }}>ASSISTANT</Text></View>
    {error ? <Notice text={error} /> : null}
    {!ready ? <ActivityIndicator style={{ flex: 1 }} color={colors.teal} accessibilityLabel="Loading settings" /> : <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: tab === 'Scan' ? 'flex' : 'none' }} accessibilityElementsHidden={tab !== 'Scan'} importantForAccessibility={tab === 'Scan' ? 'auto' : 'no-hide-descendants'}><Scan settings={settings} speak={speak} stop={stop} openSettings={() => navigate('Settings')} /></View>
      {tab === 'Live' && <Live settings={settings} speak={speak} stop={stop} />}
      {tab === 'History' && <History server={settings.server} speak={speak} stop={stop} />}
      {tab === 'Settings' && <SettingsScreen settings={settings} save={save} speak={speak} />}
    </View>}
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: colors.line, backgroundColor: 'white', paddingTop: 8 }}>
      {tabs.map(item => <Pressable key={item.name} accessibilityRole="tab" accessibilityState={{ selected: tab === item.name }} accessibilityLabel={item.name} onPress={() => navigate(item.name)} style={{ flex: 1, padding: 12, minHeight: 64, alignItems: 'center', gap: 4 }}><Ionicons name={item.icon} size={25} color={tab === item.name ? colors.teal : colors.muted} accessible={false} /><Text style={{ color: tab === item.name ? colors.teal : colors.muted, fontSize: 13, fontWeight: '700' }}>{item.name}</Text></Pressable>)}
    </View>
  </SafeAreaView></SafeAreaProvider>;
}
