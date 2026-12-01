/** Normalize microphone PCM loudness for the visual meter; this is not speech recognition. */
export function microphoneLevel(samples: Int16Array): number {
  if (!samples.length) return 0;
  let energy = 0;
  for (const value of samples) energy += value * value;
  const rms = Math.sqrt(energy / samples.length);
  // Suppress a quiet noise floor, with a logarithmic range for normal speech.
  return Math.max(0, Math.min(1, Math.log10(Math.max(90, rms) / 90) / 1.7));
}
