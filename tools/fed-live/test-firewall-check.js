#!/usr/bin/env node
'use strict';
/** test-firewall-check.js - lan-run.js's reading of the firewall rule, on netsh's text. Reads and changes nothing on this PC. */
const { remoteOk, ruleProblem } = require('./firewall-check');
let n = 0, bad = 0;
const check = (name, ok) => { n++; if (!ok) bad++; console.log((ok ? 'ok    ' : 'FAIL  ') + name); };
const IP = '192.168.51.194', EXE = 'C:\\Apps\\AionDX\\resources\\aioncore.exe';
for (const r of ['LocalSubnet', '192.168.51.0/24', '192.168.51.0/255.255.255.0', '192.168.51.192/26', '192.168.51.192/255.255.255.192']) check('accepted: ' + r, remoteOk(r, IP));
for (const r of ['Any', '', undefined, '192.168.0.0/16', '192.168.50.0/23', '0.0.0.0/0', '192.168.52.0/24', '192.168.51.0/26', '26.0.0.0/8', '192.168.51.0/255.255.0.255', '192.168.51.194', '192.168.51.194/32',
  '192.168.51.0/24,26.0.0.0/8', 'LocalSubnet,26.0.0.0/8', '192.168.51.0/33', '192.168.51.999/24', '192.168.51.0-192.168.51.255']) check('refused: ' + r, !remoteOk(r, IP));
const rule = (o) => { const f = { Enabled: 'Yes', Direction: 'In', Profiles: 'Private', LocalIP: 'Any', RemoteIP: '192.168.51.0/24', Protocol: 'TCP', LocalPort: '47840', RemotePort: 'Any', 'Edge traversal': 'No', Program: EXE, Action: 'Allow', ...o };
  return '\r\nRule Name:                            AionDX federation\r\n----------------------------------------------------------------------\r\n' + Object.entries(f).map(([k, v]) => (k + ':').padEnd(38) + v + '\r\n').join(''); };
const p = (t) => ruleProblem(t + '\r\nOk.\r\n', { port: 47840, program: EXE, ip: IP });
check('the right rule', p(rule()) === null);
check('the program in other capitals is the same file', p(rule({ Program: EXE.toUpperCase() })) === null);
check('no rule', /absent/.test(p('\r\nNo rules match the specified criteria.\r\n')));
for (const [k, v] of [['Direction', 'Out'], ['Profiles', 'Domain,Private,Public'], ['RemoteIP', 'Any'], ['Protocol', 'UDP'], ['LocalPort', '47820'], ['Program', 'C:\\x\\aioncore.exe'], ['Action', 'Block'], ['Enabled', 'No']]) check('wrong ' + k + ' is named', (p(rule({ [k]: v })) || '').includes(k.toLowerCase() + '=' + v));
check('a second range on a line of its own is seen', p(rule({ RemoteIP: '192.168.51.0/24\r\n                                      26.0.0.0/8' })) !== null);
check('a second, wider rule of the same name is seen', p(rule() + rule({ RemoteIP: 'Any' })) !== null);
check('a disabled second one does not matter', p(rule() + rule({ RemoteIP: 'Any', Enabled: 'No' })) === null);
check('text that holds no rule is not taken for a right one', p('something else') !== null);
console.log((n - bad) + '/' + n);
process.exit(bad ? 1 : 0);
