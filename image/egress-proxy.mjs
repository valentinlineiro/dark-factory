// The only way out for a container that holds an agent login: an HTTPS CONNECT proxy that
// opens a tunnel to listed hosts on port 443 and to nothing else, local addresses included.
// EGRESS_ALLOW: comma-separated host names; "*.example.com" matches subdomains only.
// EGRESS_LEARN=1 allows everything and logs it, to find what a tool needs.
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';

const allow = (process.env.EGRESS_ALLOW ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const learn = process.env.EGRESS_LEARN === '1';
const listed = (host) => allow.some((p) => (p.startsWith('*.') ? host.endsWith(p.slice(1)) : host === p));

const local = (ip) => net.isIPv6(ip)
  ? /^(::1?$|f[cd]|fe[89ab]|::ffff:)/i.test(ip)
  : /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|2[3-5]\d\.)/.test(ip);

const log = (verdict, target) => console.log(`${verdict} ${target}`);

http.createServer((_req, res) => { res.writeHead(405).end('CONNECT only'); })
  .on('connect', async (req, client, head) => {
    const [name, port] = (req.url ?? '').split(':');
    const host = (name ?? '').toLowerCase();
    const refuse = (why) => { log(`DENY(${why})`, req.url); client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); };
    client.on('error', () => {});
    if (port !== '443' || (!learn && !listed(host))) return refuse('host');
    try {
      const { address } = await dns.lookup(host);
      if (local(address)) return refuse('local');
      const upstream = net.connect(443, address, () => {
        log('ALLOW', req.url);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        upstream.write(head);
        upstream.pipe(client); client.pipe(upstream);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    } catch { refuse('dns'); }
  })
  .listen(3128, '0.0.0.0');
