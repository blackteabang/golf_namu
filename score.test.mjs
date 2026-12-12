import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(root, 'score.js'), 'utf8');
const sandbox = { globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(code, sandbox);
const { GolfScore } = sandbox;

assert.ok(GolfScore, 'GolfScore should load');

const {
    hasScore,
    getOverPar,
    parseHandicap,
    getNetScore,
    formatNet,
    compareRank,
    rankPlayers
} = GolfScore;

// --- 사용자 재현 케이스 (핵심 버그) ---
assert.equal(getNetScore(2, -4), 6, '핸디 -4, 오늘 +2 → 스코어 6');
assert.equal(formatNet(getNetScore(2, -4)), '+6');

// 그로스 타수 입력(74 = 파72 기준 +2)도 같은 스코어가 나와야 함
assert.equal(getOverPar(74), 2);
assert.equal(getNetScore(74, -4), 6);

// --- 핸디캡 부호 ---
assert.equal(getNetScore(2, 0), 2, '핸디 0이면 오버파가 곧 스코어');
assert.equal(getNetScore(2, 18), -16, '양수 핸디: 2 - 18 = -16');
assert.equal(getNetScore(2, 4), -2, '양수 핸디 4: 2 - 4 = -2 (예전 버그와 구분)');
assert.equal(parseHandicap(-4), -4);
assert.equal(parseHandicap('-4'), -4);
assert.equal(parseHandicap(0), 0);
assert.equal(parseHandicap(undefined), 0);

// --- 오늘 언더파 / 이븐파 ---
assert.equal(getNetScore(-5, -4), -1, '오늘 -5, 핸디 -4 → -5 - (-4) = -1');
assert.equal(getNetScore(0, -4), 4, '오늘 이븐(0), 핸디 -4 → 4');
assert.equal(getNetScore(0, 18), -18, '오늘 이븐(0), 핸디 18 → -18');
assert.equal(getNetScore(-3, 10), -13, '오늘 언더파, 양수 핸디');

// --- 0 vs 미입력 ---
assert.equal(hasScore({ score: 0 }), true, '0은 이븐파로 유효한 입력');
assert.equal(hasScore({ score: null }), false);
assert.equal(hasScore({ score: undefined }), false);
assert.equal(hasScore({ score: '' }), false);
assert.equal(hasScore({}), false);
assert.equal(getOverPar(0), 0);
assert.equal(getOverPar(null), 0);

assert.equal(GolfScore.parseMulligan(''), 0);
assert.equal(GolfScore.parseMulligan(null), 0);
assert.equal(GolfScore.parseMulligan(0), 0);
assert.equal(GolfScore.parseMulligan('0'), 0);
assert.equal(GolfScore.parseMulligan(-2), 0);
assert.equal(GolfScore.parseMulligan('2'), 2);
assert.equal(GolfScore.effectiveScore(85, 2), 83);
assert.equal(GolfScore.effectiveScore(85, ''), 85);
assert.equal(GolfScore.effectiveScore('', 2), null);
assert.equal(getNetScore(GolfScore.effectiveScore(85, 2), 11), 0, '85에서 멀 2를 빼면 오버파 11, 핸디 11이면 스코어 0');
const strokeLabel = GolfScore.formatPlayerStrokes({ strokes: 85, mulligan: 2, score: 83 });
assert.equal(strokeLabel.includes('85 ('), true);
assert.equal(strokeLabel.includes('>멀<span class="mulligan-num">-2</span>'), true);
assert.equal(strokeLabel.includes('멀 -'), false);
assert.equal(GolfScore.formatPlayerStrokes({ strokes: 85, mulligan: 0, score: 85 }), '85');
assert.equal(GolfScore.formatPlayerStrokes({ score: 12 }), '12');
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const header = page.slice(page.indexOf('<thead>'), page.indexOf('</thead>'));
assert.equal(header.indexOf('핸디') < header.indexOf('오버파'), true);
assert.equal(header.includes('순위'), true);
assert.equal(header.includes('스코어'), true);
const withMulligan = { strokes: 85, mulligan: 2, score: 83, handy: 11 };
const plain = { score: 80, handy: 0 };
assert.equal(compareRank(withMulligan, plain) < 0, true);

// --- 순위: 낮은 스코어 승리, 동점이면 핸디가 낮은 쪽 ---
const a = { name: 'A', score: 2, handy: -4 }; // net +6
const b = { name: 'B', score: 2, handy: 18 }; // net -16
const ranked = [a, b].sort((x, y) => compareRank(x, y, false));
assert.equal(ranked[0].name, 'B', '스코어가 더 낮은 B가 1등');
assert.equal(ranked[1].name, 'A');

const tieLow = { name: 'lowH', score: 2, handy: -4 }; // net 6
const tieHigh = { name: 'highH', score: 10, handy: 4 }; // net 6
const tied = [tieHigh, tieLow].sort((x, y) => compareRank(x, y, false));
assert.equal(tied[0].name, 'lowH', '스코어가 같으면 핸디가 더 낮은(-4) 쪽이 앞선다');
assert.deepEqual(Array.from(rankPlayers([tieHigh, tieLow], false).ranks), [1, 2], '핸디가 다르면 공동 순위가 아니다');

const tiedSame = rankPlayers([
    { name: '나중', score: 13, handy: 6 },
    { name: '먼저', score: 13, handy: 6 }
], false);
assert.deepEqual(Array.from(tiedSame.players, (p) => p.name), ['나중', '먼저'], '스코어와 핸디가 같으면 입력 순서');
assert.deepEqual(Array.from(tiedSame.ranks), [1, 1]);
assert.deepEqual(Array.from(rankPlayers([
    { name: '가', score: 1, handy: 0 },
    { name: '나', score: 1, handy: 0 },
    { name: '다', score: 1, handy: 0 },
    { name: '라', score: 4, handy: 0 }
], false).ranks), [1, 1, 1, 4], '공동 1위 셋이면 다음은 4위');

const midEntered = { name: 'entered', score: 8, handy: 0 };
const midEmpty = { name: 'empty', score: null, handy: 0 };
const mid = [midEmpty, midEntered].sort((x, y) => compareRank(x, y, true));
assert.equal(mid[0].name, 'entered', '중간 순위에서는 미입력 선수를 뒤로');
assert.deepEqual(Array.from(rankPlayers([
    { name: 'even', score: 0, handy: 0 },
    { name: 'blank', score: null, handy: 0 },
    { name: 'blank2', score: null, handy: 0 }
], true).ranks), [1, 2, 3], '미입력은 0점과 공동이 아니다');

// 실데이터: 스코어가 같아도 핸디가 낮으면 앞선다. 나무·굿샷만 스코어와 핸디가 같아 공동 5위.
const live = [
    ['핸디깡패', 12, 11],
    ['골프만', 1, -1],
    ['짱창', 4, -1],
    ['이글버디', 13, 8],
    ['나무', 13, 6],
    ['굿샷', 13, 6],
    ['돌풍', 18, 11],
    ['드기네', 8, -1],
    ['내멋대로까', 13, 4],
    ['용사장', 18, 9],
    ['유리', 16, 6],
    ['또봉이', 12, 1]
].map(([name, score, handy]) => ({ name, score, handy }));
const liveRank = rankPlayers(live, false);
assert.deepEqual(Array.from(liveRank.players, (p) => p.name), live.map((p) => p.name));
assert.deepEqual(Array.from(liveRank.ranks), [1, 2, 3, 4, 5, 5, 7, 8, 9, 10, 11, 12]);
assert.deepEqual(Array.from(rankPlayers([live[3], live[2]], false).players, (p) => p.name), ['짱창', '이글버디']);

console.log('score tests passed');
