// 홈 화면 설치 배너를 언제, 어떤 문구로 보일지 정한다.
(function (global) {
    var DISMISS_MS = 7 * 24 * 60 * 60 * 1000;

    function dismissed(at, now) {
        at = Number(at) || 0;
        if (!at) return false;
        return (Number(now) || 0) - at < DISMISS_MS;
    }

    function isIOS(ua, nav) {
        ua = ua || '';
        if (/iPhone|iPad|iPod|CriOS|FxiOS|EdgiOS/i.test(ua)) return true;
        nav = nav || {};
        return /Macintosh/i.test(ua) && Number(nav.maxTouchPoints) > 1;
    }

    function isChromeIOS(ua) {
        return /CriOS/i.test(ua || '');
    }

    function isInApp(ua) {
        return /KAKAOTALK|NAVER\(|NAVER\b|DaumApps|DaumDevice|FBAN|FBAV|Instagram|Line\//i.test(ua || '');
    }

    function isKakao(ua) {
        return /KAKAOTALK/i.test(ua || '');
    }

    function isKakaoAndroid(ua) {
        return isKakao(ua) && /Android/i.test(ua || '');
    }

    function modeOf(env) {
        env = env || {};
        if (env.standalone) return 'hidden';
        if (env.inApp && env.ios) return 'ios-inapp';
        if (env.inApp) return 'inapp';
        if (env.ios && env.chrome) return 'ios-chrome';
        if (env.ios) return 'ios-safari';
        if (env.hasPrompt) return 'prompt';
        return 'manual';
    }

    function shouldShow(env) {
        env = env || {};
        var mode = modeOf(env);
        if (env.standalone || mode === 'hidden') return false;
        if (env.force) return true;
        if (mode === 'manual') return false;
        return !dismissed(env.dismissedAt, env.now);
    }

    function copyFor(mode) {
        if (mode === 'ios' || mode === 'ios-safari' || mode === 'ios-chrome' || mode === 'ios-inapp') {
            var guide = guideFor(mode === 'ios' ? 'ios-safari' : mode);
            return { title: guide.title, detail: guide.steps[0], action: '' };
        }
        if (mode === 'inapp') {
            return { title: '브라우저에서 열기', detail: '홈 화면 설치는 Chrome·삼성 인터넷에서', action: '' };
        }
        if (mode === 'manual') {
            return { title: '홈 화면에 추가', detail: '브라우저 메뉴에서 설치할 수 있어요', action: '' };
        }
        return { title: '홈 화면에 추가', detail: '앱처럼 바로 열기', action: '추가' };
    }

    function guideFor(mode) {
        if (mode === 'ios-chrome') {
            return {
                title: '홈 화면에 추가',
                lead: 'iPhone Chrome에서도 공유 메뉴로 홈 화면에 넣을 수 있습니다.',
                steps: [
                    '주소창의 공유 버튼 □↑ 을 누르세요.',
                    '버튼이 안 보이면 오른쪽 ⋮ 메뉴에서 공유를 찾으세요.',
                    "'홈 화면에 추가'를 누르세요."
                ],
                pointer: '↓ 주소창의 공유 □↑  또는  ⋮ 메뉴',
                copyLink: false,
                kakaoOpen: false
            };
        }
        if (mode === 'ios-inapp') {
            return {
                title: 'Safari에서 열기',
                lead: '카카오톡·네이버·다음 안에서는 홈 화면에 추가할 수 없습니다.',
                steps: [
                    '아래 버튼으로 Safari에서 이 페이지를 여세요. 안 되면 링크를 복사하세요.',
                    'Safari 아래 막대의 공유 □↑ 을 누르세요. iOS 26이면 … 메뉴 안의 공유입니다.',
                    "'홈 화면에 추가'를 누르세요."
                ],
                pointer: '',
                copyLink: true,
                kakaoOpen: true
            };
        }
        return {
            title: '홈 화면에 추가',
            lead: 'Safari에서 두 단계면 앱처럼 열 수 있습니다.',
            steps: [
                '화면 아래 막대의 공유 버튼 □↑ 을 누르세요.',
                'iOS 26에서는 아래쪽 … 메뉴를 연 다음 공유를 누르세요.',
                "'홈 화면에 추가'를 누르세요."
            ],
                pointer: '↓ 아래 공유 □↑  또는  … 메뉴',
            copyLink: false,
            kakaoOpen: false
        };
    }

    function kakaoExternal(pageUrl) {
        return 'kakaotalk://web/openExternal?url=' + encodeURIComponent(pageUrl);
    }

    function chromeIntent(pageUrl) {
        var url = new URL(pageUrl);
        var scheme = url.protocol.replace(':', '');
        return 'intent://' + url.host + url.pathname + url.search + '#Intent;scheme=' + scheme + ';package=com.android.chrome;end';
    }

    function skipsFetch(url) {
        var host = '';
        try {
            host = new URL(url).hostname || '';
        } catch (error) {
            return true;
        }
        return host.indexOf('firebase') !== -1 || host.indexOf('googleapis.com') !== -1 || host.indexOf('gstatic.com') !== -1;
    }

    global.GolfInstall = {
        DISMISS_MS: DISMISS_MS,
        dismissed: dismissed,
        isIOS: isIOS,
        isChromeIOS: isChromeIOS,
        isInApp: isInApp,
        isKakao: isKakao,
        isKakaoAndroid: isKakaoAndroid,
        modeOf: modeOf,
        shouldShow: shouldShow,
        copyFor: copyFor,
        guideFor: guideFor,
        kakaoExternal: kakaoExternal,
        chromeIntent: chromeIntent,
        skipsFetch: skipsFetch
    };
})(typeof globalThis !== 'undefined' ? globalThis : this);
