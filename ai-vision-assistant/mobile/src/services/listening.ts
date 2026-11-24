/** Bounded mono PCM buffer for one utterance, including a short lead-in. */
export class SpeechWindow {
  private chunks: Int16Array[] = [];
  private length = 0;
  private voice = 0;
  private silence = 0;
  private noise = 90;
  active = false;

  constructor(readonly rate: number) {}

  push(samples: Int16Array): 'waiting' | 'speech' | 'complete' {
    let energy = 0;
    for (const value of samples) energy += value * value;
    const rms = Math.sqrt(energy / Math.max(1, samples.length));
    const loud = rms > Math.max(this.active ? 180 : 260, this.noise * (this.active ? 2 : 3));
    this.chunks.push(samples);
    this.length += samples.length;
    if (!this.active) {
      if (!loud) this.noise = 0.95 * this.noise + 0.05 * rms;
      this.voice = loud ? this.voice + samples.length : 0;
      while (this.chunks.length > 1 && this.length - this.chunks[0].length >= this.rate * 0.45) {
        this.length -= this.chunks.shift()!.length;
      }
      if (this.voice < this.rate * 0.15) return 'waiting';
      this.active = true;
    }
    this.silence = loud ? 0 : this.silence + samples.length;
    return this.silence >= this.rate * 1.15 || this.length >= this.rate * 24 ? 'complete' : 'speech';
  }

  wav(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(44 + this.length * 2);
    const view = new DataView(bytes.buffer);
    const tag = (offset: number, value: string) => {
      for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);
    };
    tag(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); tag(8, 'WAVE');
    tag(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, this.rate, true);
    view.setUint32(28, this.rate * 2, true); view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, bytes.length - 44, true);
    const pcm = new Int16Array(bytes.buffer, 44);
    let offset = 0;
    for (const chunk of this.chunks) { pcm.set(chunk, offset); offset += chunk.length; }
    return bytes;
  }
}

export function isCameraQuestion(text: string): boolean {
  const clean = text.trim().toLowerCase().replace(/[\u064b-\u065f]/g, '');
  return /[?؟]$/.test(clean) || /^(?:is|are|does|do|has|have|can|could|should|would)\s+(?:the|this|that|there|these|those|you|i|we|it|anyone|someone)\b/.test(clean)
    || /\b(what|who|whose|where|when|why|which|how|can you|could you|is (this|that|there|it)|are (these|those|there)|do you|does (this|that)|describe|read|identify|tell me|show me|count)\b/.test(clean)
    || /(?:^|\s)(?:ما|ماذا|من|أين|اين|كيف|هل|كم|أي|شو|وين|مين|ليش|فيه|اقرأ|اقرا|صف|وصفلي|احكيلي)(?:\s|$)/.test(clean);
}
