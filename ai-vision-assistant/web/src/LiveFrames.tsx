import { useEffect, useState } from 'react';

type Frame = { id: number; session_code: string; captured_at: string };

export function LiveFrames({ apiUrl }: { apiUrl: string }) {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [selected, setSelected] = useState<Frame | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const base = apiUrl.replace(/\/$/, '');
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(base + '/live/recordings', { signal: controller.signal });
        if (!response.ok) throw new Error('Saved live frames are unavailable.');
        const data = await response.json();
        if (!controller.signal.aborted) { setFrames(data); setError(''); }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load frames.');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [base]);

  return <div>
    <h3>Saved live frames</h3>
    <p>Choose a frame to ask about that moment. Older live frames expire as the storage limit is reached.</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 12 }}>
      {frames.map(frame => <button key={frame.id} type="button" disabled={busy} aria-pressed={selected?.id === frame.id}
        onClick={() => { setSelected(frame); setAnswer(''); }}>
        <img loading="lazy" src={`${base}/live/${frame.session_code}/frames/${frame.id}/image`}
          alt={'Saved camera view at ' + new Date(frame.captured_at).toLocaleTimeString()} style={{ width: '100%', borderRadius: 8 }} />
        <span>{new Date(frame.captured_at).toLocaleString()}</span>
      </button>)}
    </div>
    {frames.length === 0 && !error && <p>Saved frames will appear when the phone starts streaming.</p>}
    {selected && <form className="memory-form" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setAnswer('');
      try {
        const response = await fetch(`${base}/live/${selected.session_code}/frames/${selected.id}/question`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question, language: 'en' }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Could not answer the question.');
        setAnswer(data.answer);
      } catch (err) { setAnswer(err instanceof Error ? err.message : 'Could not answer.'); }
      finally { setBusy(false); }
    }}>
      <label htmlFor="saved-live-question">Question about the selected frame</label>
      <input id="saved-live-question" value={question} maxLength={500} required onChange={event => setQuestion(event.target.value)} />
      <button disabled={busy || !question.trim()}>{busy ? 'Answering…' : 'Ask about this frame'}</button>
    </form>}
    {!!answer && <p role="status">{answer}</p>}
    {!!error && <p role="status">{error}</p>}
  </div>;
}
