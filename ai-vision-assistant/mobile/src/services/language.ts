/** Choose a playback voice from the text when no recognized question language is available. */
export function textLanguage(text: string): 'en' | 'ar' {
  const arabic = (text.match(/[\u0621-\u064A\u066E-\u06D3]/g) ?? []).length;
  const english = (text.match(/[a-z]/gi) ?? []).length;
  return arabic > english ? 'ar' : 'en';
}
