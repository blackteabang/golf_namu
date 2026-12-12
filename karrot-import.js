// 당근 채팅 멤버 캡처에서 닉네임을 고르고 기존 참여자와 맞춘다.
// 브라우저 스크립트와 Node 테스트가 같이 쓴다. OCR 자체는 하지 않는다.
(function (global) {
    var SEED = {
        'id버미': '버미',
        '율전마돈나': '율전동마돈나',
        '목표는굿샷': '굿샷',
        '족팡매': '족팡매야',
        '작은거인': '또봉이',
        'Pretty박정희': '고수친척'
    };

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

    function aliasKey(nickname) {
        return String(nickname == null ? '' : nickname).trim().replace(/[.#$[\]/\u0000-\u001f]/g, '_');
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

    function seedTarget(nickname) {
        var wanted = normalize(nickname);
        var keys = Object.keys(SEED);
        for (var i = 0; i < keys.length; i++) {
            if (normalize(keys[i]) === wanted) return SEED[keys[i]];
        }
        return '';
    }

    function findByName(players, name) {
        var wanted = normalize(name);
        if (!wanted) return null;
        for (var i = 0; i < players.length; i++) {
            if (normalize(players[i] && players[i].name) === wanted) return players[i];
        }
        return null;
    }

    function findById(players, id) {
        for (var i = 0; i < players.length; i++) {
            if (players[i] && String(players[i].id) === String(id)) return players[i];
        }
        return null;
    }

    function levenshtein(a, b) {
        var prev = [];
        var curr = [];
        var i;
        var j;
        for (j = 0; j <= b.length; j++) prev[j] = j;
        for (i = 1; i <= a.length; i++) {
            curr[0] = i;
            for (j = 1; j <= b.length; j++) {
                var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
                curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
            }
            var swap = prev;
            prev = curr;
            curr = swap;
        }
        return prev[b.length];
    }

    function similarity(a, b) {
        if (!a || !b || a === b) return a && a === b ? 1 : null;
        var short = a.length <= b.length ? a : b;
        var long = a.length <= b.length ? b : a;
        if (short.length < 2) return null;
        if (long.indexOf(short) !== -1) return 0.7 + 0.3 * (short.length / long.length);
        var dist = levenshtein(a, b);
        var maxDist = Math.min(a.length, b.length) >= 6 ? 2 : 1;
        if (dist > maxDist) return null;
        return 0.65 * (1 - dist / Math.max(a.length, b.length));
    }

    function fuzzyPlayer(nickname, players) {
        var norm = normalize(nickname);
        var best = null;
        (players || []).forEach(function (player) {
            var other = normalize(player && player.name);
            var score = similarity(norm, other);
            if (score == null || score < 0.55) return;
            if (!best || score > best.score) best = { player: player, score: score };
        });
        return best ? best.player : null;
    }

    function matchNickname(nickname, players, aliases) {
        var list = players || [];
        var key = aliasKey(nickname);
        var stored = aliases && key ? aliases[key] : null;
        if (stored == null && aliases) stored = aliases[normalize(nickname)];
        if (stored != null) {
            var aliased = findById(list, stored);
            if (aliased) return { nickname: nickname, playerId: aliased.id, kind: 'alias' };
        }
        var seeded = findByName(list, seedTarget(nickname));
        if (seeded) return { nickname: nickname, playerId: seeded.id, kind: 'alias' };
        var exact = findByName(list, nickname);
        if (exact) return { nickname: nickname, playerId: exact.id, kind: 'exact' };
        var fuzzy = fuzzyPlayer(nickname, list);
        if (fuzzy) return { nickname: nickname, playerId: fuzzy.id, kind: 'fuzzy' };
        return { nickname: nickname, playerId: null, kind: 'new' };
    }

    function matchNicknames(nicknames, players, aliases) {
        return (nicknames || []).map(function (nickname) {
            return matchNickname(nickname, players, aliases);
        });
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

    // 고른 사람만 참여. 나머지는 비참여. 선수는 지우지 않는다.
    function applyImport(players, aliases, rows, now, newId) {
        var next = (players || []).map(clonePlayer);
        var active = {};
        var nextAliases = {};
        Object.keys(aliases || {}).forEach(function (key) {
            if (aliases[key] != null && aliases[key] !== '') nextAliases[key] = aliases[key];
        });
        Object.keys(SEED).forEach(function (nick) {
            var target = findByName(next, SEED[nick]);
            var key = aliasKey(nick);
            if (target && key && nextAliases[key] == null) nextAliases[key] = target.id;
        });
        (rows || []).forEach(function (row) {
            if (!row || row.choice === 'skip' || row.choice == null || row.choice === '') return;
            var nickname = String(row.nickname || '').trim();
            if (!nickname) return;
            var player = null;
            if (row.choice === 'new') {
                player = findByName(next, nickname);
                if (!player) {
                    player = {
                        id: newId(),
                        name: nickname,
                        handy: 0,
                        score: null,
                        isActive: true,
                        updatedAt: now,
                        scoreUpdatedAt: 0
                    };
                    next.push(player);
                }
            } else {
                player = findById(next, row.choice);
            }
            if (!player) return;
            active[String(player.id)] = true;
            var key = aliasKey(nickname);
            if (key && normalize(player.name) !== normalize(nickname)) nextAliases[key] = player.id;
        });
        next.forEach(function (player) {
            var on = !!active[String(player.id)];
            if ((player.isActive !== false) !== on) {
                player.isActive = on;
                player.updatedAt = now;
            }
        });
        return { players: next, aliases: nextAliases };
    }

    var api = {
        SEED: SEED,
        normalize: normalize,
        aliasKey: aliasKey,
        extractNicknames: extractNicknames,
        matchNickname: matchNickname,
        matchNicknames: matchNicknames,
        applyImport: applyImport
    };

    global.GolfKarrot = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
