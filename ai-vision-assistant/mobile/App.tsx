import React, { lazy, Suspense, useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, NativeModules, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';
import { isRunningInExpoGo } from 'expo';
import BrowserLive from './src/screens/BrowserLive';
import Scan from './src/screens/Scan';
import History from './src/screens/History';
import SettingsScreen from './src/screens/SettingsScreen';
import { colors, Notice } from './src/components/ui';
import type { Settings } from './src/types';
const Live = lazy(() => import('./src/screens/Live'));
const KEY = 'ai-vision-settings-v1';
const defaults: Settings = { server: '', autoSpeak: false, rate: 0.9, language: 'en-US' };
type Tab = 'Scan' | 'Live' | 'History' | 'Settings';
const tabs: { name: Tab; icon: keyof typeof Ionicons.glyphMap }[] = [{ name: 'Scan', icon: 'scan-outline' }, { name: 'Live', icon: 'videocam-outline' }, { name: 'History', icon: 'time-outline' }, { name: 'Settings', icon: 'options-outline' }];
export default function App() {
  const [tab, setTab] = useState<Tab>('Scan'); const [settings, setSettings] = useState(defaults); const [ready, setReady] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    AsyncStorage.getItem(KEY).then(value => {
      if (!value) return;
      const saved = JSON.parse(value) as Partial<Settings>;
      setSettings({ server: typeof saved.server === 'string' ? saved.server : '', autoSpeak: saved.autoSpeak === true, rate: typeof saved.rate === 'number' ? Math.min(1.3, Math.max(0.5, saved.rate)) : 0.9, language: saved.language === 'ar' ? 'ar' : 'en-US' });
    }).catch(() => setError('Saved settings could not be loaded. Please configure them again.')).finally(() => setReady(true));
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') void Speech.stop(); });
    return () => { subscription.remove(); void Speech.stop(); };
  }, []);
  const stop = () => { void Speech.stop(); };
  function speak(text: string, language = settings.language) {
    void Speech.stop().then(() => Speech.speak(text, { rate: settings.rate, language, onError: () => setError('Speech is unavailable. You can read the results on screen.') }));
  }
  function navigate(next: Tab) { stop(); setTab(next); AccessibilityInfo.announceForAccessibility(next); }
  async function save(value: Settings) { await AsyncStorage.setItem(KEY, JSON.stringify(value)); setSettings(value); }
  return <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
    <StatusBar style="dark" />
    <View style={{ paddingHorizontal: 24, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: colors.line }}><Ionicons name="aperture-outline" size={24} color={colors.teal} accessible={false} /><Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700' }}>AI Vision</Text><Text style={{ marginLeft: 'auto', color: colors.muted, fontSize: 12 }}>ASSISTANT</Text></View>
    {error ? <Notice text={error} /> : null}
    {!ready ? <ActivityIndicator style={{ flex: 1 }} color={colors.teal} accessibilityLabel="Loading settings" /> : <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: tab === 'Scan' ? 'flex' : 'none' }} accessibilityElementsHidden={tab !== 'Scan'} importantForAccessibility={tab === 'Scan' ? 'auto' : 'no-hide-descendants'}><Scan settings={settings} speak={speak} stop={stop} openSettings={() => navigate('Settings')} /></View>
      {tab === 'Live' && (!isRunningInExpoGo() && NativeModules.WebRTCModule
        ? <Suspense fallback={<ActivityIndicator accessibilityLabel="Loading live camera" />}>
            <Live settings={settings} speak={speak} stop={stop} />
          </Suspense>
        : <BrowserLive server={settings.server} openSettings={() => navigate('Settings')} />)}
      {tab === 'History' && <History server={settings.server} speak={speak} stop={stop} />}
      {tab === 'Settings' && <SettingsScreen settings={settings} save={save} speak={speak} />}
    </View>}
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: colors.line, backgroundColor: 'white', paddingTop: 8 }}>
      {tabs.map(item => <Pressable key={item.name} accessibilityRole="tab" accessibilityState={{ selected: tab === item.name }} accessibilityLabel={item.name} onPress={() => navigate(item.name)} style={{ flex: 1, padding: 12, minHeight: 64, alignItems: 'center', gap: 4 }}><Ionicons name={item.icon} size={25} color={tab === item.name ? colors.teal : colors.muted} accessible={false} /><Text style={{ color: tab === item.name ? colors.teal : colors.muted, fontSize: 13, fontWeight: '700' }}>{item.name}</Text></Pressable>)}
    </View>
  </SafeAreaView></SafeAreaProvider>;
}
