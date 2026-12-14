import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// На машине с VPN флаг --node-ip не ограничивает список сокетов ICE.
export function wifiAddress(name, interfaces = networkInterfaces()) {
  const addresses = (Object.hasOwn(interfaces, name) ? interfaces[name] : []) ?? [];
  const candidates = addresses.filter(
    ({ address, internal }) =>
      !internal && isIPv4(address) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address),
  );
  if (!name || candidates.length !== 1) {
    throw new Error('Укажите сетевой интерфейс с одним частным IPv4-адресом. Проверьте подключение к Wi-Fi.');
  }
  return candidates[0].address;
}

export function wifiConfig(name, interfaces) {
  const address = wifiAddress(name, interfaces);
  return [
    'port: 17880',
    'bind_addresses: ["127.0.0.1"]',
    'rtc:',
    '  tcp_port: 17981',
    '  udp_port: 17982',
    '  use_external_ip: false',
    '  ips:',
    '    includes: ["' + address + '/32"]',
    'room:',
    '  auto_create: false',
    '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(wifiConfig(process.argv[2]));
}
