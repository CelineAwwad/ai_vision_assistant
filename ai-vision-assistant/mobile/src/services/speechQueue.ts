export type Prepared<T> = { value: T } | { error: unknown };

/** Play in order, preparing at most one section ahead. Settle preparation before cleanup. */
export async function playSpeechQueue<T>(sections: string[], prepare: (text: string) => Promise<T>,
  play: (value: T) => Promise<void>, signal: AbortSignal): Promise<void> {
  if (!sections.length || signal.aborted) return;
  const load = (text: string): Promise<Prepared<T>> => prepare(text).then(value => ({ value }), error => ({ error }));
  let pending: Promise<Prepared<T>> | undefined = load(sections[0]);
  try {
    for (let index = 0; index < sections.length; index++) {
      const prepared: Prepared<T> = await pending!;
      pending = undefined;
      if (signal.aborted) return;
      if ('error' in prepared) throw prepared.error;
      if (index + 1 < sections.length) pending = load(sections[index + 1]);
      await play(prepared.value);
      if (signal.aborted) return;
    }
  } finally {
    if (pending) await pending;
  }
}
