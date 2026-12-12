import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const sandbox = { globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(root, 'karrot-import.js'), 'utf8'), sandbox, { filename: 'karrot-import.js' });
const { GolfKarrot } = sandbox;

const sample = [
    '채팅',
    '골프모임',
    '참여자 8',
    'id버미',
    '방장',
    '36.5℃',
    '율전마돈나',
    '37.2°C',
    '작은거인',
    '12:41',
    '내 프로필',
    '매너온도'
].join('\n');

const plain = (value) => JSON.parse(JSON.stringify(value));
assert.deepEqual(plain(GolfKarrot.extractNicknames(sample)), ['id버미', '율전마돈나', '작은거인']);
assert.deepEqual(plain(GolfKarrot.extractNicknames('홍길동\n36.5\n나')), ['홍길동']);

const players = [
    { id: 1, name: '버미', handy: 8, isActive: false, updatedAt: 1 },
    { id: 2, name: '율전동마돈나', handy: 4, isActive: true, updatedAt: 1 },
    { id: 3, name: '굿샷', handy: 2, isActive: true, updatedAt: 1 },
    { id: 4, name: '족팡매야', handy: 6, isActive: false, updatedAt: 1 },
    { id: 5, name: '또봉이', handy: 10, isActive: true, updatedAt: 1 },
    { id: 6, name: '고수친척', handy: 1, isActive: false, updatedAt: 1 },
    { id: 7, name: '나무', handy: 3, isActive: true, updatedAt: 1 },
    { id: 8, name: '민수', handy: 9, isActive: true, updatedAt: 1 }
];

assert.equal(GolfKarrot.matchNickname('id버미', players, {}).playerId, 1);
assert.equal(GolfKarrot.matchNickname('율전마돈나', players, {}).playerId, 2);
assert.equal(GolfKarrot.matchNickname('목표는굿샷', players, {}).playerId, 3);
assert.equal(GolfKarrot.matchNickname('족팡매', players, {}).playerId, 4);
assert.equal(GolfKarrot.matchNickname('작은거인', players, {}).playerId, 5);
assert.equal(GolfKarrot.matchNickname('Pretty박정희', players, {}).playerId, 6);
assert.equal(GolfKarrot.matchNickname('버미', players, {}).kind, 'exact');
assert.equal(GolfKarrot.matchNickname('나무늘보', players, {}).playerId, 7);
assert.equal(GolfKarrot.matchNickname('버미이', players, {}).kind, 'fuzzy');
assert.equal(GolfKarrot.matchNickname('새친구', players, {}).kind, 'new');
assert.equal(GolfKarrot.matchNickname('id버미', players, { 'id버미': 8 }).playerId, 8, '저장된 별칭이 시드보다 먼저다');

let seq = 20;
const applied = GolfKarrot.applyImport(players, {}, [
    { nickname: 'id버미', choice: 1 },
    { nickname: '작은거인', choice: 5 },
    { nickname: '새친구', choice: 'new' },
    { nickname: '민수', choice: 'skip' }
], 50, () => seq++);

assert.equal(applied.players.length, players.length + 1);
assert.equal(applied.players.find((p) => p.name === '새친구').handy, 0);
assert.equal(applied.players.find((p) => p.name === '새친구').isActive, true);
assert.equal(applied.players.find((p) => p.id === 1).isActive, true);
assert.equal(applied.players.find((p) => p.id === 5).isActive, true);
assert.equal(applied.players.find((p) => p.id === 8).isActive, false);
assert.equal(applied.players.find((p) => p.id === 8).updatedAt, 50);
assert.equal(applied.players.find((p) => p.id === 2).isActive, false);
assert.equal(applied.aliases['id버미'], 1);
assert.equal(applied.aliases['작은거인'], 5);
assert.equal(applied.aliases['목표는굿샷'], 3, '있는 선수 별칭은 적용 때 심는다');
assert.equal(applied.aliases['새친구'], undefined);
assert.equal(applied.players.every((p) => players.some((old) => old.id === p.id) || p.name === '새친구'), true);

console.log('karrot import tests passed');
