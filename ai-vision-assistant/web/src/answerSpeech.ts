export function answerUtterance(text: string, language: string, rate: number) {
  const utterance = new SpeechSynthesisUtterance(text);
  const locale = language === 'ar' ? 'ar-SA' : language === 'en' ? 'en-US' : language;
  const family = locale.split('-')[0].toLowerCase();
  const localVoices = window.speechSynthesis.getVoices().filter(voice =>
    voice.localService && voice.lang.toLowerCase().split(/[-_]/)[0] === family);
  const voice = localVoices.find(candidate => candidate.lang.replace('_', '-').toLowerCase() === locale.toLowerCase())
    ?? localVoices[0];
  utterance.lang = voice?.lang || locale;
  if (voice) utterance.voice = voice;
  utterance.rate = rate;
  return utterance;
}
