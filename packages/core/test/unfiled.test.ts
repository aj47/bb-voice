// A session with no thread (started from the new-thread page) must not lose the conversation at hang-up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveSession } from '../src';
import { unfiledThreadMessage } from '../src/liveSession';
import { fakeBb, fakeLivePlatform, tick } from './fakes';

vi.spyOn(console, 'log').mockImplementation(() => {});

const SETTINGS = { model: 'gpt-live-1', voice: 'marin', delegateModel: 'gpt-6-luna' };
let session: LiveSession | null = null;
afterEach(() => session?.stop());

async function start(threadId: string | null) {
  const bb = fakeBb({ thr_cur: { title: 'Kanban commit' } });
  const appended: { threadId: string; entries: any[] }[] = [];
  bb.client.appendTranscript = async (threadId: string, entries: any[]) => void appended.push({ threadId, entries });
  const live = fakeLivePlatform();
  session = new LiveSession(live.platform as any, bb.client, threadId, threadId ? 'Kanban commit' : 'New thread', SETTINGS, () => {}, 'proj_home');
  await session.start();
  live.emit({ type: 'session.started' });
  const say = (text: string) => live.emit({ type: 'session.input_transcript.delta', delta: text });
  const hear = (text: string) => live.emit({ type: 'session.output_transcript.delta', delta: text });
  return { bb, live, appended, say, hear };
}

describe('LiveSession: conversations with no thread', () => {
  it('files the conversation in a new thread at hang-up', async () => {
    const { bb, appended, say, hear } = await start(null);
    say('What do I want to work on next?');
    hear('Tell me what you enjoyed most.');
    say('Building things people use.');
    session!.stop();
    await tick(5);

    const created = bb.calls.filter((c) => c.method === 'createThread');
    expect(created).toHaveLength(1);
    expect(created[0].args[0]).toBe('proj_home');
    const message = created[0].args[1] as string;
    expect(message).toContain('Me: What do I want to work on next?');
    expect(message).toContain('Voice: Tell me what you enjoyed most.');
    expect(message).toContain('Me: Building things people use.');
    expect(message).toContain('Take no other action');

    expect(appended).toHaveLength(1);
    expect(appended[0].threadId).toBe('thr_new1');
    expect(appended[0].entries.map((e) => e.text).sort()).toEqual(['Building things people use.', 'Tell me what you enjoyed most.', 'What do I want to work on next?']);
  });

  it('creates nothing when nothing was said', async () => {
    const { bb, appended } = await start(null);
    session!.stop();
    await tick(5);
    expect(bb.calls.filter((c) => c.method === 'createThread')).toHaveLength(0);
    expect(appended).toHaveLength(0);
  });

  it('keeps writing to the current thread when there is one', async () => {
    const { bb, appended, say } = await start('thr_cur');
    say('Is it done?');
    session!.stop();
    await tick(5);
    expect(bb.calls.filter((c) => c.method === 'createThread')).toHaveLength(0);
    expect(appended).toEqual([{ threadId: 'thr_cur', entries: [expect.objectContaining({ role: 'user', text: 'Is it done?' })] }]);
  });

  it('files once even if stop is called twice', async () => {
    const { bb, say } = await start(null);
    say('Quick thought.');
    session!.stop();
    session!.stop();
    await tick(5);
    expect(bb.calls.filter((c) => c.method === 'createThread')).toHaveLength(1);
  });

  it('retries a failed append', async () => {
    vi.useFakeTimers();
    try {
      const { bb, say } = await start('thr_cur');
      let fails = 2;
      const got: string[] = [];
      bb.client.appendTranscript = async (id: string) => {
        if (fails-- > 0) throw new Error('offline');
        got.push(id);
      };
      say('Hello?');
      session!.stop();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(got).toEqual(['thr_cur']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('unfiledThreadMessage', () => {
  it('cuts very long transcripts', () => {
    const text = 'x'.repeat(7000);
    const entries = Array.from({ length: 20 }, (_, i) => ({ role: 'user' as const, text, at: i }));
    const message = unfiledThreadMessage(entries);
    expect(message.length).toBeLessThan(61_000);
    expect(message).toContain('transcript cut here');
  });
});
