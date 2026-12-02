// OSC bridge for the editor's OSC input nodes: browsers can't receive UDP, so this listens for OSC on UDP and
// passes every message to the editor over a local WebSocket as JSON { a: address, v: [numbers] }.
//
//   npm run osc-bridge                 (OSC on UDP port 9000, WebSocket on 8765)
//   npm run osc-bridge -- 7000         (another UDP port)
//
// Only listens on this machine's own address for the WebSocket; the UDP port is open to the network so phones
// and tablets (TouchOSC etc.) can send to it. No dependencies.
import { createHash } from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';

const UDP_PORT = Number(process.argv[2] ?? 9000);
const WS_PORT = 8765;

// ---- OSC decoding (messages and bundles; int, float, double, string, true / false / nil) ----
function readString(buf, off) {
  let end = off;
  while (end < buf.length && buf[end] !== 0) end++;
  return [buf.toString('utf8', off, end), (end + 4) & ~3];
}

function decode(buf, out) {
  if (buf.length >= 8 && buf.toString('ascii', 0, 8) === '#bundle\0') {
    let off = 16; // tag + time tag
    while (off + 4 <= buf.length) {
      const size = buf.readInt32BE(off);
      off += 4;
      if (size <= 0 || off + size > buf.length) break;
      decode(buf.subarray(off, off + size), out);
      off += size;
    }
    return;
  }
  let [address, off] = readString(buf, 0);
  if (!address.startsWith('/')) return;
  let tags = ',';
  if (off < buf.length && buf[off] === 0x2c) [tags, off] = readString(buf, off);
  const v = [];
  for (const t of tags.slice(1)) {
    if (t === 'f') (v.push(buf.readFloatBE(off)), (off += 4));
    else if (t === 'i') (v.push(buf.readInt32BE(off)), (off += 4));
    else if (t === 'd') (v.push(buf.readDoubleBE(off)), (off += 8));
    else if (t === 'h') (v.push(Number(buf.readBigInt64BE(off))), (off += 8));
    else if (t === 'T') v.push(1);
    else if (t === 'F' || t === 'N') v.push(0);
    else if (t === 's') {
      const [s, next] = readString(buf, off);
      off = next;
      const n = Number(s);
      if (Number.isFinite(n)) v.push(n);
    } else break; // blobs and the rest: not used
  }
  out.push({ a: address, v });
}

// ---- minimal WebSocket server (text frames out; incoming frames are ignored) ----
const clients = new Set();

function frame(text) {
  const data = Buffer.from(text, 'utf8');
  const head = data.length < 126 ? Buffer.from([0x81, data.length]) : data.length < 65536 ? Buffer.from([0x81, 126, data.length >> 8, data.length & 255]) : null;
  if (!head) return null;
  return Buffer.concat([head, data]);
}

const server = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end(`DemoTool OSC bridge: OSC on UDP ${UDP_PORT} -> WebSocket ws://127.0.0.1:${WS_PORT}\n`);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  clients.add(socket);
  console.log(`editor connected (${clients.size})`);
  socket.on('data', (d) => {
    // a close frame from the browser: answer and hang up
    if ((d[0] & 0x0f) === 0x8) socket.end(Buffer.from([0x88, 0]));
  });
  const drop = () => clients.delete(socket);
  socket.on('close', drop);
  socket.on('error', drop);
});

server.listen(WS_PORT, '127.0.0.1', () => console.log(`WebSocket for the editor: ws://127.0.0.1:${WS_PORT}`));

const udp = dgram.createSocket('udp4');
let count = 0;
udp.on('message', (msg) => {
  const out = [];
  try {
    decode(msg, out);
  } catch {
    return;
  }
  for (const m of out) {
    if (count++ < 5) console.log(`${m.a} ${m.v.join(' ')}`);
    else if (count === 6) console.log('… (further messages not printed)');
    const f = frame(JSON.stringify(m));
    if (f) for (const c of clients) c.write(f);
  }
});
udp.on('listening', () => console.log(`Listening for OSC on UDP port ${UDP_PORT}`));
udp.on('error', (e) => {
  console.error(`UDP port ${UDP_PORT}: ${e.message}`);
  process.exit(1);
});
udp.bind(UDP_PORT);
