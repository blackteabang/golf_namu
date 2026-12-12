import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const sandbox = { globalThis: {}, URL };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(new URL('./install-prompt.js', import.meta.url), 'utf8'), sandbox, { filename: 'install-prompt.js' });
const GolfInstall = sandbox.GolfInstall;
const now = Date.parse('2026-11-17T00:00:00Z');
const day = 24 * 60 * 60 * 1000;

assert.equal(GolfInstall.shouldShow({ standalone: true, hasPrompt: true, now }), false);
assert.equal(GolfInstall.shouldShow({ hasPrompt: true, dismissedAt: now - 2 * day, now }), false);
assert.equal(GolfInstall.shouldShow({ hasPrompt: true, dismissedAt: now - 8 * day, now }), true);
assert.equal(GolfInstall.modeOf({ ios: true }), 'ios-safari');
assert.equal(GolfInstall.modeOf({ inApp: true, ios: true }), 'ios-inapp');
assert.equal(GolfInstall.modeOf({ ios: true, chrome: true }), 'ios-chrome');
assert.equal(GolfInstall.shouldShow({ ios: true, now }), true);
assert.equal(GolfInstall.shouldShow({ ios: true, dismissedAt: now - 2 * day, now, force: true }), true);
assert.equal(GolfInstall.shouldShow({ standalone: true, ios: true, force: true, now }), false);
const safari = GolfInstall.guideFor('ios-safari');
assert.equal(safari.steps.some((step) => step.includes('□↑')), true);
assert.equal(safari.steps.some((step) => step.includes('…')), true);
assert.equal(safari.steps.some((step) => step.includes('홈 화면에 추가')), true);
const chrome = GolfInstall.guideFor('ios-chrome');
assert.equal(chrome.steps[0].includes('주소창'), true);
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const ipadMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const crios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/119.0.6045.109 Mobile/15E148 Safari/604.1';
const kakaoIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 KAKAOTALK 10.0.0';
assert.equal(GolfInstall.isIOS(iphone), true);
assert.equal(GolfInstall.isIOS(ipadMac, { maxTouchPoints: 5 }), true);
assert.equal(GolfInstall.isIOS(ipadMac, { maxTouchPoints: 0 }), false);
assert.equal(GolfInstall.isChromeIOS(crios), true);
assert.equal(GolfInstall.isInApp(kakaoIos), true);
assert.equal(GolfInstall.isInApp('Mozilla/5.0 (iPhone) DaumApps/7.0'), true);
assert.equal(GolfInstall.kakaoExternal('https://blackteabang.github.io/golf_namu/').startsWith('kakaotalk://web/openExternal?url='), true);
assert.equal(GolfInstall.copyFor('prompt').detail, '앱처럼 바로 열기');
assert.equal(GolfInstall.isKakaoAndroid('Mozilla/5.0 (Linux; Android 14) KAKAOTALK'), true);
assert.equal(GolfInstall.isInApp('Mozilla/5.0 NAVER(inapp)'), true);
assert.equal(GolfInstall.chromeIntent('https://blackteabang.github.io/golf_namu/').includes('package=com.android.chrome'), true);
assert.equal(GolfInstall.skipsFetch('https://namugolf-2c1f8-default-rtdb.firebaseio.com/golf_namu.json'), true);
assert.equal(GolfInstall.skipsFetch('https://blackteabang.github.io/golf_namu/app.js?v=20261212g'), false);

const worker = fs.readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
assert.equal(worker.includes("var VERSION = '20261212g'"), true);
assert.equal(worker.includes("var CACHE = 'golf-namu-' + VERSION"), true);
assert.equal(worker.includes('firebase'), true);
assert.equal(worker.includes("addEventListener('fetch'"), true);

const apple = fs.readFileSync(new URL('./icons/apple-touch-icon.png', import.meta.url));
assert.equal(apple.readUInt32BE(16), 180);
assert.equal(apple.readUInt32BE(20), 180);
assert.equal(apple[25], 2, 'apple touch icon must be opaque RGB');

const manifest = JSON.parse(fs.readFileSync(new URL('./manifest.webmanifest', import.meta.url), 'utf8'));
assert.equal(manifest.name, '싱글벙글골프');
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any'), true);
assert.equal(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'), true);

console.log('install prompt tests passed');
