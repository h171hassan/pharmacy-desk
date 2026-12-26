// LAN discovery: the app broadcasts a probe, the server answers with where it
// is and which pharmacy it belongs to. No configuration, no DNS.
import dgram from 'node:dgram';

export const DISCOVERY_PORT = 47801;
export const PROBE = 'PHARMADESK_DISCOVER_V1';

export function startDiscovery({ port = DISCOVERY_PORT, info } = {}) {
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (msg, rinfo) => {
    if (msg.toString('utf8').trim() !== PROBE) return;
    let payload = {};
    try {
      payload = info();
    } catch {}
    const reply = Buffer.from(JSON.stringify({ app: 'pharmadesk', ...payload }), 'utf8');
    sock.send(reply, rinfo.port, rinfo.address);
  });
  sock.on('error', () => {});
  sock.bind(port);
  return {
    close: () => {
      try { sock.close(); } catch {}
    },
    port,
  };
}
