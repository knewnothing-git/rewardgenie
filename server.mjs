// RewardGenie server: Next.js app + a WebSocket proxy to the Wispr Flow Voice Interface API.
// The browser never sees WISPR_API_KEY: it talks to /api/wispr, and this process opens the
// upstream socket with the key attached.
import { createServer } from 'node:http';
import next from 'next';
import { WebSocketServer, WebSocket } from 'ws';

const dev = !(process.argv.includes('--prod') || process.env.NODE_ENV === 'production');
const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOSTNAME || '0.0.0.0';
const WISPR_URL = 'wss://platform-api.wisprflow.ai/api/v1/dash/ws';
const MAX_SESSIONS = 20; // concurrent voice sessions
const MAX_SESSION_MS = 90_000; // no single utterance needs longer

function wisprKey() {
  const k = (process.env.WISPR_API_KEY || '').trim();
  return k && k !== 'placeholder' ? k : null;
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();
const nextUpgrade = app.getUpgradeHandler();

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });

wss.on('connection', (client) => {
  const send = (obj) => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(obj));
  const key = wisprKey();
  if (!key) {
    send({ status: 'error', error: 'WISPR_API_KEY is not configured on the server' });
    return client.close(1011, 'not configured');
  }

  const upstream = new WebSocket(`${WISPR_URL}?api_key=${encodeURIComponent('Bearer ' + key)}`);
  const pending = []; // client messages that arrive before the upstream socket opens
  let started = false;
  const limit = setTimeout(() => client.close(1008, 'session too long'), MAX_SESSION_MS);
  client.on('close', () => clearTimeout(limit));

  const forward = (msg) => (upstream.readyState === WebSocket.OPEN ? upstream.send(msg) : pending.push(msg));

  upstream.on('open', () => pending.splice(0).forEach((m) => upstream.send(m)));
  upstream.on('message', (data) => client.readyState === WebSocket.OPEN && client.send(data.toString()));
  upstream.on('error', (err) => send({ status: 'error', error: `Wispr upstream: ${err.message}` }));
  upstream.on('close', () => client.readyState === WebSocket.OPEN && client.close());

  client.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send({ status: 'error', error: 'invalid JSON' });
    }
    // Only three message shapes are accepted from the browser; anything else is dropped.
    if (msg.type === 'start' && !started) {
      started = true;
      const language = Array.isArray(msg.language) ? msg.language.filter((l) => typeof l === 'string').slice(0, 4) : ['en'];
      const dictionary = Array.isArray(msg.dictionary) ? msg.dictionary.filter((w) => typeof w === 'string').slice(0, 100) : [];
      forward(
        JSON.stringify({
          type: 'auth',
          language,
          context: { app: { name: 'RewardGenie', type: 'ai' }, dictionary_context: dictionary },
        }),
      );
    } else if (started && msg.type === 'append' && Number.isInteger(msg.position) && msg.audio_packets) {
      const p = msg.audio_packets;
      forward(
        JSON.stringify({
          type: 'append',
          position: msg.position,
          audio_packets: {
            packets: Array.isArray(p.packets) ? p.packets.filter((x) => typeof x === 'string') : [],
            volumes: Array.isArray(p.volumes) ? p.volumes.filter((x) => typeof x === 'number') : [],
            packet_duration: Number(p.packet_duration) || 0.5,
            audio_encoding: 'wav',
            byte_encoding: 'base64',
          },
        }),
      );
    } else if (started && msg.type === 'commit' && Number.isInteger(msg.total_packets)) {
      forward(JSON.stringify({ type: 'commit', total_packets: msg.total_packets }));
    }
  });
  client.on('close', () => upstream.readyState <= WebSocket.OPEN && upstream.close());
});

const server = createServer((req, res) => handle(req, res));
server.on('upgrade', (req, socket, head) => {
  if (req.url?.startsWith('/api/wispr')) {
    // Only this app's own pages may spend the Wispr key: the browser's Origin must match our host.
    let sameOrigin = false;
    try {
      sameOrigin = new URL(req.headers.origin).host === req.headers.host;
    } catch {}
    if (!sameOrigin || wss.clients.size >= MAX_SESSIONS) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  } else {
    nextUpgrade(req, socket, head); // Next.js dev HMR socket
  }
});
server.listen(port, hostname, () => {
  console.log(`> RewardGenie ready on http://localhost:${port} (${dev ? 'dev' : 'production'})`);
  console.log(`> Wispr Flow STT: ${wisprKey() ? 'API key configured' : 'no key, browser Web Speech only'}`);
});
