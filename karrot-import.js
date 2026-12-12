// 당근 채팅 멤버 캡처에서 닉네임을 그대로 고른다.
// 브라우저 스크립트와 Node 테스트가 같이 쓴다. OCR 자체는 하지 않는다.
(function (global) {
    var UI = {
        '채팅': true,
        '채팅방': true,
        '참여자': true,
        '참여': true,
        '내프로필': true,
        '프로필': true,
        '방장': true,
        '부방장': true,
        '매너온도': true,
        '매너': true,
        '온도': true,
        '당근': true,
        '나가기': true,
        '설정': true,
        '알림': true,
        '검색': true,
        '더보기': true,
        '닫기': true,
        '멤버': true,
        '회원': true,
        '초대': true,
        '강퇴': true,
        '차단': true,
        '차단하기': true,
        '온라인': true,
        '오프라인': true,
        '접속중': true,
        '활동중': true,
        '오늘': true,
        '어제': true,
        '오전': true,
        '오후': true,
        '방금': true,
        '읽음': true,
        '안읽음': true,
        '메시지': true,
        '사진': true,
        '동영상': true,
        '보내기': true,
        '취소': true,
        '확인': true,
        '완료': true,
        '편집': true,
        '삭제': true,
        '신고': true,
        '전체': true,
        '관리': true,
        '닉네임': true,
        '이름': true,
        '단톡방': true,
        '오픈채팅': true,
        '그룹채팅': true,
        '대화상대': true,
        '채팅방나가기': true,
        '참여자목록': true,
        '멤버목록': true
    };

    function normalize(value) {
        return String(value == null ? '' : value)
            .normalize('NFKC')
            .toLowerCase()
            .replace(/[\s\u3000]+/g, '')
            .replace(/[^0-9a-z\u3131-\u318e\uac00-\ud7a3]/g, '');
    }

    function isUiToken(token) {
        var key = normalize(token);
        return !key || !!UI[key];
    }

    function cleanLine(line) {
        var text = String(line || '').replace(/\u00b0/g, '℃');
        text = text.replace(/\d+(?:[.,]\d+)?\s*[℃도cC]/g, ' ');
        text = text.replace(/\d{1,2}\s*:\s*\d{2}/g, ' ');
        text = text.replace(/\d+\s*(분|시간|일|초)\s*전/g, ' ');
        text = text.replace(/(오전|오후)\s*\d{1,2}(\s*:\s*\d{2})?/g, ' ');
        text = text.replace(/\d+\s*명/g, ' ');
        text = text.replace(/[|·•∙・]/g, ' ');
        var kept = text.split(/\s+/).filter(function (part) {
            return part && !isUiToken(part) && !/^\d+(?:[.,]\d+)?$/.test(part);
        });
        return kept.join(' ').trim();
    }

    function extractNicknames(ocrText) {
        var lines = String(ocrText || '').split(/\r?\n/);
        var start = 0;
        var i;
        for (i = 0; i < lines.length; i++) {
            if (normalize(lines[i]).indexOf('참여자') !== -1) start = i + 1;
        }
        var end = lines.length;
        for (i = start; i < lines.length; i++) {
            if (normalize(cleanLine(lines[i])) === '내프로필' || normalize(lines[i]).indexOf('내프로필') !== -1) {
                end = i;
                break;
            }
        }
        var out = [];
        var seen = {};
        for (i = start; i < end; i++) {
            var nickname = cleanLine(lines[i]);
            var key = normalize(nickname);
            if (!key || key.length < 2 || key.length > 20 || seen[key] || UI[key]) continue;
            seen[key] = true;
            out.push(nickname);
        }
        return out;
    }

    function clonePlayer(player) {
        return {
            id: player.id,
            name: player.name,
            handy: player.handy,
            score: player.score,
            isActive: player.isActive !== false,
            updatedAt: player.updatedAt || 0,
            scoreUpdatedAt: player.scoreUpdatedAt || 0
        };
    }

    // 적힌 이름과 같은 선수만 참여. 없으면 핸디 0으로 만들고, 나머지는 비참여. 지우지는 않는다.
    function applyImport(players, names, now, newId) {
        var next = (players || []).map(clonePlayer);
        var wanted = {};
        (names || []).forEach(function (name) {
            var nickname = String(name || '').trim();
            if (!nickname) return;
            wanted[nickname] = true;
            var found = false;
            next.forEach(function (player) {
                if (String(player.name || '').trim() === nickname) found = true;
            });
            if (!found) {
                next.push({
                    id: newId(),
                    name: nickname,
                    handy: 0,
                    score: null,
                    isActive: true,
                    updatedAt: now,
                    scoreUpdatedAt: 0
                });
            }
        });
        next.forEach(function (player) {
            var on = !!wanted[String(player.name || '').trim()];
            if ((player.isActive !== false) !== on) {
                player.isActive = on;
                player.updatedAt = now;
            }
        });
        return { players: next };
    }

    var api = {
        normalize: normalize,
        extractNicknames: extractNicknames,
        applyImport: applyImport
    };

    global.GolfKarrot = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
