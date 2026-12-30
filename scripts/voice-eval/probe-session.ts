/** Sends session.update variants and prints what the API accepts (no responses are created, so no cost). */
import WebSocket from 'ws';
import { buildRealtimeSession, REALTIME_MODEL } from '../../src/lib/voice-interview/realtime';
import { apiKey } from './openai';

const variants: Record<string, Record<string, unknown>> = JSON.parse(process.argv[2] ?? '{"default":{}}');
async function probe(name: string, patch: Record<string, unknown>) {
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${REALTIME_MODEL}`, {
    headers: { Authorization: `Bearer ${apiKey()}` },
  });
  await new Promise<void>((resolve) => {
    ws.on('message', (m) => {
      const e = JSON.parse(m.toString());
      if (e.type === 'session.created') {
        console.log(name, 'created.reasoning=', JSON.stringify(e.session.reasoning));
        ws.send(
          JSON.stringify({
            type: 'session.update',
            session: { ...buildRealtimeSession('You are a test.', 'es'), ...patch },
          }),
        );
      } else if (e.type === 'session.updated') {
        const s = e.session;
        console.log(
          name,
          'UPDATED reasoning=',
          JSON.stringify(s.reasoning),
          'td=',
          JSON.stringify(s.audio?.input?.turn_detection),
        );
        ws.close();
        resolve();
      } else if (e.type === 'error') {
        console.log(name, 'ERROR', JSON.stringify(e.error));
        ws.close();
        resolve();
      }
    });
  });
}
(async () => {
  for (const [k, v] of Object.entries(variants)) await probe(k, v);
})();
