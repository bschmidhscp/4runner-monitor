// Read-only guard: only modes 01, 03, 21 and AT setup commands may ever be sent.
const ALLOWED = /^(AT|01|03|21)/i;
// shortcut: common BLE OBD service UUIDs, unverified for the CX; check the real one on first pairing and trim the list.
const SERVICES = [0xfff0, 0xffe0, 0x18f0, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'];

export function createLinkFromChars(writeChar, notifyChar, { timeoutMs = 2000 } = {}) {
  let buf = '', waiter = null, header = null, queue = Promise.resolve();
  const dropped = [];
  const dec = new TextDecoder(), enc = new TextEncoder();
  notifyChar.addEventListener('characteristicvaluechanged', (e) => {
    buf += dec.decode(e.target.value);
    if (buf.includes('>') && waiter) waiter(buf.slice(0, buf.indexOf('>')).trim());
  });
  const raw = (cmd) => new Promise((resolve) => {
    buf = '';
    const timer = setTimeout(() => { waiter = null; resolve('NO DATA'); }, timeoutMs);
    waiter = (text) => { clearTimeout(timer); waiter = null; resolve(text); };
    const data = enc.encode(cmd + '\r');
    (writeChar.writeValueWithoutResponse ? writeChar.writeValueWithoutResponse(data) : writeChar.writeValue(data)).catch(() => waiter?.('NO DATA'));
  });
  const link = {
    send(cmd) {
      if (!ALLOWED.test(cmd)) return Promise.reject(new Error(`Refusing non-read command: ${cmd}`));
      const run = queue.then(() => raw(cmd));
      queue = run.catch(() => {});
      return run;
    },
    async request(hdr, cmd) { // switch ECU header only when it changes
      if (hdr !== header) { await link.send(`ATSH${hdr}`); header = hdr; }
      return link.send(cmd);
    },
    close() {},
    onDisconnect: (fn) => dropped.push(fn),
    _disconnected: () => dropped.forEach((f) => f()),
  };
  return link;
}

// Previously paired CX, if the browser can list it (lets the page reconnect without the picker).
export async function knownCx() {
  try { return (await navigator.bluetooth.getDevices()).find((d) => d.name?.startsWith('OBDLink')) ?? null; } catch { return null; }
}

export async function connectCx(known) {
  const device = known || await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'OBDLink' }], optionalServices: SERVICES });
  const server = await device.gatt.connect();
  let write, notify;
  for (const svc of await server.getPrimaryServices()) {
    for (const c of await svc.getCharacteristics()) {
      write ||= c.properties.write || c.properties.writeWithoutResponse ? c : null;
      notify ||= c.properties.notify || c.properties.indicate ? c : null;
    }
    if (write && notify) break;
  }
  if (!write || !notify) throw new Error('No OBD service found on this adapter');
  await notify.startNotifications();
  const link = createLinkFromChars(write, notify);
  link.close = () => device.gatt.disconnect();
  device.addEventListener('gattserverdisconnected', () => link._disconnected());
  for (const c of ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP6']) await link.send(c);
  return link;
}
