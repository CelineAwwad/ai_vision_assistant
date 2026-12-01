import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { speak as speakWithPiper, stopSpeech } from './src/services/speech';
import Live from './src/screens/Live';
import SettingsScreen from './src/screens/SettingsScreen';
import { colors, Notice } from './src/components/ui';
import type { Settings } from './src/types';
const KEY = 'ai-vision-settings-v1';
const defaults: Settings = { server: '', autoSpeak: false, rate: 0.9 };
type Tab = 'Live' | 'Settings';
const tabs: { name: Tab; icon: keyof typeof Ionicons.glyphMap }[] = [{ name: 'Live', icon: 'videocam-outline' }, { name: 'Settings', icon: 'options-outline' }];
export default function App() {
  const launch = useRef({ pending: true });
  const [tab, setTab] = useState<Tab>('Live'); const [settings, setSettings] = useState(defaults); const [ready, setReady] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    AsyncStorage.getItem(KEY).then(value => {
      if (!value) return;
      const saved = JSON.parse(value) as Partial<Settings>;
      setSettings({ server: typeof saved.server === 'string' ? saved.server : '', autoSpeak: saved.autoSpeak === true, rate: typeof saved.rate === 'number' ? Math.min(1.3, Math.max(0.5, saved.rate)) : 0.9 });
    }).catch(() => setError('Saved settings could not be loaded. Please configure them again.')).finally(() => setReady(true));
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') stopSpeech(); });
    return () => { subscription.remove(); stopSpeech(); };
  }, []);
  const stop = stopSpeech;
  function speak(text: string) {
    void speakWithPiper(text, settings).catch(err => setError(err.message));
  }
  function navigate(next: Tab) { stop(); setTab(next); AccessibilityInfo.announceForAccessibility(next); }
  async function save(value: Settings) { await AsyncStorage.setItem(KEY, JSON.stringify(value)); setSettings(value); }
  return <SafeAreaProvider><SafeAreaView edges={tab === 'Live' ? [] : ['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
    <StatusBar style="light" />
    {tab !== 'Live' && <View style={{ paddingHorizontal: 24, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: colors.line }}><Ionicons name="aperture-outline" size={24} color={colors.teal} accessible={false} /><Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700' }}>AI Vision</Text><Text style={{ marginLeft: 'auto', color: colors.muted, fontSize: 12 }}>ASSISTANT</Text></View>}
    {error ? <Notice text={error} /> : null}
    {!ready ? <ActivityIndicator style={{ flex: 1 }} color={colors.teal} accessibilityLabel="Loading settings" /> : <View style={{ flex: 1 }}>
      {tab === 'Live' && <Live settings={settings} stop={stop} launch={launch.current} />}
      {tab === 'Settings' && <SettingsScreen settings={settings} save={save} speak={speak} />}
    </View>}
    <SafeAreaView edges={['bottom', 'left', 'right']} style={tab === 'Live'
      ? { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(7, 19, 31, 0.94)' }
      : { backgroundColor: colors.bg }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: colors.line, paddingTop: 6 }}>
        {tabs.map(item => <Pressable key={item.name} accessibilityRole="tab" accessibilityState={{ selected: tab === item.name }} accessibilityLabel={item.name} onPress={() => navigate(item.name)} style={{ flex: 1, paddingVertical: 10, minHeight: 64, alignItems: 'center', gap: 4 }}>
          <Ionicons name={item.icon} size={24} color={tab === item.name ? colors.teal : colors.muted} accessible={false} />
          <Text style={{ color: tab === item.name ? colors.teal : colors.muted, fontSize: 12, fontWeight: '700' }}>{item.name}</Text>
        </Pressable>)}
      </View>
    </SafeAreaView>
  </SafeAreaView></SafeAreaProvider>;
}
