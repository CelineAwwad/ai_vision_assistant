import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export type VoicePhase = 'starting' | 'listening' | 'hearing' | 'transcribing' | 'asking' | 'speaking' | 'error' | 'paused';

export function VoiceOrb({ phase, level, compact = false }: { phase: VoicePhase; level: Animated.Value; compact?: boolean }) {
  const [reducedMotion, setReducedMotion] = useState(false);
  const activity = useRef(new Animated.Value(0)).current;
  const listening = phase === 'listening' || phase === 'hearing';
  const busy = phase === 'starting' || phase === 'transcribing' || phase === 'asking';
  const quiet = phase === 'error' || phase === 'paused';
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReducedMotion(value); });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => { active = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    activity.setValue(0);
    if (reducedMotion || (!busy && phase !== 'speaking')) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(activity, { toValue: 1, duration: busy ? 1200 : 750, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(activity, { toValue: 0, duration: busy ? 1200 : 750, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [activity, busy, phase, reducedMotion]);
  const signal = listening ? level : activity;
  const scale = signal.interpolate({ inputRange: [0, 1], outputRange: [1, reducedMotion ? 1 : 1.18] });
  const glow = signal.interpolate({ inputRange: [0, 1], outputRange: [0.18, 0.65] });
  const icon = quiet ? 'mic-off' : phase === 'speaking' ? 'volume-high' : busy ? 'sparkles' : 'mic';
  return <View style={[styles.stage, compact && { height: 96 }]} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
    <Animated.View style={[styles.halo, { opacity: quiet ? 0.12 : glow, transform: [{ scale }] }]} />
    <Animated.View style={[styles.ring, { transform: [{ scale }], opacity: quiet ? 0.45 : 1 }]}>
      <View style={styles.core}>
        <View style={styles.cyan} /><View style={styles.pink} /><View style={styles.blue} />
        <View style={styles.center}><Ionicons name={icon} size={28} color="white" /></View>
      </View>
    </Animated.View>
    {listening && <View style={styles.meter}>{[0.45, 0.75, 1, 0.75, 0.45].map((weight, index) =>
      <Animated.View key={index} style={[styles.bar, { transform: [{ scaleY: level.interpolate({ inputRange: [0, 1], outputRange: [0.18, weight] }) }] }]} />
    )}</View>}
  </View>;
}

const styles = StyleSheet.create({
  stage: { height: 130, alignItems: 'center', justifyContent: 'center', width: '100%' },
  halo: { position: 'absolute', width: 112, height: 112, borderRadius: 56, backgroundColor: '#34DFEA' },
  ring: { width: 88, height: 88, borderRadius: 44, borderWidth: 2, borderColor: '#B7F9FF', padding: 4, backgroundColor: '#171E49' },
  core: { flex: 1, borderRadius: 40, backgroundColor: '#7751DC', overflow: 'hidden' },
  cyan: { position: 'absolute', width: 66, height: 66, borderRadius: 33, backgroundColor: '#24D4DD', left: -12, top: -18, opacity: 0.9 },
  pink: { position: 'absolute', width: 68, height: 68, borderRadius: 34, backgroundColor: '#EE69BB', right: -26, top: 2, opacity: 0.8 },
  blue: { position: 'absolute', width: 64, height: 52, borderRadius: 32, backgroundColor: '#4369E8', left: 2, bottom: -18, opacity: 0.9 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  meter: { position: 'absolute', bottom: 0, flexDirection: 'row', gap: 4, alignItems: 'center', height: 22 },
  bar: { width: 4, height: 20, borderRadius: 3, backgroundColor: '#AEF8EC' },
});
