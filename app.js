const app = {
    // 푸터에 보이는 버전. 캐시된 예전 스크립트면 이 숫자가 안 바뀐다.
    APP_VERSION: '20261212g',
    playerQuery: '',
    // 👥 선수들의 정보(이름, 핸디캡 등)를 담아둘 빈 바구니(배열)예요.
    players: [],
    aliases: {},
    // 🎲 3명씩 짜여진 조들을 담아둘 바구니예요.
    rooms: [],
    // 🏆 과거의 경기 기록이에요. 통계는 이 목록을 읽기만 하고, 선택 월은 화면에서만 기억해요.
    history: [],
    statsMonth: null,
    statsScope: 'all',
    statsExpanded: false,
    statsPanels: null,

    // ☁️ 서버 (Firebase Realtime Database) 상태
    server: {
        dbUrl: '',
        isConnected: false,
        dbRef: null
    },

    // 브라우저 비밀 창고 키. 두 창 테스트(?mock=1&client=a)만 접두어를 붙여 캐시를 나눈다.
    lsGet(key) {
        return localStorage.getItem((this._storagePrefix || '') + key);
    },

    lsSet(key, value) {
        localStorage.setItem((this._storagePrefix || '') + key, value);
    },

    lsRemove(key) {
        localStorage.removeItem((this._storagePrefix || '') + key);
    },

    // 🚀 프로그램이 처음 켜질 때 가장 먼저 실행되는 '준비 운동' 단계예요!
    init() {
        this.sync = (typeof GolfSync !== 'undefined') ? GolfSync.createSyncClient() : null;
        this._storagePrefix = '';
        this._announceNext = false;
        this._needsSync = false;
        this._connKnown = false;
        this._offlineGraceMs = 3000;
        this._lastReachAt = 0;
        try {
            const params = new URLSearchParams(window.location.search);
            if (params.get('mock') === '1') {
                this._mockMode = true;
                const clientId = (params.get('client') || '').replace(/[^a-zA-Z0-9_-]/g, '');
                if (clientId) this._storagePrefix = 'mock_' + clientId + ':';
            }
        } catch (e) {
            this._mockMode = false;
        }
        this.cacheDOM(); // 화면에 있는 버튼들을 자바스크립트가 기억하게 해요.
        this.bindEvents(); // 버튼을 눌렀을 때 어떤 행동을 할지 귀를 달아줘요.
        this.loadFromStorage(); // 컴퓨터 비밀창고(로컬 스토리지)에서 예전 기록을 불러와요.
        this.migrateHistory(); // 기존 기록을 최신 스코어/순위 기준으로 업데이트해요.
        if (this.sync && this.sync.noteBaseline) this.sync.noteBaseline(this.currentState());
        this.initServer(); // 클라우드 서버와 연결하고 최신 데이터를 불러와요.
        this.showAppVersion();
        this.dropStaleWorkers();
        this.setupInstall();
        this.renderPlayerList(); // 화면에 선수들 이름을 예쁘게 그려줘요.
        window.addEventListener('pagehide', () => {
            if (this._syncTimer) this.flushSync({ announce: false });
        });
        
        const savedStep = this.lsGet('golf_bet_current_step');
        
        // ⛳ 게임 중(조가 배정된 상태)일 때는 '최종 순위 보기'를 누르기 전까지 '지금 게임중' 화면을 유지해요!
        if (this.rooms && this.rooms.length > 0) {
            this.renderRooms();
            if (savedStep === 'results') {
                this.calculateRanking(false, false, { silent: true });
            } else {
                this.showStep('rooms', { silent: true }); // 켠 직후에는 다른 폰의 화면을 끌어오지 않아요.
            }
        } else {
            this.showStep('players', { silent: true });
        }
    },

    // 🔄 예전에 저장된 기록들이 예전 계산법(Net Score)으로 되어 있다면, 새로운 스코어 계산법으로 모두 바꿔주는 마법의 기능이에요.
    historyStorageKey(record) {
        if (typeof GolfSync !== 'undefined' && GolfSync.historyKey) return GolfSync.historyKey(record);
        if (record && record.sessionId) return String(record.sessionId);
        return 'id_' + (record && record.id != null ? record.id : 0);
    },

    migrateHistory() {
        let migrated = false;
        const beforeKeys = (this.history || []).map(record => this.historyStorageKey(record));
        if (this.history && this.history.length > 0) {
            // 9월 1일 데이터 일괄 삭제 요청 처리
            const oldLen = this.history.length;
            this.history = this.history.filter(record => record.date !== '2026-09-01');
            if (oldLen !== this.history.length) migrated = true;

            this.history.forEach(record => {
                let needsSort = false;
                record.players.forEach(p => {
                    const newScore = this.getNetScore(p.score, p.handy);
                    if (p.net !== newScore) {
                        p.net = newScore;
                        needsSort = true;
                    }
                });

                const oldOrder = JSON.stringify(record.players.map(p => p.name));
                record.players.sort((a, b) => {
                    if (a.net !== b.net) return a.net - b.net; // 점수가 낮은 순
                    return this.parseHandicap(a.handy) - this.parseHandicap(b.handy); // 동점일 땐 핸디가 낮은 사람이 승리
                });
                const newOrder = JSON.stringify(record.players.map(p => p.name));
                
                if (needsSort || oldOrder !== newOrder) {
                    migrated = true;
                }
            });

            // 같은 날·같은 참가자·4시간 안의 중복(점수가 달라도)은 가장 최근 한 줄만 남긴다.
            if (typeof GolfHistory !== 'undefined' && GolfHistory.collapseStoredDuplicates) {
                const collapsed = GolfHistory.collapseStoredDuplicates(this.history);
                if (collapsed.changed) {
                    this.history = collapsed.history;
                    migrated = true;
                }
            }

            if (migrated) {
                // 시작/수신 때는 내용이 실제로 바뀐 경우에만 로컬에 반영한다.
                // 여기서 서버로 바로 쓰면 첫 스냅샷을 놓치거나 쓰기 루프가 생긴다.
                const afterKeys = new Set((this.history || []).map(record => this.historyStorageKey(record)));
                const now = Date.now();
                beforeKeys.forEach(key => {
                    if (!afterKeys.has(key) && this.sync) this.sync.tombstoneHistory(key, now);
                });
                this.lsSet('golf_bet_history', JSON.stringify(this.history));
                this.persistSyncMeta();
                console.log("기존 경기 기록이 새로운 스코어 및 랭킹 기준으로 업데이트되었습니다.");
            }
        }
        return migrated;
    },

    cacheDOM() {
        this.playerNameInput = document.getElementById('player-name');
        this.playerHandyInput = document.getElementById('player-handy');
        this.addPlayerBtn = document.getElementById('add-player-btn');
        this.playerList = document.getElementById('player-list');
        this.playerCountEl = document.getElementById('player-count');
        this.assignRoomsBtn = document.getElementById('assign-rooms-btn');
        
        this.roomsContainer = document.getElementById('rooms-container');
        this.viewMidResultsBtn = document.getElementById('view-mid-results-btn');
        this.viewResultsBtn = document.getElementById('view-results-btn');
        this.saveGameBtn = document.getElementById('save-game-btn');
        this.resetRoomsBtn = document.getElementById('reset-rooms-btn');
        
        this.resultsBody = document.getElementById('results-body');
        this.restartBtn = document.getElementById('restart-btn');
        this.showHistoryBtn = document.getElementById('show-history-btn');
        this.historyStats = document.getElementById('history-stats');
        this.historyContainer = document.getElementById('history-container');

        this.steps = {
            players: document.getElementById('step-players'),
            rooms: document.getElementById('step-rooms'),
            results: document.getElementById('step-results'),
            history: document.getElementById('step-history')
        };
    },

    bindEvents() {
        if (this.addPlayerBtn) this.addPlayerBtn.addEventListener('click', () => this.addPlayer());
        const openAddBtn = document.getElementById('open-add-player-btn');
        if (openAddBtn) openAddBtn.addEventListener('click', () => this.openAddPlayerModal());
        const cancelAddBtn = document.getElementById('cancel-add-player-btn');
        if (cancelAddBtn) cancelAddBtn.addEventListener('click', () => this.closeAddPlayerModal());
        const karrotBtn = document.getElementById('karrot-import-btn');
        const karrotFile = document.getElementById('karrot-file');
        if (karrotBtn && karrotFile) {
            karrotBtn.addEventListener('click', () => {
                karrotFile.value = '';
                karrotFile.click();
            });
            karrotFile.addEventListener('change', () => {
                const files = Array.from(karrotFile.files || []);
                if (files.length) this.importKarrotFiles(files);
            });
        }
        const karrotCancel = document.getElementById('karrot-cancel');
        if (karrotCancel) karrotCancel.addEventListener('click', () => this.closeKarrotModal());
        const karrotApply = document.getElementById('karrot-apply');
        if (karrotApply) karrotApply.addEventListener('click', () => this.applyKarrotImport());
        const karrotExtra = document.getElementById('karrot-extra-btn');
        if (karrotExtra) karrotExtra.addEventListener('click', () => this.addKarrotName());
        const karrotModal = document.getElementById('karrot-modal');
        if (karrotModal) {
            karrotModal.addEventListener('click', (event) => {
                if (event.target === karrotModal && !this._karrotBusy) this.closeKarrotModal();
            });
        }
        const karrotRows = document.getElementById('karrot-rows');
        if (karrotRows) {
            karrotRows.addEventListener('change', (event) => {
                const select = event.target;
                if (!select || !select.dataset || select.dataset.karrotChoice == null) return;
                this.readKarrotChoices();
                this.updateKarrotCount();
            });
        }
        const addModal = document.getElementById('add-player-modal');
        if (addModal) {
            addModal.addEventListener('click', (event) => {
                if (event.target === addModal) this.closeAddPlayerModal();
            });
        }
        const playerSearch = document.getElementById('player-search');
        if (playerSearch) {
            playerSearch.addEventListener('input', () => {
                this.playerQuery = playerSearch.value || '';
                this.renderPlayerList();
            });
        }
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            if (this.isAddPlayerModalOpen()) this.closeAddPlayerModal();
            const karrot = document.getElementById('karrot-modal');
            if (karrot && !karrot.hidden && !this._karrotBusy) this.closeKarrotModal();
        });
        this.assignRoomsBtn.addEventListener('click', () => this.assignRooms());
        if (this.viewMidResultsBtn) this.viewMidResultsBtn.addEventListener('click', () => this.calculateRanking(false, true));
        this.viewResultsBtn.addEventListener('click', () => this.calculateRanking());
        this.restartBtn.addEventListener('click', () => this.restart());
        this.showHistoryBtn.addEventListener('click', () => this.showHistory());
        const refreshBtn = document.getElementById('refresh-server-btn');
        if (refreshBtn) refreshBtn.addEventListener('click', () => this.refreshFromServer());
        if (this.historyStats) {
            this.historyStats.addEventListener('click', (event) => this.onHistoryStatsClick(event));
        }

        if (this.saveGameBtn) {
            this.saveGameBtn.addEventListener('click', () => {
                this.saveToStorage();
                this.saveCurrentGameToStorage();
                this.publishLive(this.currentStep || 'rooms');
                this.flushSync({ explicit: true, announce: true });
            });
        }

        if (this.resetRoomsBtn) {
            this.resetRoomsBtn.addEventListener('click', () => {
                if (confirm('조 편성을 초기화하고 처음부터 다시 시작하시겠습니까?')) {
                    this.rooms = [];
                    this.clearGameSession();
                    this.saveCurrentGameToStorage();
                    this.showStep('players');
                }
            });
        }
        
        // Enter key support for input
        this.playerNameInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.openHandyKeypad();
            }
        });
    },

    // 같은 순간에 두 명을 등록해도 선수별 경로가 겹치지 않게 아이디를 나눈다.
    allocateId() {
        let id = Date.now();
        if (this._lastAllocatedId && id <= this._lastAllocatedId) id = this._lastAllocatedId + 1;
        const taken = new Set((this.players || []).map(player => player.id));
        while (taken.has(id)) id += 1;
        this._lastAllocatedId = id;
        return id;
    },

    // ✏️ 새로운 선수를 바구니(players)에 추가하는 기능이에요.
    addPlayer() {
        const name = this.playerNameInput.value.trim();
        const handyRaw = this.playerHandyInput.value.trim();
        const handy = parseInt(handyRaw, 10);

        if (!name) return alert('이름을 입력해주세요.');
        if (isNaN(handy)) return alert('핸디를 숫자로 입력해주세요. (예: 18 또는 -5)');
        if (this.hasDuplicateName(name)) return alert('이미 등록된 이름입니다.');

        const newPlayer = {
            id: this.allocateId(),
            name,
            handy,
            score: null,
            isActive: true,
            updatedAt: Date.now(),
            scoreUpdatedAt: 0
        };

        this.players.push(newPlayer);
        this.saveToStorage();
        this.renderPlayerList();
        
        this.playerNameInput.value = '';
        this.playerHandyInput.value = '';
        this.closeAddPlayerModal();
    },

    // 검색과 중복 확인은 공백을 뺀 이름으로 비교한다. 검색은 부분일치다.
    nameKey(value) {
        return String(value == null ? '' : value).replace(/[\s\u3000]+/g, '').toLowerCase();
    },

    playerNameMatches(name, query) {
        const needle = this.nameKey(query);
        if (!needle) return true;
        return this.nameKey(name).includes(needle);
    },

    hasDuplicateName(name) {
        const key = this.nameKey(name);
        if (!key) return false;
        return (this.players || []).some((player) => this.nameKey(player.name) === key);
    },

    isAddPlayerModalOpen() {
        const modal = document.getElementById('add-player-modal');
        return !!(modal && !modal.hidden);
    },

    openAddPlayerModal() {
        if (this.playerNameInput) this.playerNameInput.value = '';
        if (this.playerHandyInput) this.playerHandyInput.value = '';
        const modal = document.getElementById('add-player-modal');
        if (!modal) return;
        modal.hidden = false;
        if (this.playerNameInput && this.playerNameInput.focus) this.playerNameInput.focus();
    },

    closeAddPlayerModal() {
        const modal = document.getElementById('add-player-modal');
        if (modal) modal.hidden = true;
        if (this.closeKeypad) this.closeKeypad();
    },

    // 당근 채팅 멤버 캡처로 오늘 참여 명단을 맞춘다. 인식은 브라우저에서만 하고, 저장 전에 확인한다.
    openKarrotModal() {
        const modal = document.getElementById('karrot-modal');
        if (modal) modal.hidden = false;
    },

    closeKarrotModal() {
        this._karrotToken = null;
        this._karrotBusy = false;
        const modal = document.getElementById('karrot-modal');
        if (modal) modal.hidden = true;
    },

    setKarrotProgress(label, ratio) {
        const progress = document.getElementById('karrot-progress');
        const review = document.getElementById('karrot-review');
        const labelEl = document.getElementById('karrot-progress-label');
        const fill = document.getElementById('karrot-progress-fill');
        if (progress) progress.hidden = false;
        if (review) review.hidden = true;
        if (labelEl) labelEl.textContent = label;
        if (fill) fill.style.width = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100))) + '%';
    },

    async loadKarrotEngine() {
        if (this._karrotWorker) return this._karrotWorker;
        if (!window.Tesseract) {
            await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
                script.async = true;
                script.onload = () => resolve();
                script.onerror = () => reject(new Error('tesseract'));
                document.head.appendChild(script);
            });
        }
        if (!window.Tesseract || !window.Tesseract.createWorker) throw new Error('tesseract');
        this._karrotWorker = await window.Tesseract.createWorker('kor+eng', 1, {
            logger: (message) => this.onKarrotProgress(message)
        });
        return this._karrotWorker;
    },

    onKarrotProgress(message) {
        if (!message || !this._karrotBusy) return;
        const count = this._karrotImageCount || 1;
        const index = this._karrotImageIndex || 0;
        if (message.status === 'recognizing text') {
            const ratio = (index + (Number(message.progress) || 0)) / count;
            this.setKarrotProgress(`명단을 읽는 중 ${index + 1}/${count}`, ratio);
            return;
        }
        this.setKarrotProgress('한글 인식을 준비하는 중', Math.min(0.12, Number(message.progress) || 0.04));
    },

    async importKarrotFiles(files) {
        if (!window.GolfKarrot) return alert('명단 맞추기 기능을 불러오지 못했습니다.');
        const token = {};
        this._karrotToken = token;
        this._karrotBusy = true;
        this._karrotImageCount = files.length;
        this._karrotImageIndex = 0;
        this.openKarrotModal();
        this.setKarrotProgress('한글 인식을 준비하는 중', 0.02);
        try {
            const worker = await this.loadKarrotEngine();
            if (this._karrotToken !== token) return;
            const texts = [];
            for (let i = 0; i < files.length; i++) {
                this._karrotImageIndex = i;
                this.setKarrotProgress(`명단을 읽는 중 ${i + 1}/${files.length}`, i / files.length);
                const result = await worker.recognize(files[i]);
                if (this._karrotToken !== token) return;
                texts.push(result && result.data && result.data.text ? result.data.text : '');
            }
            const nicknames = GolfKarrot.extractNicknames(texts.join('\n'));
            this._karrotRows = GolfKarrot.matchNicknames(nicknames, this.players, this.aliases).map((row) => ({
                nickname: row.nickname,
                playerId: row.playerId,
                kind: row.kind,
                choice: row.playerId == null ? 'new' : String(row.playerId)
            }));
            this._karrotBusy = false;
            this.renderKarrotReview();
        } catch (error) {
            console.warn('karrot ocr', error);
            this._karrotBusy = false;
            this.closeKarrotModal();
            alert('이미지를 읽지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.');
        }
    },

    karrotKindLabel(kind) {
        if (kind === 'alias') return '별칭';
        if (kind === 'exact') return '같은 이름';
        if (kind === 'fuzzy') return '비슷한 이름';
        return '새 이름';
    },

    renderKarrotReview() {
        const progress = document.getElementById('karrot-progress');
        const review = document.getElementById('karrot-review');
        const rowsEl = document.getElementById('karrot-rows');
        if (progress) progress.hidden = true;
        if (review) review.hidden = false;
        if (!rowsEl) return;
        const options = (this.players || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
        if (!this._karrotRows.length) {
            rowsEl.innerHTML = '<p class="karrot-lead">인식된 이름이 없습니다. 아래에서 직접 추가하세요.</p>';
        } else {
            rowsEl.innerHTML = this._karrotRows.map((row, index) => {
                const playerOptions = options.map((player) => {
                    const selected = String(row.choice) === String(player.id) ? ' selected' : '';
                    return `<option value="${player.id}"${selected}>${this.escapeHtml(player.name)} (핸디 ${player.handy})</option>`;
                }).join('');
                return `
                    <div class="karrot-row">
                        <div>
                            <div class="karrot-row-name">${this.escapeHtml(row.nickname)}</div>
                            <div class="karrot-row-kind">${this.karrotKindLabel(row.kind)}</div>
                        </div>
                        <select data-karrot-choice="${index}" aria-label="${this.escapeHtml(row.nickname)} 연결">
                            ${playerOptions}
                            <option value="new"${row.choice === 'new' ? ' selected' : ''}>새 참여자로 추가</option>
                            <option value="skip"${row.choice === 'skip' ? ' selected' : ''}>제외</option>
                        </select>
                    </div>
                `;
            }).join('');
        }
        this.updateKarrotCount();
    },

    readKarrotChoices() {
        document.querySelectorAll('[data-karrot-choice]').forEach((select) => {
            const index = Number(select.dataset.karrotChoice);
            if (this._karrotRows && this._karrotRows[index]) this._karrotRows[index].choice = select.value;
        });
    },

    updateKarrotCount() {
        const countEl = document.getElementById('karrot-count');
        if (!countEl) return;
        const count = (this._karrotRows || []).filter((row) => row.choice !== 'skip').length;
        countEl.textContent = `참여 ${count}명 · 나머지 참여자는 비참여`;
    },

    addKarrotName() {
        const input = document.getElementById('karrot-extra');
        const nickname = input ? input.value.trim() : '';
        if (!nickname || !window.GolfKarrot) return;
        this.readKarrotChoices();
        const key = GolfKarrot.normalize(nickname);
        if ((this._karrotRows || []).some((row) => GolfKarrot.normalize(row.nickname) === key)) {
            if (input) input.value = '';
            return;
        }
        const match = GolfKarrot.matchNickname(nickname, this.players, this.aliases);
        this._karrotRows.push({
            nickname: match.nickname,
            playerId: match.playerId,
            kind: match.kind,
            choice: match.playerId == null ? 'new' : String(match.playerId)
        });
        if (input) input.value = '';
        this.renderKarrotReview();
    },

    applyKarrotImport() {
        if (!window.GolfKarrot) return;
        this.readKarrotChoices();
        const chosen = (this._karrotRows || []).filter((row) => row.choice !== 'skip' && String(row.nickname || '').trim());
        if (!chosen.length && !confirm('선택한 이름이 없습니다. 모두 비참여로 바꿀까요?')) return;
        const result = GolfKarrot.applyImport(this.players, this.aliases, this._karrotRows, Date.now(), () => this.allocateId());
        this.players = result.players;
        this.aliases = result.aliases || {};
        this.saveToStorage();
        this.renderPlayerList();
        this.closeKarrotModal();
    },

    // 🔘 특정 선수를 오늘 경기에 참여시킬지(참여/비참여) 설정하는 기능이에요.
    // 목록 전체를 다시 그리지 않고, 그 행과 참여 인원만 바로 바꾼 뒤 기존 저장 경로로 올립니다.
    setParticipation(id, isActive) {
        const player = this.players.find(p => p.id === id);
        if (!player || player.isActive === isActive) return;
        player.isActive = isActive;
        player.updatedAt = Date.now();
        this.saveToStorage();
        this.patchPlayerRow(player);
        this.renumberPlayerRows();
        this.updatePlayerCount();
    },

    toggleParticipation(id) {
        const player = this.players.find(p => p.id === id);
        if (player) {
            this.setParticipation(id, !player.isActive);
        }
    },

    removePlayer(id) {
        if (this.sync) this.sync.tombstonePlayer(id, Date.now());
        this.players = this.players.filter(p => p.id !== id);
        this.persistSyncMeta();
        this.saveToStorage();
        this.renderPlayerList();
    },

    // ✏️ 등록된 선수의 핸디를 수정하는 기능이에요.
    editPlayerHandy(playerId) {
        const player = this.players.find(p => p.id === playerId);
        if (!player) return;

        this.openKeypad({
            type: 'handy',
            playerId: player.id,
            title: `${player.name} 핸디 수정`,
            value: '',
            onConfirm: (val) => {
                const handy = parseInt(val);
                player.handy = isNaN(handy) ? 0 : handy;
                player.updatedAt = Date.now();
                this.saveToStorage();
                this.patchPlayerRow(player);
                if (this.rooms && this.rooms.length > 0) {
                    this.renderRooms();
                }
            }
        });
    },

    playerRowId(id) {
        return 'player-row-' + id;
    },

    createPlayerRow(player) {
        const li = document.createElement('li');
        li.id = this.playerRowId(player.id);
        li.dataset.playerId = String(player.id);
        li.className = `player-item ${player.isActive ? '' : 'inactive'}`;
        li.innerHTML = `
            <div class="player-info">
                <span class="player-name"></span>
                <span class="player-handy-btn" title="클릭하여 핸디 수정" onclick="app.editPlayerHandy(${player.id})">
                    핸디: ${player.handy} <small>✏️</small>
                </span>
            </div>
            <div class="player-actions">
                <div class="participation-toggle-group">
                    <button type="button"
                            class="btn-part ${player.isActive ? 'active' : ''}"
                            onclick="app.setParticipation(${player.id}, true)">
                        참여
                    </button>
                    <button type="button"
                            class="btn-part ${!player.isActive ? 'inactive' : ''}"
                            onclick="app.setParticipation(${player.id}, false)">
                        비참여
                    </button>
                </div>
                <button class="btn-remove" title="선수 삭제" onclick="app.removePlayer(${player.id})">×</button>
            </div>
        `;
        const nameEl = li.querySelector('.player-name');
        if (nameEl) nameEl.textContent = player.name || '';
        return li;
    },

    patchPlayerRow(player) {
        if (!player || !this.playerList) return;
        const visible = this.playerNameMatches(player.name, this.playerQuery);
        let li = document.getElementById(this.playerRowId(player.id));
        if (li && li.parentNode !== this.playerList) li = null;
        if (!visible) {
            if (li && li.remove) li.remove();
            return;
        }
        if (!li) {
            li = this.createPlayerRow(player);
            this.playerList.appendChild(li);
            return;
        }
        li.className = `player-item ${player.isActive ? '' : 'inactive'}`;
        const handyEl = li.querySelector('.player-handy-btn');
        if (handyEl) handyEl.innerHTML = `핸디: ${player.handy} <small>✏️</small>`;
        const buttons = li.querySelectorAll('.btn-part');
        if (buttons[0]) buttons[0].className = `btn-part ${player.isActive ? 'active' : ''}`;
        if (buttons[1]) buttons[1].className = `btn-part ${!player.isActive ? 'inactive' : ''}`;
    },

    renumberPlayerRows() {
        if (!this.playerList || !this.playerList.querySelectorAll) return;
        let activeIndex = 0;
        this.playerList.querySelectorAll('.player-item').forEach((li) => {
            const id = li.dataset ? li.dataset.playerId : '';
            const player = (this.players || []).find((item) => String(item.id) === String(id));
            const nameEl = li.querySelector('.player-name');
            if (!nameEl || !player) return;
            nameEl.textContent = player.isActive ? `${++activeIndex}. ${player.name}` : player.name;
        });
    },

    updatePlayerCount() {
        const activeCount = (this.players || []).filter(p => p.isActive).length;
        if (this.playerCountEl) this.playerCountEl.textContent = activeCount;
        if (this.assignRoomsBtn) this.assignRoomsBtn.disabled = activeCount < 2;
        const emptyEl = document.getElementById('player-search-empty');
        const visibleCount = (this.players || []).filter((player) => this.playerNameMatches(player.name, this.playerQuery)).length;
        if (emptyEl) emptyEl.hidden = !(this.nameKey(this.playerQuery) && visibleCount === 0);
    },

    // 원격에서 바뀐 선수만 행을 고친다. 스크롤, 검색어, 포커스는 건드리지 않는다.
    patchPlayerList(beforePlayers) {
        if (!this.playerList) return;
        const before = {};
        (beforePlayers || []).forEach((player) => {
            if (player && player.id != null) before[String(player.id)] = player;
        });
        const afterIds = {};
        (this.players || []).forEach((player) => {
            if (!player || player.id == null) return;
            const id = String(player.id);
            afterIds[id] = true;
            const prev = before[id];
            if (prev && prev.name === player.name && String(prev.handy) === String(player.handy) && prev.isActive === player.isActive) return;
            this.patchPlayerRow(player);
        });
        Object.keys(before).forEach((id) => {
            if (afterIds[id]) return;
            const li = document.getElementById(this.playerRowId(id));
            if (li && li.parentNode === this.playerList && li.remove) li.remove();
        });
        this.renumberPlayerRows();
        this.updatePlayerCount();
    },

    renderPlayerList() {
        if (!this.playerList) return;
        const scrollY = window.scrollY || 0;
        const listScroll = this.playerList.scrollTop || 0;
        const search = document.getElementById('player-search');
        if (search && typeof search.value === 'string') this.playerQuery = search.value;

        this.playerList.innerHTML = '';

        // 참여자를 상단에, 비참여자를 하단에 정렬 (기존 등록 순서 유지)
        const sortedPlayers = [...this.players].sort((a, b) => {
            if (a.isActive === b.isActive) return 0;
            return a.isActive ? -1 : 1;
        });

        sortedPlayers.forEach(player => {
            if (!this.playerNameMatches(player.name, this.playerQuery)) return;
            this.playerList.appendChild(this.createPlayerRow(player));
        });
        this.renumberPlayerRows();
        this.updatePlayerCount();
        if (this.playerList.scrollTop != null) this.playerList.scrollTop = listScroll;
        if (window.scrollTo && scrollY) window.scrollTo(0, scrollY);
    },

    // 🎩 참가하는 사람들을 마구 섞어서 3명씩 무작위로 조를 짜는 마법의 기능이에요!
    assignRooms() {
        const activePlayers = this.players.filter(p => p.isActive);

        // 조를 새로 짜면 이전 경기와 다른 세션이다. 직전 기록을 덮어쓰지 않는다.
        this.startNewGameSession();
        
        // 새 게임을 시작하니까 모든 사람의 점수를 미입력(null) 상태로 초기화해요.
        const scoredAt = Date.now();
        activePlayers.forEach(p => {
            p.score = null;
            p.scoreUpdatedAt = scoredAt;
        });
        
        // 사람들을 무작위로 마구마구 섞어요! (Shuffle)
        const shuffled = [...activePlayers].sort(() => Math.random() - 0.5);
        this.rooms = [];
        
        // 섞인 사람들을 3명씩 끊어서 새로운 방(조)에 넣어줘요.
        for (let i = 0; i < shuffled.length; i += 3) {
            this.rooms.push(shuffled.slice(i, i + 3).map(p => p.id));
        }

        // 창을 꺼도 조가 날아가지 않게 로컬 스토리지에 저장해요.
        this.touchRooms();
        this.saveCurrentGameToStorage();
        this.saveToStorage();
        this.renderRooms();
        this.showStep('rooms');
    },

    renderRooms() {
        this.roomsContainer.innerHTML = '';
        if (!this.rooms || this.rooms.length === 0) return;

        this.rooms.forEach((roomIds, index) => {
            const roomDiv = document.createElement('div');
            roomDiv.className = 'room-card';
            roomDiv.dataset.roomIdx = index;
            
            let playersHTML = '';
            const validPlayerIds = roomIds.map(p => typeof p === 'object' ? p.id : p);

            validPlayerIds.forEach(id => {
                const player = this.players.find(p => p.id === id);
                if (!player) return;

                playersHTML += `
                    <div class="room-player" 
                         draggable="true" 
                         data-player-id="${player.id}" 
                         data-room-idx="${index}">
                        <div class="drag-handle" title="드래그하여 다른 방으로 이동">
                            <span>⠿</span>
                        </div>
                        <span class="player-name">${player.name}</span>
                        <div class="player-input-group">
                            <span class="player-handy-badge" title="클릭하여 핸디 수정" onclick="app.editPlayerHandy(${player.id})">
                                핸디: ${player.handy} <small>✏️</small>
                            </span>
                            <input type="text" 
                                   class="score-input" 
                                   placeholder="타수" 
                                   value="${this.hasScore(player) ? player.score : ''}"
                                   readonly
                                   onclick="app.openKeypad(${player.id}, this)">
                        </div>
                    </div>
                `;
            });

            if (validPlayerIds.length === 0) {
                playersHTML = `
                    <div class="room-empty-placeholder">
                        선수를 여기로 드래그하세요
                    </div>
                `;
            }

            const deleteRoomBtnHTML = (validPlayerIds.length === 0 && this.rooms.length > 1)
                ? `<button class="btn-delete-room" title="빈 방 삭제" onclick="app.removeRoom(${index})">삭제</button>`
                : '';

            roomDiv.innerHTML = `
                <div class="room-header">
                    <div class="room-header-left">
                        <span class="room-title">Room ${index + 1}</span>
                        <span class="room-player-badge">${validPlayerIds.length}명</span>
                    </div>
                    ${deleteRoomBtnHTML}
                </div>
                <div class="room-players-list">
                    ${playersHTML}
                </div>
            `;
            this.roomsContainer.appendChild(roomDiv);
        });

        this.initRoomDragAndDrop();
    },

    addRoom() {
        this.rooms.push([]);
        this.touchRooms();
        this.saveCurrentGameToStorage();
        this.renderRooms();
    },

    removeRoom(roomIdx) {
        if (this.rooms[roomIdx] && this.rooms[roomIdx].length === 0) {
            this.rooms.splice(roomIdx, 1);
            this.touchRooms();
            this.saveCurrentGameToStorage();
            this.renderRooms();
        }
    },

    movePlayerToRoom(playerId, targetRoomIdx) {
        targetRoomIdx = parseInt(targetRoomIdx);
        playerId = parseInt(playerId);

        if (isNaN(targetRoomIdx) || targetRoomIdx < 0 || targetRoomIdx >= this.rooms.length) return;

        let sourceRoomIdx = -1;
        for (let i = 0; i < this.rooms.length; i++) {
            const idx = this.rooms[i].findIndex(p => (typeof p === 'object' ? p.id : p) === playerId);
            if (idx !== -1) {
                sourceRoomIdx = i;
                this.rooms[i].splice(idx, 1);
                break;
            }
        }

        if (sourceRoomIdx === -1) return;

        // 타겟 방에 선수 추가
        this.rooms[targetRoomIdx].push(playerId);

        this.touchRooms();
        this.saveCurrentGameToStorage();
        this.renderRooms();
    },

    initRoomDragAndDrop() {
        const roomCards = this.roomsContainer.querySelectorAll('.room-card');
        const playerItems = this.roomsContainer.querySelectorAll('.room-player');

        // 1. 데스크톱 HTML5 드래그 앤 드롭
        playerItems.forEach(item => {
            item.addEventListener('dragstart', (e) => {
                const playerId = item.dataset.playerId;
                const roomIdx = item.dataset.roomIdx;
                e.dataTransfer.setData('text/plain', JSON.stringify({ playerId, fromRoomIdx: roomIdx }));
                e.dataTransfer.effectAllowed = 'move';
                item.classList.add('dragging');
            });

            item.addEventListener('dragend', () => {
                item.classList.remove('dragging');
                roomCards.forEach(card => card.classList.remove('drag-over'));
            });
        });

        roomCards.forEach(card => {
            card.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                card.classList.add('drag-over');
            });

            card.addEventListener('dragleave', (e) => {
                if (!card.contains(e.relatedTarget)) {
                    card.classList.remove('drag-over');
                }
            });

            card.addEventListener('drop', (e) => {
                e.preventDefault();
                card.classList.remove('drag-over');
                try {
                    const raw = e.dataTransfer.getData('text/plain');
                    if (raw) {
                        const data = JSON.parse(raw);
                        const targetRoomIdx = parseInt(card.dataset.roomIdx);
                        if (data && data.playerId !== undefined) {
                            app.movePlayerToRoom(data.playerId, targetRoomIdx);
                        }
                    }
                } catch (err) {
                    console.error('Drop error:', err);
                }
            });
        });

        // 2. 모바일 터치 드래그 앤 드롭
        let touchDragState = null;

        playerItems.forEach(item => {
            const handle = item.querySelector('.drag-handle') || item;

            handle.addEventListener('touchstart', (e) => {
                if (e.target.closest('.score-input') || e.target.closest('.player-handy-badge')) return;

                const touch = e.touches[0];
                const playerId = parseInt(item.dataset.playerId);
                const player = this.players.find(p => p.id === playerId);
                const playerName = player ? player.name : '';
                const handy = player ? player.handy : 0;

                touchDragState = {
                    item,
                    playerId,
                    playerName,
                    handy,
                    startX: touch.clientX,
                    startY: touch.clientY,
                    isDragging: false,
                    avatar: null,
                    currentTargetCard: null
                };
            }, { passive: true });

            handle.addEventListener('touchmove', (e) => {
                if (!touchDragState) return;

                const touch = e.touches[0];
                const deltaX = Math.abs(touch.clientX - touchDragState.startX);
                const deltaY = Math.abs(touch.clientY - touchDragState.startY);

                if (!touchDragState.isDragging && (deltaX > 6 || deltaY > 6)) {
                    touchDragState.isDragging = true;
                    touchDragState.item.classList.add('dragging');

                    const avatar = document.createElement('div');
                    avatar.className = 'touch-drag-avatar';
                    avatar.innerHTML = `<span>⠿</span> <strong>${touchDragState.playerName}</strong> <small>H:${touchDragState.handy}</small>`;
                    document.body.appendChild(avatar);
                    touchDragState.avatar = avatar;
                }

                if (touchDragState.isDragging) {
                    e.preventDefault();

                    if (touchDragState.avatar) {
                        touchDragState.avatar.style.left = `${touch.clientX}px`;
                        touchDragState.avatar.style.top = `${touch.clientY}px`;
                    }

                    if (touchDragState.avatar) touchDragState.avatar.style.display = 'none';
                    const elemBelow = document.elementFromPoint(touch.clientX, touch.clientY);
                    if (touchDragState.avatar) touchDragState.avatar.style.display = '';

                    const targetCard = elemBelow ? elemBelow.closest('.room-card') : null;

                    roomCards.forEach(c => {
                        if (c === targetCard) {
                            c.classList.add('drag-over');
                        } else {
                            c.classList.remove('drag-over');
                        }
                    });

                    touchDragState.currentTargetCard = targetCard;
                }
            }, { passive: false });

            const endTouchDrag = () => {
                if (!touchDragState) return;

                if (touchDragState.avatar) {
                    touchDragState.avatar.remove();
                }

                touchDragState.item.classList.remove('dragging');
                roomCards.forEach(c => c.classList.remove('drag-over'));

                if (touchDragState.isDragging && touchDragState.currentTargetCard) {
                    const targetRoomIdx = parseInt(touchDragState.currentTargetCard.dataset.roomIdx);
                    if (!isNaN(targetRoomIdx)) {
                        app.movePlayerToRoom(touchDragState.playerId, targetRoomIdx);
                    }
                }

                touchDragState = null;
            };

            handle.addEventListener('touchend', endTouchDrag);
            handle.addEventListener('touchcancel', endTouchDrag);
        });
    },

    // 📝 선수가 골프공을 친 횟수(타수)를 적었을 때, 그 숫자를 저장하는 기능이에요.
    updateScore(playerId, score) {
        const player = this.players.find(p => p.id === playerId);
        if (player) {
            player.score = (score === null || score === undefined || score === '' || isNaN(score)) ? null : parseInt(score, 10);
            player.scoreUpdatedAt = Date.now();
            this.saveToStorage(); // 점수가 바뀔 때마다 잃어버리지 않게 몰래 저장해둬요!
        }
    },

    // ⛳ 스코어가 실제로 입력되었는지 확인하는 헬퍼 (0도 유효한 이븐파 스코어이므로 null/undefined/빈값만 미입력으로 처리)
    hasScore(player) {
        return GolfScore.hasScore(player);
    },

    // 🔢 커스텀 숫자 키패드: 스코어 및 핸디캡 입력을 위한 통합 키패드예요!
    _keypadState: {
        type: 'score', // 'score' 또는 'handy'
        playerId: null,
        inputEl: null,
        title: '스코어 입력',
        value: '',
        onConfirm: null
    },

    openKeypad(options, inputElParam) {
        this.closeKeypad();

        // 기존 openKeypad(playerId, inputEl) 호출과 새 openKeypad({ ... }) 호출 모두 지원
        if (typeof options === 'number' || (typeof options === 'string' && !isNaN(Number(options)))) {
            const playerId = parseInt(options);
            const inputEl = inputElParam;
            const player = this.players.find(p => p.id === playerId);
            const currentScore = this.hasScore(player) ? String(player.score) : '';
            this._keypadState = {
                type: 'score',
                playerId: playerId,
                inputEl: inputEl,
                title: player ? `${player.name} 스코어 입력` : '스코어 입력',
                value: currentScore,
                onConfirm: (val) => {
                    const trimmed = String(val !== undefined && val !== null ? val : '').trim();
                    const score = (trimmed === '' || isNaN(parseInt(trimmed, 10))) ? null : parseInt(trimmed, 10);
                    if (inputEl) inputEl.value = score !== null ? score : '';
                    this.updateScore(playerId, score);
                }
            };
        } else {
            const opts = options || {};
            this._keypadState = {
                type: opts.type || 'handy',
                playerId: opts.playerId || null,
                inputEl: opts.inputEl || null,
                title: opts.title || '숫자 입력',
                value: (opts.value !== undefined && opts.value !== null && opts.value !== '') ? String(opts.value) : '',
                onConfirm: opts.onConfirm || null
            };
        }

        const overlay = document.createElement('div');
        overlay.id = 'keypad-overlay';
        overlay.innerHTML = `
            <div class="keypad-modal">
                <div class="keypad-header">
                    <span class="keypad-title">${this._keypadState.title}</span>
                    <button class="keypad-close" onclick="app.closeKeypad()">✕</button>
                </div>
                <div class="keypad-display">
                    <span id="keypad-value" class="${this._keypadState.value.startsWith('-') ? 'negative' : ''}">${this._keypadState.value}</span>
                </div>
                <div class="keypad-grid">
                    <button class="keypad-btn" onclick="app.keypadInput('1')">1</button>
                    <button class="keypad-btn" onclick="app.keypadInput('2')">2</button>
                    <button class="keypad-btn" onclick="app.keypadInput('3')">3</button>
                    <button class="keypad-btn" onclick="app.keypadInput('4')">4</button>
                    <button class="keypad-btn" onclick="app.keypadInput('5')">5</button>
                    <button class="keypad-btn" onclick="app.keypadInput('6')">6</button>
                    <button class="keypad-btn" onclick="app.keypadInput('7')">7</button>
                    <button class="keypad-btn" onclick="app.keypadInput('8')">8</button>
                    <button class="keypad-btn" onclick="app.keypadInput('9')">9</button>
                    <button class="keypad-btn keypad-minus" onclick="app.keypadToggleMinus()">−</button>
                    <button class="keypad-btn" onclick="app.keypadInput('0')">0</button>
                    <button class="keypad-btn keypad-delete" onclick="app.keypadDelete()">⌫</button>
                </div>
                <button class="keypad-confirm" onclick="app.keypadConfirm()">확인</button>
            </div>
        `;
        document.body.appendChild(overlay);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) app.closeKeypad();
        });

        requestAnimationFrame(() => overlay.classList.add('active'));
    },

    // 🎯 참여자 등록 시 핸디 입력 키패드 열기
    openHandyKeypad(inputEl) {
        const el = inputEl || this.playerHandyInput;
        this.openKeypad({
            type: 'handy',
            inputEl: el,
            title: '핸디 입력',
            value: el ? el.value : '',
            onConfirm: (val) => {
                if (el) {
                    el.value = val === '' ? '' : (parseInt(val) || 0);
                }
            }
        });
    },

    keypadInput(num) {
        let val = this._keypadState.value;
        const isNegative = val.startsWith('-');
        const digits = isNegative ? val.slice(1) : val;

        // 최대 3자리까지만 입력 가능 (예: 999, -999)
        if (digits.length >= 3 && digits !== '0') return;

        let newDigits;
        if (digits === '0') {
            newDigits = num;
        } else {
            newDigits = digits + num;
        }
        this._keypadState.value = (isNegative ? '-' : '') + newDigits;
        this._updateKeypadDisplay();
    },

    keypadToggleMinus() {
        let val = this._keypadState.value;
        if (val.startsWith('-')) {
            this._keypadState.value = val.slice(1);
        } else {
            this._keypadState.value = '-' + val;
        }
        this._updateKeypadDisplay();
    },

    keypadDelete() {
        let val = this._keypadState.value;
        if (val.length <= 1 || (val.length === 2 && val.startsWith('-'))) {
            this._keypadState.value = '';
        } else {
            this._keypadState.value = val.slice(0, -1);
        }
        this._updateKeypadDisplay();
    },

    keypadConfirm() {
        const val = this._keypadState.value;
        if (this._keypadState.onConfirm) {
            this._keypadState.onConfirm(val);
        } else {
            const trimmed = String(val !== undefined && val !== null ? val : '').trim();
            const score = (trimmed === '' || isNaN(parseInt(trimmed, 10))) ? null : parseInt(trimmed, 10);
            const inputEl = this._keypadState.inputEl;

            if (inputEl) {
                inputEl.value = score !== null ? score : '';
            }

            if (this._keypadState.playerId) {
                this.updateScore(this._keypadState.playerId, score);
            }
        }
        this.closeKeypad();
    },

    closeKeypad() {
        const overlay = document.getElementById('keypad-overlay');
        if (overlay) {
            overlay.classList.remove('active');
            setTimeout(() => overlay.remove(), 200);
        }
    },

    _updateKeypadDisplay() {
        const display = document.getElementById('keypad-value');
        if (display) {
            display.textContent = this._keypadState.value;
            display.className = this._keypadState.value.startsWith('-') ? 'negative' : '';
        }
    },

    // 🧮 오버파를 자동으로 감지해서 가져오는 기능 (입력값이 40을 넘으면 72타를 뺀 값을 사용)
    getOverPar(score) {
        return GolfScore.getOverPar(score);
    },

    parseHandicap(handy) {
        return GolfScore.parseHandicap(handy);
    },

    // 🧮 스코어 = 오늘 오버파 - 핸디캡 (음수 핸디도 부호 그대로 적용. 예: 2 - (-4) = 6)
    getNetScore(score, handy) {
        return GolfScore.getNetScore(score, handy);
    },

    // 🔢 스코어(오버파 - 핸디캡) 포맷팅 (예: -3, 0, +2)
    formatNet(net) {
        return GolfScore.formatNet(net);
    },

    // 🥇 최종 점수를 계산해서 1등부터 꼴찌까지 순위를 매기는 기능이에요.
    calculateRanking(askConfirm = true, isMidGame = false, stepOptions = {}) {
        const activePlayers = this.players.filter(p => p.isActive);
        this._resultsMidGame = !!isMidGame;
        
        // 아직 점수를 안 적은 사람이 있는지 검사해요. (0타는 유효한 이븐파 스코어이므로 제외)
        const missingScores = activePlayers.some(p => !this.hasScore(p));
        if (askConfirm && missingScores && !isMidGame && !confirm('입력되지 않은 스코어가 있습니다. 그대로 진행할까요?')) return;

        // 스코어가 낮을수록 앞선다. 같으면 핸디가 더 낮은 쪽이 앞선다.
        // 스코어와 핸디가 모두 같으면 같은 순위이고, 다음 순위는 건너뛴다.
        const ranking = GolfScore.rankPlayers(activePlayers, isMidGame);

        if (askConfirm && !isMidGame) {
            this.saveToHistory(ranking.players);
        }
        this.renderResults(ranking.players, ranking.ranks, isMidGame);
        this.showStep('results', stepOptions || {});
    },

    // 📸 최종 순위를 기록해요.
    // 같은 경기를 점수만 고쳐 다시 저장하면 새 줄을 쌓지 않고, 그 경기 기록을 갱신해요.
    // - 이 경기의 세션 아이디가 이미 있으면 그 기록을 덮어써요. (시간이 몇 시간 지나도 같은 경기)
    // - 세션이 없는 예전 기록은 '같은 로컬 날짜 + 저장 시각 3시간 이내 + 같은 참가자'일 때만 갱신해요.
    // - 조를 새로 짠 경기(다른 세션)와 다른 날 기록은 그대로 두어요.
    saveToHistory(rankedPlayers) {
        const now = Date.now();
        const sessionId = this.ensureGameSessionId();
        const snapshot = rankedPlayers.map(p => ({
            name: p.name,
            score: this.hasScore(p) ? p.score : 0,
            handy: p.handy,
            net: this.getNetScore(p.score, p.handy)
        }));

        const beforeKeys = new Set((this.history || []).map(record => this.historyStorageKey(record)));
        const result = GolfHistory.upsertHistory(this.history, snapshot, {
            sessionId,
            now,
            // 'new'는 방금 조를 새로 짠 경기다. 직전 기록을 시간 창으로 덮어쓰지 않는다.
            allowTimeMatch: this.gameSessionOrigin !== 'new'
        });
        // 저장 직후에도 같은 날·같은 참가자·4시간 안의 예전 중복을 최신 한 줄로 정리한다.
        const collapsed = GolfHistory.collapseStoredDuplicates(result.history);
        this.history = collapsed.history;
        const afterKeys = new Set(this.history.map(record => this.historyStorageKey(record)));
        beforeKeys.forEach(key => {
            if (!afterKeys.has(key) && this.sync) this.sync.tombstoneHistory(key, now);
        });
        this.persistSyncMeta();
        this.saveHistoryToStorage();
    },

    showHistory() {
        this.previousStep = this.currentStep || (this.rooms && this.rooms.length > 0 ? 'rooms' : 'players');
        this.renderHistory();
        this.showStep('history');
    },

    closeHistory() {
        // 게임 중(조 배정 상태)이면 지금 게임중('rooms') 화면으로 안전하게 복귀해요
        if (this.rooms && this.rooms.length > 0 && this.previousStep !== 'results') {
            this.showStep('rooms');
        } else {
            this.showStep(this.previousStep || 'players');
        }
    },

    renderHistory() {
        this.renderHistoryList();
        try {
            this.renderHistoryStats();
        } catch (error) {
            console.warn('기록 통계를 그리지 못했습니다.', error);
        }
    },

    // 통계 버튼은 목록을 다시 그리지 않아서, 펼쳐 둔 경기 기록이 그대로 남아요.
    onHistoryStatsClick(event) {
        const source = event.target && event.target.closest ? event.target : (event.target && event.target.parentElement);
        const button = source && source.closest ? source.closest('button') : null;
        if (!button || !button.dataset || !button.dataset.stats || button.disabled) return;
        const action = button.dataset.stats;
        if (action.indexOf('toggle-') === 0) {
            this.toggleStatsPanel(action.slice('toggle-'.length));
            return;
        }
        if (action === 'prev') this.shiftStatsMonth(-1);
        else if (action === 'next') this.shiftStatsMonth(1);
        else if (action === 'scope-all' || action === 'scope-month') {
            this.statsScope = action === 'scope-month' ? 'month' : 'all';
            this.statsExpanded = false;
            this.renderHistoryStats();
        } else if (action === 'more') {
            this.statsExpanded = !this.statsExpanded;
            this.renderHistoryStats();
        }
    },

    shiftStatsMonth(delta) {
        if (typeof GolfStats === 'undefined') return;
        const summary = GolfStats.summarize(this.history || [], {
            now: Date.now(),
            month: this.statsMonth
        });
        const index = summary.months.indexOf(summary.month);
        const next = summary.months[index + delta];
        if (!next) return;
        this.statsMonth = next;
        this.statsExpanded = false;
        this.renderHistoryStats();
    },

    loadStatsPanels() {
        if (this.statsPanels) return this.statsPanels;
        let saved = null;
        try {
            saved = JSON.parse(this.lsGet('golf_bet_stats_panels') || 'null');
        } catch (error) {
            saved = null;
        }
        this.statsPanels = (typeof GolfStats !== 'undefined' && GolfStats.normalizePanels)
            ? GolfStats.normalizePanels(saved)
            : { root: true, mvp: true, rank: true };
        return this.statsPanels;
    },

    saveStatsPanels() {
        if (!this.statsPanels) return;
        this.lsSet('golf_bet_stats_panels', JSON.stringify(this.statsPanels));
    },

    // 접고 펼 때는 목록을 다시 그리지 않고 클래스만 바꿔서 높이가 부드럽게 움직인다.
    toggleStatsPanel(key) {
        const panels = this.loadStatsPanels();
        if (!Object.prototype.hasOwnProperty.call(panels, key)) return;
        panels[key] = !panels[key];
        this.saveStatsPanels();
        const section = this.historyStats && this.historyStats.querySelector(`[data-panel="${key}"]`);
        if (!section) {
            this.renderHistoryStats();
            return;
        }
        section.classList.toggle('open', !!panels[key]);
        const button = section.querySelector(':scope > .stats-acc-head');
        if (button) button.setAttribute('aria-expanded', panels[key] ? 'true' : 'false');
    },

    statsPanelClass(key) {
        return this.loadStatsPanels()[key] ? 'stats-acc open' : 'stats-acc';
    },

    escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[ch]));
    },

    renderHistoryStats() {
        const root = this.historyStats;
        if (!root || typeof GolfStats === 'undefined') return;
        const summary = GolfStats.summarize(this.history || [], {
            now: Date.now(),
            month: this.statsMonth
        });
        this.statsMonth = summary.month;
        const monthMode = this.statsScope === 'month';
        const ranking = monthMode ? summary.rankingMonth : summary.rankingAll;
        const limit = GolfStats.TOP_LIMIT || 5;
        const shown = this.statsExpanded ? ranking : ranking.slice(0, limit);
        const mvp = summary.mvp;
        const most = summary.mostPlayedMonth;
        const highlightTitle = summary.isCurrentMonth
            ? '이번 달'
            : `${GolfStats.monthNumberLabel(summary.month)} 하이라이트`;
        const highlightSummary = [
            mvp ? `MVP ${mvp.name} ${mvp.wins}승` : '경기 없음',
            most ? `참여 ${most.name} ${most.games}` : ''
        ].filter(Boolean).join(' · ');
        const spot = (kind, kicker, body) => `
            <article class="stats-spot ${kind}">
                <p class="stats-kicker">${kicker}</p>
                ${body}
            </article>
        `;
        const mvpCard = mvp ? spot('mvp', '🏆 MVP', `
            <p class="stats-spot-name">${this.escapeHtml(mvp.name)}</p>
            ${summary.mvpTieCount > 1 ? `<p class="stats-spot-tie">공동 ${summary.mvpTieCount}명</p>` : ''}
            <p class="stats-spot-main">${mvp.wins}<span>승</span></p>
            <p class="stats-spot-sub">${mvp.games}경기 · 평균 ${this.escapeHtml(GolfStats.formatPoints(mvp.avgPoints, 1))}</p>
        `) : spot('mvp', '🏆 MVP', '<p class="stats-spot-empty">이 달의 경기가 없습니다</p>');
        const mostCard = most ? spot('play', '최다 참여', `
            <p class="stats-spot-name">${this.escapeHtml(most.name)}</p>
            <p class="stats-spot-main">${most.games}<span>경기</span></p>
        `) : spot('play', '최다 참여', '<p class="stats-spot-empty">기록 없음</p>');

        const placeBadge = (rank) => {
            const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
            if (medals[rank]) return `<span class="stats-place medal" aria-label="${rank}위">${medals[rank]}</span>`;
            return `<span class="stats-place" aria-label="${rank}위">${rank}</span>`;
        };
        const rows = shown.map((row, index) => {
            const rank = index + 1;
            const tier = rank <= 3 ? ` tier-${rank}` : '';
            return `
                <div class="stats-rank-row${tier}" role="row">
                    ${placeBadge(rank)}
                    <span class="stats-rank-name" role="cell">${this.escapeHtml(row.name)}</span>
                    <span class="stats-rank-wins" role="cell">${row.wins}</span>
                    <span class="stats-rank-avg" role="cell">${this.escapeHtml(GolfStats.formatPoints(row.avgPoints, 1))}</span>
                </div>
            `;
        }).join('');
        const listHtml = ranking.length ? `
            <div class="stats-rank-list" role="table" aria-label="누적 순위">
                <div class="stats-rank-row stats-rank-labels" role="row">
                    <span></span>
                    <span role="columnheader">이름</span>
                    <span role="columnheader">승수</span>
                    <span role="columnheader" title="핸디를 적용한 스코어. 낮을수록 좋아요.">평균 스코어</span>
                </div>
                ${rows}
            </div>
            ${ranking.length > limit ? `<button type="button" class="stats-more" data-stats="more">${this.statsExpanded ? '접기' : '더보기'}</button>` : ''}
        ` : `<p class="stats-empty">${monthMode ? '이 달의 경기가 없습니다.' : '저장된 기록이 없습니다.'}</p>`;

        const scopeNote = monthMode
            ? `${summary.monthLabel} · ${summary.gamesMonth}경기`
            : `전체 ${summary.gamesAll}경기`;
        const rankSummary = ranking.length ? `${ranking[0].name} 1위 · ${scopeNote}` : scopeNote;
        const rootSummary = mvp
            ? `${summary.isCurrentMonth ? '이달의 MVP' : highlightTitle} ${mvp.name} ${mvp.wins}승`
            : '이 달의 경기가 없습니다';
        const panel = (key) => this.loadStatsPanels()[key];
        const acc = (key) => this.statsPanelClass(key);
        root.innerHTML = `
            <section class="stats-block ${acc('root')}" data-panel="root">
                <button type="button" class="stats-acc-head stats-root-head" data-stats="toggle-root" aria-expanded="${panel('root') ? 'true' : 'false'}" aria-controls="stats-panel-root">
                    <span class="stats-acc-copy">
                        <span class="stats-acc-title">통계</span>
                        <span class="stats-acc-summary">${this.escapeHtml(rootSummary)}</span>
                    </span>
                    <span class="stats-chevron" aria-hidden="true">▼</span>
                </button>
                <div class="stats-acc-body" id="stats-panel-root">
                    <div class="stats-acc-inner">
                        <div class="stats-acc-stack">
                            <section class="stats-card ${acc('mvp')}" data-panel="mvp">
                                <button type="button" class="stats-acc-head" data-stats="toggle-mvp" aria-expanded="${panel('mvp') ? 'true' : 'false'}" aria-controls="stats-panel-mvp">
                                    <span class="stats-acc-copy">
                                        <span class="stats-acc-title">${this.escapeHtml(highlightTitle)}</span>
                                        <span class="stats-acc-summary">${this.escapeHtml(highlightSummary)}</span>
                                    </span>
                                    <span class="stats-chevron" aria-hidden="true">▼</span>
                                </button>
                                <div class="stats-acc-body" id="stats-panel-mvp">
                                    <div class="stats-acc-inner">
                                        <div class="stats-acc-content">
                                        <div class="stats-month-nav">
                                            <button type="button" class="stats-nav-btn" data-stats="prev" aria-label="이전 달"${summary.canPrev ? '' : ' disabled'}>◀</button>
                                            <div>
                                                <div class="stats-month-label">${this.escapeHtml(summary.monthLabel)}</div>
                                                <div class="stats-month-count">${summary.gamesMonth}경기</div>
                                            </div>
                                            <button type="button" class="stats-nav-btn" data-stats="next" aria-label="다음 달"${summary.canNext ? '' : ' disabled'}>▶</button>
                                        </div>
                                        <div class="stats-highlights">
                                            ${mvpCard}
                                            ${mostCard}
                                        </div>
                                        </div>
                                    </div>
                                </div>
                            </section>
                            <section class="stats-card ${acc('rank')}" data-panel="rank">
                                <button type="button" class="stats-acc-head" data-stats="toggle-rank" aria-expanded="${panel('rank') ? 'true' : 'false'}" aria-controls="stats-panel-rank">
                                    <span class="stats-acc-copy">
                                        <span class="stats-acc-title">누적 순위</span>
                                        <span class="stats-acc-summary">${this.escapeHtml(rankSummary)}</span>
                                    </span>
                                    <span class="stats-chevron" aria-hidden="true">▼</span>
                                </button>
                                <div class="stats-acc-body" id="stats-panel-rank">
                                    <div class="stats-acc-inner">
                                        <div class="stats-acc-content">
                                        <div class="stats-head">
                                            <p class="stats-scope-note">${this.escapeHtml(scopeNote)}</p>
                                            <div class="stats-scope" role="group" aria-label="순위 기간">
                                                <button type="button" data-stats="scope-all" class="${monthMode ? '' : 'active'}" aria-pressed="${monthMode ? 'false' : 'true'}">전체</button>
                                                <button type="button" data-stats="scope-month" class="${monthMode ? 'active' : ''}" aria-pressed="${monthMode ? 'true' : 'false'}">${this.escapeHtml(GolfStats.monthNumberLabel(summary.month))}</button>
                                            </div>
                                        </div>
                                        ${listHtml}
                                        </div>
                                    </div>
                                </div>
                            </section>
                        </div>
                    </div>
                </div>
            </section>
        `;
    },

    renderHistoryList() {
        const expandedIds = new Set();
        document.querySelectorAll('.history-item.expanded').forEach(item => {
            if (item.dataset.id) expandedIds.add(item.dataset.id);
        });

        this.historyContainer.innerHTML = '';
        if (this.history.length === 0) {
            this.historyContainer.innerHTML = '<p style="text-align:center; padding: 20px; color: var(--text-muted);">저장된 기록이 없습니다.</p>';
            return;
        }

        this.history.forEach(record => {
            const div = document.createElement('div');
            div.className = 'history-item';
            div.dataset.id = record.id;
            
            if (expandedIds.has(String(record.id))) {
                div.classList.add('expanded');
            }
            
            div.onclick = () => div.classList.toggle('expanded');
            
            const ranking = GolfScore.rankPlayers(record.players, false);
            const rows = ranking.players.map((p, i) => {
                const rank = ranking.ranks[i];
                const place = rank <= 3 ? ` place-${rank}` : '';
                const score = this.formatNet(this.getNetScore(p.score, p.handy));
                return `
                <div class="history-player-row${rank === 1 ? ' winner' : ''}">
                    <span class="rank${place}">${rank}위</span>
                    <span class="name">${this.escapeHtml(p.name)}</span>
                    <span class="stats">오버파: ${p.score} | H: ${p.handy} | <span class="net">스코어: ${score}</span></span>
                </div>`;
            }).join('');
            const winners = ranking.players.filter((_, i) => ranking.ranks[i] === 1);
            const winnerLabel = winners.length > 1 ? '공동 우승' : '우승';
            const winnerNames = winners.map((p) => this.escapeHtml(p.name)).join(', ');
            const winnerScore = winners.length ? this.formatNet(this.getNetScore(winners[0].score, winners[0].handy)) : '';

            div.innerHTML = `
                <div class="history-date-header">
                    <span class="history-date">${record.date}</span>
                    <span class="history-round">${record.round}경기</span>
                </div>
                <div class="history-winner-preview">
                    🏆 ${winnerLabel}: <span>${winnerNames}</span> (${winnerScore}점)
                    <span class="toggle-icon">▼</span>
                </div>
                <div class="history-players-list">
                    ${rows}
                </div>
            `;
            this.historyContainer.appendChild(div);
        });
    },

    renderResults(rankedPlayers, ranks, isMidGame = false) {
        const titleEl = document.getElementById('results-title');
        if (titleEl) {
            titleEl.textContent = isMidGame ? '중간 랭킹' : '최종 랭킹';
        }

        const restartBtn = document.getElementById('restart-btn');
        if (restartBtn) {
            restartBtn.style.display = isMidGame ? 'none' : 'block';
        }

        this.resultsBody.innerHTML = '';
        rankedPlayers.forEach((player, index) => {
            const isScoreEmpty = !this.hasScore(player);
            const finalScore = this.getNetScore(player.score, player.handy);
            const rank = ranks ? ranks[index] : index + 1;
            
            const scoreDisplay = isScoreEmpty ? '-' : player.score;
            const finalScoreDisplay = (isMidGame && isScoreEmpty) ? '-' : this.formatNet(finalScore);

            const tr = document.createElement('tr');
            if (rank <= 3) tr.className = `rank-${rank}`;
            tr.innerHTML = `
                <td>${rank}</td>
                <td>${this.escapeHtml(player.name)}</td>
                <td>${scoreDisplay}</td>
                <td>${player.handy}</td>
                <td style="font-weight: 700; color: var(--primary-light)">${finalScoreDisplay}</td>
            `;
            this.resultsBody.appendChild(tr);
        });
    },

    showStep(stepName, options = {}) {
        const previous = this.currentStep;
        this.currentStep = stepName;
        this.lsSet('golf_bet_current_step', stepName);
        Object.values(this.steps).forEach(step => {
            if (step && step.classList) step.classList.remove('active');
        });
        if (this.steps[stepName]) {
            this.steps[stepName].classList.add('active');
        }
        if (window.scrollTo) window.scrollTo(0, 0);
        this.syncRefreshRow();
        const userNav = !options.remote && !options.silent && !this._applyingRemoteStep;
        if (userNav && previous !== stepName) this.publishLive(stepName);
    },

    // 새로고침 버튼은 화면에 두지 않는다. 서버에서 다시 읽는 함수는 그대로 둔다.
    syncRefreshRow() {
        const row = document.getElementById('refresh-server-row');
        if (!row || !row.classList) return;
        row.classList.add('is-hidden');
    },

    showAppVersion() {
        const el = document.getElementById('app-version');
        if (el) el.textContent = 'v' + this.APP_VERSION;
    },

    dropStaleWorkers() {
        if (typeof navigator === 'undefined' || !navigator.serviceWorker || !navigator.serviceWorker.getRegistrations) return;
        navigator.serviceWorker.getRegistrations().then((regs) => {
            (regs || []).forEach((reg) => {
                const worker = reg && (reg.active || reg.waiting || reg.installing);
                const script = worker && worker.scriptURL ? worker.scriptURL : '';
                if (script.indexOf('sw.js') !== -1) return;
                if (reg && reg.unregister) reg.unregister();
            });
        }).catch(() => {});
    },

    registerAppWorker() {
        if (typeof navigator === 'undefined' || !navigator.serviceWorker || !navigator.serviceWorker.register) return;
        const scriptUrl = new URL('sw.js?v=' + this.APP_VERSION, window.location.href);
        navigator.serviceWorker.register(scriptUrl, { scope: './' }).catch((error) => {
            console.warn('service worker', error);
        });
    },

    setupInstall() {
        this._installPrompt = null;
        const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
        const detect = (typeof GolfInstall !== 'undefined') ? GolfInstall : null;
        this._installEnv = {
            ios: !!(detect && detect.isIOS(ua, typeof navigator !== 'undefined' ? navigator : null)),
            inApp: !!(detect && detect.isInApp(ua)),
            chrome: !!(detect && detect.isChromeIOS(ua)),
            kakao: !!(detect && detect.isKakao(ua)),
            kakaoAndroid: !!(detect && detect.isKakaoAndroid(ua))
        };
        window.addEventListener('beforeinstallprompt', (event) => {
            event.preventDefault();
            this._installPrompt = event;
            this.refreshInstallBanner(false);
        });
        window.addEventListener('appinstalled', () => {
            this._installPrompt = null;
            this.hideInstallBanner();
            this.syncInstallMenu();
        });
        const go = document.getElementById('install-banner-go');
        const link = document.getElementById('install-banner-link');
        const close = document.getElementById('install-banner-close');
        const sheetClose = document.getElementById('install-sheet-close');
        const copyBtn = document.getElementById('install-sheet-copy');
        const menu = document.getElementById('install-menu-btn');
        if (go) go.addEventListener('click', () => this.activateInstall());
        if (link) link.addEventListener('click', (event) => {
            if (this._installEnv.kakaoAndroid) return;
            event.preventDefault();
            this.activateInstall();
        });
        if (close) close.addEventListener('click', () => this.dismissInstallBanner());
        if (sheetClose) sheetClose.addEventListener('click', () => this.dismissInstallBanner());
        if (copyBtn) copyBtn.addEventListener('click', () => this.copyInstallLink());
        if (menu) menu.addEventListener('click', () => this.refreshInstallBanner(true));
        this.registerAppWorker();
        this.refreshInstallBanner(false);
    },

    installDismissedAt() {
        try {
            return Number(this.lsGet('golf_a2hs_dismissed_at')) || 0;
        } catch (error) {
            return 0;
        }
    },

    installStandalone() {
        const media = window.matchMedia && window.matchMedia('(display-mode: standalone)');
        return !!((media && media.matches) || (typeof navigator !== 'undefined' && navigator.standalone));
    },

    refreshInstallBanner(force) {
        if (typeof GolfInstall === 'undefined') return;
        const env = {
            standalone: this.installStandalone(),
            dismissedAt: this.installDismissedAt(),
            now: Date.now(),
            hasPrompt: !!this._installPrompt,
            ios: !!(this._installEnv && this._installEnv.ios),
            chrome: !!(this._installEnv && this._installEnv.chrome),
            inApp: !!(this._installEnv && this._installEnv.inApp),
            force: !!force
        };
        this.syncInstallMenu();
        if (!GolfInstall.shouldShow(env)) {
            this.hideInstallBanner();
            return;
        }
        const mode = GolfInstall.modeOf(env);
        if (String(mode).indexOf('ios') === 0) {
            this.hideInstallBanner();
            this.presentInstallSheet(mode);
            return;
        }
        this.hideInstallSheet();
        this.presentInstallBanner(mode);
    },

    presentInstallSheet(mode) {
        const sheet = document.getElementById('install-sheet');
        if (!sheet || typeof GolfInstall === 'undefined' || !GolfInstall.guideFor) return;
        const guide = GolfInstall.guideFor(mode);
        const title = document.getElementById('install-sheet-title');
        const lead = document.getElementById('install-sheet-lead');
        const steps = document.getElementById('install-sheet-steps');
        const pointer = document.getElementById('install-sheet-pointer');
        const open = document.getElementById('install-sheet-open');
        const copyBtn = document.getElementById('install-sheet-copy');
        if (title) title.textContent = guide.title;
        if (lead) lead.textContent = guide.lead;
        if (steps) {
            steps.innerHTML = '';
            (guide.steps || []).forEach((step) => {
                const li = document.createElement('li');
                li.textContent = step;
                steps.appendChild(li);
            });
        }
        if (pointer) {
            pointer.hidden = !guide.pointer;
            pointer.textContent = guide.pointer || '';
        }
        const kakao = mode === 'ios-inapp' && this._installEnv && this._installEnv.kakao;
        if (open) {
            open.hidden = !(guide.kakaoOpen && kakao);
            if (!open.hidden) open.href = GolfInstall.kakaoExternal(window.location.href);
        }
        if (copyBtn) copyBtn.hidden = !guide.copyLink;
        sheet.hidden = false;
        if (document.body && document.body.classList) document.body.classList.add('install-open');
    },

    hideInstallSheet() {
        const sheet = document.getElementById('install-sheet');
        if (sheet) sheet.hidden = true;
    },

    async copyInstallLink() {
        const url = window.location.href;
        const button = document.getElementById('install-sheet-copy');
        let copied = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(url);
                copied = true;
            }
        } catch (error) {
            copied = false;
        }
        if (!copied) {
            const input = document.createElement('textarea');
            input.value = url;
            document.body.appendChild(input);
            input.select();
            try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
            if (input.remove) input.remove();
        }
        if (button) {
            const previous = button.textContent;
            button.textContent = copied ? '복사됨' : '복사 실패';
            setTimeout(() => { button.textContent = previous; }, 1500);
        }
    },

    presentInstallBanner(mode) {
        const banner = document.getElementById('install-banner');
        if (!banner || typeof GolfInstall === 'undefined') return;
        const copy = GolfInstall.copyFor(mode);
        const title = document.getElementById('install-banner-title');
        const detail = document.getElementById('install-banner-detail');
        const go = document.getElementById('install-banner-go');
        const link = document.getElementById('install-banner-link');
        if (title) title.textContent = copy.title;
        if (detail) detail.textContent = copy.detail;
        if (go) {
            go.hidden = !copy.action;
            go.textContent = copy.action || '추가';
        }
        if (link) {
            const showLink = mode === 'inapp' && this._installEnv && this._installEnv.kakaoAndroid;
            link.hidden = !showLink;
            if (showLink) link.href = GolfInstall.chromeIntent(window.location.href);
        }
        banner.hidden = false;
        if (document.body && document.body.classList) document.body.classList.add('install-open');
    },

    hideInstallBanner() {
        const banner = document.getElementById('install-banner');
        if (banner) banner.hidden = true;
        this.hideInstallSheet();
        if (document.body && document.body.classList) document.body.classList.remove('install-open');
    },

    dismissInstallBanner() {
        this.lsSet('golf_a2hs_dismissed_at', String(Date.now()));
        this.hideInstallBanner();
    },

    syncInstallMenu() {
        const menu = document.getElementById('install-menu-btn');
        if (menu) menu.hidden = this.installStandalone();
    },

    async activateInstall() {
        if (this._installPrompt && this._installPrompt.prompt) {
            this._installPrompt.prompt();
            try {
                await this._installPrompt.userChoice;
            } catch (error) {
                console.warn('install prompt', error);
            }
            this._installPrompt = null;
            this.hideInstallBanner();
            return;
        }
        if (this._installEnv && this._installEnv.kakaoAndroid && typeof GolfInstall !== 'undefined') {
            window.location.href = GolfInstall.chromeIntent(window.location.href);
        }
    },

    emptyLive() {
        if (typeof GolfSync !== 'undefined' && GolfSync.emptyState) {
            return GolfSync.emptyState().live;
        }
        return { step: '', sessionId: '', sessionOrigin: '', updatedAt: 0 };
    },

    markEdit() {
        if (this.sync && this.sync.noteEdit) this.sync.noteEdit();
    },

    // 지금 화면과 경기 세션을 다른 폰과 공유한다. 기록 둘러보기는 그 폰만의 화면이라 올리지 않는다.
    publishLive(step) {
        const name = step || this.currentStep || '';
        if (!this.sync || !this.sync.hydrated || name === 'history') return;
        this.live = {
            step: name,
            sessionId: this.gameSessionId || '',
            sessionOrigin: this.gameSessionOrigin || '',
            updatedAt: Date.now()
        };
        this.markEdit();
        this.queueSync({ announce: false });
    },

    applySharedLive(live) {
        if (!live) return;
        const next = {
            step: live.step || '',
            sessionId: live.sessionId || '',
            sessionOrigin: live.sessionOrigin || '',
            updatedAt: Number(live.updatedAt) || 0
        };
        this.live = next;
        if (next.sessionId) {
            this.gameSessionId = next.sessionId;
            this.gameSessionOrigin = next.sessionOrigin || '';
            this.saveGameSession();
            return;
        }
        if (next.updatedAt) {
            this.gameSessionId = '';
            this.gameSessionOrigin = '';
            this.lsRemove('golf_bet_game_session');
            this.lsRemove('golf_bet_game_session_origin');
        }
    },

    touchRooms() {
        this.roomsUpdatedAt = Date.now();
    },

    currentState() {
        return {
            players: this.players || [],
            rooms: this.rooms || [],
            history: this.history || [],
            aliases: this.aliases || {},
            roomsUpdatedAt: this.roomsUpdatedAt || 0,
            live: this.live || this.emptyLive()
        };
    },

    persistLocalOnly() {
        this.lsSet('golf_bet_players', JSON.stringify(this.players || []));
        this.lsSet('golf_bet_aliases', JSON.stringify(this.aliases || {}));
        this.lsSet('golf_bet_current_rooms', JSON.stringify(this.rooms || []));
        this.lsSet('golf_bet_history', JSON.stringify(this.history || []));
        this.lsSet('golf_bet_rooms_updated_at', String(this.roomsUpdatedAt || 0));
    },

    persistSyncMeta() {
        if (!this.sync) return;
        if (this.sync.lastGood) this.lsSet('golf_bet_last_good', JSON.stringify(this.sync.lastGood));
        this.lsSet('golf_bet_tombstones', JSON.stringify(this.sync.tombstones || { players: {}, scores: {}, history: {} }));
    },

    // 💾 우리의 정보를 인터넷 브라우저의 '비밀 창고(로컬 스토리지)'에 저장하는 기능들이에요.
    saveToStorage() {
        this.lsSet('golf_bet_players', JSON.stringify(this.players));
        this.lsSet('golf_bet_aliases', JSON.stringify(this.aliases || {}));
        this.markEdit();
        this.publishLive(this.currentStep);
        this.queueSync({ announce: true });
    },

    saveCurrentGameToStorage() {
        this.lsSet('golf_bet_current_rooms', JSON.stringify(this.rooms));
        this.lsSet('golf_bet_rooms_updated_at', String(this.roomsUpdatedAt || 0));
        this.markEdit();
        this.publishLive(this.currentStep);
        this.queueSync({ announce: true });
    },

    saveHistoryToStorage() {
        this.lsSet('golf_bet_history', JSON.stringify(this.history));
        this.markEdit();
        this.queueSync({ announce: true });
    },

    // 현재 경기 세션. 새로고침 후에도 같은 경기를 다시 저장하면 같은 기록으로 연결해요.
    saveGameSession() {
        if (this.gameSessionId) {
            this.lsSet('golf_bet_game_session', this.gameSessionId);
            this.lsSet('golf_bet_game_session_origin', this.gameSessionOrigin || '');
        }
    },

    startNewGameSession() {
        this.gameSessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        this.gameSessionOrigin = 'new';
        this.saveGameSession();
        this.publishLive(this.currentStep || 'rooms');
    },

    continueGameSession() {
        this.gameSessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        this.gameSessionOrigin = 'continued';
        this.saveGameSession();
        this.publishLive(this.currentStep || 'rooms');
    },

    clearGameSession() {
        this.gameSessionId = '';
        this.gameSessionOrigin = '';
        this.lsRemove('golf_bet_game_session');
        this.lsRemove('golf_bet_game_session_origin');
        this.publishLive(this.currentStep || 'players');
    },

    ensureGameSessionId() {
        if (this.gameSessionId) return this.gameSessionId;
        if (this.rooms && this.rooms.length > 0) this.continueGameSession();
        else this.startNewGameSession();
        return this.gameSessionId;
    },

    // ☁️ Firebase Realtime Database 서버 초기화 및 실시간 동기화
    initServer() {
        if (this._mockMode) {
            this.setServerUrl('mock://golf_namu');
            return;
        }
        const savedUrl = this.lsGet('golf_firebase_db_url') || (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.databaseURL) || '';
        this.setServerUrl(savedUrl);
    },

    detachServer() {
        if (this._restInterval) {
            clearInterval(this._restInterval);
            this._restInterval = null;
        }
        if (this.server.dbRef && this._valueHandler && this.server.dbRef.off) {
            this.server.dbRef.off('value', this._valueHandler);
        }
        if (this._infoRef && this._infoHandler && this._infoRef.off) {
            this._infoRef.off('value', this._infoHandler);
        }
        this._valueHandler = null;
        this._infoHandler = null;
        this._infoRef = null;
        this._usingInfoConnected = false;
    },

    setServerUrl(url) {
        this.detachServer();
        url = (url || '').trim().replace(/\/+$/, '');
        if (url.endsWith('.json')) url = url.replace(/\.json$/, '');

        if (this._mockMode) {
            this.installMockServer();
            return;
        }

        if (!url) {
            this.server.dbUrl = '';
            this.server.isConnected = false;
            this.server.dbRef = null;
            this._connKnown = true;
            this.hideSaveStatus();
            return;
        }

        this.server.dbUrl = url;
        this.hideSaveStatus();

        try {
            if (typeof firebase !== 'undefined' && firebase.initializeApp) {
                let appInstance;
                if (!firebase.apps || firebase.apps.length === 0) {
                    appInstance = firebase.initializeApp({ databaseURL: url });
                } else {
                    appInstance = firebase.apps[0];
                }
                const db = firebase.database(appInstance);
                this.server.dbRef = db.ref('golf_namu');
                this.bindSdk(db);
                return;
            }
        } catch (e) {
            console.warn('Firebase SDK init warning:', e);
        }

        this.startRestSync();
    },

    isPermissionError(error) {
        const text = String((error && (error.code || error.message)) || error || '');
        return text.indexOf('PERMISSION_DENIED') !== -1 || text.indexOf('permission_denied') !== -1;
    },

    // 서버에 닿았다는 증거. .info/connected 의 첫 false 나 권한 오류보다 우선한다.
    noteReachable() {
        this._lastReachAt = Date.now();
        clearTimeout(this._offlineTimer);
        this._offlineTimer = null;
        if (!this.server.isConnected) this.setConnected(true);
    },

    // 끊김은 바로 확정하지 않는다. 처음 붙기 전의 false 와 짧은 끊김을 걸러 낸다.
    scheduleOffline() {
        if (this._offlineTimer) return;
        const wait = this._offlineGraceMs || 3000;
        this._offlineTimer = setTimeout(() => {
            this._offlineTimer = null;
            if (this._lastReachAt && Date.now() - this._lastReachAt < wait) return;
            if (this.server.isConnected) this.setConnected(false);
        }, wait);
    },

    bindSdk(db) {
        this._usingInfoConnected = true;
        this._valueHandler = (snapshot) => {
            this.noteReachable();
            this.handleServerData(snapshot.val());
        };
        this.server.dbRef.on('value', this._valueHandler, (error) => {
            if (this.isPermissionError(error)) {
                console.warn('Firebase 읽기 권한이 없습니다. 연결 끊김으로 보지 않습니다.', error);
                return;
            }
            console.warn('Firebase SDK listener warning, using REST polling:', error);
            this.startRestSync();
        });
        this._infoRef = db.ref('.info/connected');
        this._infoHandler = (snapshot) => {
            if (snapshot.val() === true) this.noteReachable();
            else this.scheduleOffline();
        };
        this._infoRef.on('value', this._infoHandler);
    },

    installMockServer() {
        const KEY = 'golf_mock_db_v1';
        const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('golf_mock_db_v1') : null;
        const listeners = [];
        const connListeners = [];
        let connected = true;
        const read = () => {
            try {
                const raw = localStorage.getItem(KEY);
                return raw ? JSON.parse(raw) : null;
            } catch (e) {
                return null;
            }
        };
        const write = (data) => localStorage.setItem(KEY, JSON.stringify(data));
        const emit = () => {
            const value = read();
            listeners.forEach(fn => {
                try { fn({ val: () => value }); } catch (e) { console.warn(e); }
            });
        };
        if (channel) channel.onmessage = () => emit();
        window.addEventListener('storage', (event) => {
            if (event.key === KEY) emit();
        });
        this.server.dbUrl = 'mock://golf_namu';
        this.server.dbRef = {
            on(event, cb) {
                if (event !== 'value') return;
                listeners.push(cb);
                cb({ val: () => read() });
            },
            off() {},
            update: async (updates) => {
                const resolved = (typeof GolfSync !== 'undefined' && GolfSync.resolveServerStamps)
                    ? GolfSync.resolveServerStamps(updates, Date.now())
                    : updates;
                write(GolfSync.applyMultiPath(read() || {}, resolved));
                if (channel) channel.postMessage({ t: Date.now() });
                emit();
            },
            set: async (value) => {
                const resolved = (typeof GolfSync !== 'undefined' && GolfSync.resolveServerStamps)
                    ? GolfSync.resolveServerStamps(value, Date.now())
                    : value;
                write(resolved);
                if (channel) channel.postMessage({ t: Date.now() });
                emit();
            }
        };
        this._mock = {
            setConnected: (on) => {
                connected = !!on;
                connListeners.forEach(cb => cb({ val: () => connected }));
            },
            pull: () => read()
        };
        this._valueHandler = (snapshot) => this.handleServerData(snapshot.val());
        this.server.dbRef.on('value', this._valueHandler);
        this._infoHandler = (snapshot) => this.setConnected(snapshot.val() === true);
        connListeners.push(this._infoHandler);
        this._infoHandler({ val: () => connected });
        this.installMockTools();
    },

    // 목 서버 데모에서만 이 창의 연결을 끊었다 다시 붙인다.
    installMockTools() {
        if (!document || !document.createElement) return;
        const footer = document.querySelector ? document.querySelector('footer') : null;
        if (!footer) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'mock-link-toggle';
        button.textContent = '연결 끊기';
        button.style.cssText = 'display:block;margin:8px auto 0;background:#fff;border:1px solid #cbd5e1;border-radius:999px;padding:4px 10px;font-size:12px;font-weight:700;color:#64748b;cursor:pointer;';
        button.addEventListener('click', () => {
            const goingOnline = !this.server.isConnected;
            this.setOnlineForDebug(goingOnline);
            button.textContent = goingOnline ? '연결 끊기' : '다시 연결';
        });
        footer.appendChild(button);
    },

    // 데모/테스트에서 이 창만 오프라인으로 바꿀 때 씁니다. (?mock=1)
    setOnlineForDebug(on) {
        if (this._mock && this._mock.setConnected) this._mock.setConnected(!!on);
    },

    pullMockSnapshot() {
        if (!this._mock || !this._mock.pull) return;
        this.handleServerData(this._mock.pull());
    },

    startRestSync() {
        if (!this.server.dbUrl || this._mockMode) return;
        this._restMode = true;
        if (this.server.dbRef && this._valueHandler && this.server.dbRef.off) {
            this.server.dbRef.off('value', this._valueHandler);
        }
        this._valueHandler = null;
        this.loadFromServer();
        if (this._restInterval) clearInterval(this._restInterval);
        const wait = (typeof GolfSync !== 'undefined' && GolfSync.REST_POLL_MS) || 1500;
        this._restInterval = setInterval(() => this.loadFromServer(), wait);
    },

    syncStatusText(kind) {
        if (typeof GolfSync !== 'undefined' && GolfSync.statusText) return GolfSync.statusText(kind);
        if (kind === 'saving') return '저장 중…';
        if (kind === 'saved') return '저장됨 ✓';
        if (kind === 'offline') return '오프라인 · 연결되면 저장';
        if (kind === 'error') return '저장 실패';
        if (kind === 'local') return '로컬 모드';
        if (kind === 'checking') return '연결 확인 중';
        return '연결됨';
    },

    updateServerStatusUI(status, text) {
        const dot = document.getElementById('server-status-dot');
        const label = document.getElementById('server-status-text');
        const chip = document.getElementById('sync-status');
        if (dot) dot.className = `status-dot ${status}`;
        if (chip) chip.className = `sync-status ${status}`;
        if (label) label.textContent = text || this.syncStatusText(status === 'online' ? 'online' : 'offline');
    },

    hideSaveStatus() {
        const chip = document.getElementById('sync-status');
        const label = document.getElementById('server-status-text');
        if (chip) chip.classList.remove('visible');
        if (label) label.textContent = '';
    },

    showSaveStatus(kind) {
        this.showToast(kind === 'error' ? '저장 실패' : '저장됨');
    },

    showToast(text) {
        const chip = document.getElementById('sync-status');
        const label = document.getElementById('server-status-text');
        const failed = text === '저장 실패' || text === '불러오지 못함';
        if (label) label.textContent = text;
        if (chip) chip.className = `sync-status visible ${failed ? 'error' : 'saved'}`;
        clearTimeout(this._statusRevert);
        const wait = (typeof GolfSync !== 'undefined' && GolfSync.TOAST_MS) || 1500;
        this._statusRevert = setTimeout(() => this.hideSaveStatus(), wait);
    },

    // 서버에 있는 최신 값을 지금 화면에 그대로 가져온다. 로컬에만 있던 값은 따르지 않는다.
    async refreshFromServer() {
        if (this._refreshing) return;
        this._refreshing = true;
        const button = document.getElementById('refresh-server-btn');
        if (button) button.disabled = true;
        clearTimeout(this._syncTimer);
        this._syncTimer = null;
        this._needsSync = false;
        try {
            const data = await this.fetchServerSnapshot();
            const stayStep = this.currentStep;
            const stayMid = !!this._resultsMidGame;
            if (this.sync && this.sync.replaceWithRemote) {
                const result = this.sync.replaceWithRemote(data);
                this.adoptSyncResult(result);
            }
            if (stayStep && this.currentStep !== stayStep) this.showStep(stayStep, { remote: true });
            this._resultsMidGame = stayMid;
            this.rerenderCurrentScreen();
            this.showToast('최신 데이터 불러옴');
        } catch (err) {
            console.warn('refresh failed', err);
            this.showToast('불러오지 못함');
        } finally {
            this._refreshing = false;
            if (button) button.disabled = false;
        }
    },

    async fetchServerSnapshot() {
        if (this._mockMode) {
            if (!this._mock || !this._mock.pull) return null;
            return this._mock.pull();
        }
        if (!this.server.dbUrl) {
            const error = new Error('no server');
            error.offline = true;
            throw error;
        }
        const signal = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined;
        const response = await fetch(`${this.server.dbUrl}/golf_namu.json`, { cache: 'no-store', signal });
        if (!response.ok) {
            const error = new Error('refresh failed ' + response.status);
            error.status = response.status;
            throw error;
        }
        return response.json();
    },

    rerenderCurrentScreen() {
        if (this.playerList) this.renderPlayerList();
        if (this.currentStep === 'results') {
            this.calculateRanking(false, !!this._resultsMidGame, { remote: true });
            return;
        }
        if (this.currentStep === 'rooms' && this.rooms && this.rooms.length) this.renderRooms();
        if (this.currentStep === 'history' && this.historyContainer) this.renderHistory();
    },

    setConnected(on) {
        this._connKnown = true;
        this.server.isConnected = !!on;
        if (this.sync) this.sync.connected = !!on;
        if (!on) return;
        if (this._mockMode) this.pullMockSnapshot();
        const pendingWrite = this._needsSync || (this.sync && this.sync.hydrated && this.sync.nextUpdates(this.currentState()));
        if (pendingWrite) this.flushSync({ announce: !!this._announceNext });
    },

    handleServerData(data) {
        if (!this.sync) return;
        const result = this.sync.ingest(data == null ? null : data, this.currentState());
        if (!result || result.deferred) return;
        this.adoptSyncResult(result);
    },

    adoptSyncResult(result) {
        if (!result || result.deferred) return;
        this.persistSyncMeta();
        const before = this.currentState();
        if (result.state) {
            if (result.changed) {
                this.players = result.state.players;
                this.rooms = result.state.rooms;
                this.history = result.state.history;
                this.aliases = result.state.aliases || {};
                this.roomsUpdatedAt = result.state.roomsUpdatedAt || 0;
                this.persistLocalOnly();
            }
            this.applySharedLive(result.state.live);
            const liveMoved = !!(this.live && before.live && (this.live.step !== (before.live.step || '') || this.live.sessionId !== (before.live.sessionId || '')));
            if (result.changed || liveMoved) this.renderAfterRemote(before);
        }
        const historyMigrated = this.migrateHistory();
        if (historyMigrated) this.renderAfterRemote(before);
        if (result.dirty || historyMigrated || result.migrationNeeded) {
            this.queueSync({ announce: false });
        }
    },

    followSharedStep(step) {
        this._applyingRemoteStep = true;
        try {
            if (step === 'results') {
                this.calculateRanking(false, false);
                return;
            }
            if (step === 'rooms' && this.rooms && this.rooms.length > 0) {
                this.renderRooms();
                this.showStep('rooms', { remote: true });
                return;
            }
            if (step === 'players') this.showStep('players', { remote: true });
        } finally {
            this._applyingRemoteStep = false;
        }
    },

    renderAfterRemote(before) {
        const playersChanged = JSON.stringify(before.players || []) !== JSON.stringify(this.players || []);
        const roomsChanged = JSON.stringify(before.rooms || []) !== JSON.stringify(this.rooms || []);
        const historyChanged = JSON.stringify(before.history || []) !== JSON.stringify(this.history || []);
        const keypad = document.getElementById('keypad-overlay');
        const isKeypadOpen = !!(keypad && keypad.parentNode);
        const isDragging = !!document.querySelector('.touch-drag-avatar') || !!document.querySelector('.room-player.dragging');
        if (playersChanged && this.playerNameInput && document.activeElement !== this.playerNameInput && document.activeElement !== this.playerHandyInput) {
            const rowCount = this.playerList && this.playerList.querySelectorAll
                ? this.playerList.querySelectorAll('.player-item').length
                : 0;
            const visiblePlayers = (this.players || []).some((player) => this.playerNameMatches(player.name, this.playerQuery));
            if (this.currentStep === 'players' && rowCount === 0 && visiblePlayers) this.renderPlayerList();
            else if (this.currentStep === 'players') this.patchPlayerList(before.players);
            else this.renderPlayerList();
        }
        const sharedStep = this.live && this.live.step;
        const canFollow = sharedStep && sharedStep !== 'history' && this.currentStep !== 'history' && !isKeypadOpen && !isDragging;
        if (canFollow && this.currentStep !== sharedStep) {
            this.followSharedStep(sharedStep);
        } else if ((roomsChanged || playersChanged) && this.rooms && this.rooms.length > 0 && !isKeypadOpen && !isDragging) {
            const roomScreen = this.currentStep === 'rooms';
            const typingName = document.activeElement === this.playerNameInput;
            if (this.currentStep === 'results' && (playersChanged || roomsChanged)) {
                this.calculateRanking(false, !!this._resultsMidGame);
            } else if (roomScreen || (roomsChanged && !typingName && this.currentStep !== 'history')) {
                this.renderRooms();
                if (!roomScreen) this.showStep('rooms', { remote: true });
            }
        } else if (roomsChanged && (!this.rooms || this.rooms.length === 0) && this.currentStep === 'rooms') {
            this.showStep('players', { remote: true });
        }
        if (historyChanged) this.renderHistory();
    },

    queueSync(options = {}) {
        if (!options) options = {};
        if (options.announce) this._announceNext = true;
        if (options.explicit) this._explicitToast = true;
        clearTimeout(this._syncTimer);
        const wait = (typeof GolfSync !== 'undefined' && GolfSync.WRITE_DEBOUNCE_MS) || 500;
        this._syncTimer = setTimeout(() => this.flushSync(), wait);
    },

    async flushSync(options = {}) {
        if (options && options.announce) this._announceNext = true;
        if (options && options.explicit) this._explicitToast = true;
        clearTimeout(this._syncTimer);
        this._syncTimer = null;
        if (this._flushing) {
            this._flushQueued = true;
            return this._flushing;
        }
        const current = this._flushNow();
        this._flushing = current;
        try {
            await current;
        } finally {
            if (this._flushing === current) this._flushing = null;
            if (this._flushQueued) {
                this._flushQueued = false;
                await this.flushSync();
            }
        }
    },

    async _flushNow() {
        const announce = !!(this._announceNext || this._explicitToast);
        const explicit = !!this._explicitToast;
        this._announceNext = false;
        this._explicitToast = false;
        if (!this.sync || typeof GolfSync === 'undefined') {
            if (announce || explicit) this.showSaveStatus('saved');
            return;
        }

        const hasServer = !!(this.server.dbRef || this.server.dbUrl);
        if (!hasServer) {
            if (!this.sync.hydrated) {
                this.sync.hydrated = true;
                this.sync.acked = GolfSync.cloneState(this.currentState());
            }
            if (announce || explicit) this.showSaveStatus('saved');
            return;
        }

        if (!this.sync.hydrated) {
            this._needsSync = true;
            if (announce) this._announceNext = true;
            return;
        }

        const updates = this.sync.nextUpdates(this.currentState());
        const decision = GolfSync.decideFlush(!!this.server.isConnected, updates, explicit || announce);
        if (!this._connKnown && !this.server.isConnected) {
            this._needsSync = true;
            if (announce) this._announceNext = true;
            return;
        }
        if (decision.action === 'defer') {
            this._needsSync = true;
            if (announce) this._announceNext = true;
            return;
        }
        if (decision.action !== 'write') {
            if (explicit) this.showSaveStatus('saved');
            return;
        }

        this.sync.beginWrite();
        try {
            await this.writeUpdates(updates);
            const follow = this.sync.finishWrite(true, this.currentState(), updates);
            this._needsSync = !!(follow && follow.dirty);
            this.persistSyncMeta();
            if (announce || explicit) this.showSaveStatus('saved');
            if (follow && !follow.deferred) this.adoptSyncResult(follow);
        } catch (err) {
            const follow = this.sync.finishWrite(false, this.currentState(), updates);
            this._needsSync = true;
            if (announce) this._announceNext = true;
            console.warn('sync failed', err);
            if (err && err.offline) this.scheduleOffline();
            this.showSaveStatus('error');
            if (follow && !follow.deferred) this.adoptSyncResult(follow);
        }
    },

    withTimeout(promise, ms) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const error = new Error('write timeout');
                error.timeout = true;
                reject(error);
            }, ms);
            Promise.resolve(promise).then(
                (value) => { clearTimeout(timer); resolve(value); },
                (err) => { clearTimeout(timer); reject(err); }
            );
        });
    },

    async writeUpdates(updates) {
        const wire = (typeof GolfSync !== 'undefined' && GolfSync.stampForServer)
            ? GolfSync.stampForServer(updates)
            : updates;
        const canSdk = !this._restMode && this.server.dbRef && typeof this.server.dbRef.update === 'function';
        if (canSdk) {
            const pending = Promise.resolve(this.server.dbRef.update(wire));
            try {
                await this.withTimeout(pending, 8000);
                return;
            } catch (err) {
                pending.catch(() => {});
                if (this.isPermissionError(err)) throw err;
                console.warn('Firebase SDK write failed, using REST:', err);
                this.startRestSync();
            }
        }
        if (!this.server.dbUrl) {
            const error = new Error('no server');
            error.offline = true;
            throw error;
        }
        const patches = GolfSync.groupRestPatches(wire);
        for (let i = 0; i < patches.length; i++) {
            const patch = patches[i];
            const url = patch.path
                ? `${this.server.dbUrl}/golf_namu/${patch.path}.json`
                : `${this.server.dbUrl}/golf_namu.json`;
            let response;
            try {
                const signal = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined;
                response = await fetch(url, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(patch.body),
                    signal
                });
            } catch (err) {
                err.offline = true;
                throw err;
            }
            if (!response.ok) {
                const error = new Error('REST patch failed ' + response.status);
                error.status = response.status;
                throw error;
            }
        }
    },

    async syncWithServer() {
        await this.flushSync({ announce: false });
    },

    async loadFromServer() {
        if (!this.server.dbUrl || this._mockMode) return;
        try {
            const signal = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(8000) : undefined;
            const response = await fetch(`${this.server.dbUrl}/golf_namu.json`, { signal });
            if (response.status === 401 || response.status === 403) {
                return;
            }
            if (!response.ok) {
                this.scheduleOffline();
                return;
            }
            const data = await response.json();
            this.handleServerData(data);
            this.noteReachable();
        } catch (error) {
            this.scheduleOffline();
            console.warn('Load from server failed:', error);
        }
    },

    openServerModal() {
        const modal = document.getElementById('server-modal');
        const input = document.getElementById('firebase-db-url');
        const alertBox = document.getElementById('server-status-alert');

        if (input) {
            input.value = (this._mockMode ? '' : this.server.dbUrl) || this.lsGet('golf_firebase_db_url') || (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.databaseURL) || '';
        }

        if (alertBox) {
            if (this.server.isConnected) {
                alertBox.className = 'server-status-box success';
                alertBox.innerHTML = '🟢 클라우드 서버에 연결되어 있습니다.';
            } else if (this.server.dbUrl) {
                alertBox.className = 'server-status-box warning';
                alertBox.innerHTML = '🟡 서버 주소가 설정되었습니다. [연결 테스트]로 상태를 확인하세요.';
            } else {
                alertBox.className = 'server-status-box info';
                alertBox.innerHTML = '💡 Firebase Realtime Database URL을 등록하면 모든 사람의 기기에서 데이터가 실시간 공유됩니다.';
            }
        }

        if (modal) {
            modal.style.display = 'flex';
        }
    },

    closeServerModal() {
        const modal = document.getElementById('server-modal');
        if (modal) modal.style.display = 'none';
    },

    async saveServerConfig() {
        const input = document.getElementById('firebase-db-url');
        const alertBox = document.getElementById('server-status-alert');
        let url = (input ? input.value : '').trim();

        if (url && !url.startsWith('http://') && !url.startsWith('https://')) {
            url = 'https://' + url;
        }

        this.lsSet('golf_firebase_db_url', url);
        if (window.FIREBASE_CONFIG) window.FIREBASE_CONFIG.databaseURL = url;

        if (alertBox) {
            alertBox.className = 'server-status-box info';
            alertBox.textContent = '연결 중...';
        }

        this.setServerUrl(url);

        if (url) {
            try {
                await this.syncWithServer();
                await this.loadFromServer();
                if (alertBox) {
                    alertBox.className = 'server-status-box success';
                    alertBox.textContent = '✅ 서버 연결 및 데이터 저장이 성공했습니다!';
                }
                setTimeout(() => this.closeServerModal(), 1200);
            } catch (err) {
                if (alertBox) {
                    alertBox.className = 'server-status-box error';
                    alertBox.textContent = '❌ 연결 실패: URL 및 Firebase 보안 규칙(테스트 모드)을 확인해주세요.';
                }
            }
        } else {
            if (alertBox) {
                alertBox.className = 'server-status-box info';
                alertBox.textContent = '로컬 모드로 전환되었습니다.';
            }
            setTimeout(() => this.closeServerModal(), 800);
        }
    },

    async testServerConnection() {
        const input = document.getElementById('firebase-db-url');
        const alertBox = document.getElementById('server-status-alert');
        let url = (input ? input.value : '').trim().replace(/\/+$/, '');
        if (url.endsWith('.json')) url = url.replace(/\.json$/, '');

        if (!url) {
            if (alertBox) {
                alertBox.className = 'server-status-box error';
                alertBox.textContent = 'Firebase Database URL을 입력해주세요.';
            }
            return;
        }

        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            url = 'https://' + url;
        }

        if (alertBox) {
            alertBox.className = 'server-status-box info';
            alertBox.textContent = '연결 테스트 중...';
        }

        try {
            const res = await fetch(`${url}/golf_namu.json`);
            if (res.ok) {
                if (alertBox) {
                    alertBox.className = 'server-status-box success';
                    alertBox.textContent = '✅ 연결 성공! 읽기 및 쓰기가 정상 작동합니다.';
                }
            } else {
                if (alertBox) {
                    alertBox.className = 'server-status-box error';
                    alertBox.textContent = `❌ 응답 오류 (${res.status}): Firebase Database 보안 규칙에서 읽기/쓰기 권한을 확인해주세요.`;
                }
            }
        } catch (err) {
            if (alertBox) {
                alertBox.className = 'server-status-box error';
                alertBox.textContent = '❌ 서버에 연결할 수 없습니다. URL 주소를 다시 확인해주세요.';
            }
        }
    },

    // 🧲 컴퓨터 비밀 창고(로컬 스토리지)에 예전에 저장해뒀던 정보를 다시 쏙쏙 뽑아오는 기능이에요.
    loadFromStorage() {
        const savedPlayers = this.lsGet('golf_bet_players');
        if (savedPlayers) {
            this.players = JSON.parse(savedPlayers);
        }
        const savedAliases = this.lsGet('golf_bet_aliases');
        if (savedAliases) {
            try { this.aliases = JSON.parse(savedAliases) || {}; } catch (e) { this.aliases = {}; }
        }
        
        const savedHistory = this.lsGet('golf_bet_history');
        if (savedHistory) {
            this.history = JSON.parse(savedHistory);
        }

        const savedRooms = this.lsGet('golf_bet_current_rooms');
        if (savedRooms) {
            this.rooms = JSON.parse(savedRooms);
            // 옛날 버전과 호환되도록 아이디(ID)만 깔끔하게 빼와요.
            this.rooms = this.rooms.map(room => room.map(p => typeof p === 'object' ? p.id : p));
        }

        const savedRoomsAt = this.lsGet('golf_bet_rooms_updated_at');
        if (savedRoomsAt) this.roomsUpdatedAt = Number(savedRoomsAt) || 0;

        if (this.sync) {
            const lastGood = this.lsGet('golf_bet_last_good');
            if (lastGood) {
                try { this.sync.lastGood = JSON.parse(lastGood); } catch (e) { /* 손상된 캐시는 무시 */ }
            }
            const tombs = this.lsGet('golf_bet_tombstones');
            if (tombs) {
                try { this.sync.tombstones = JSON.parse(tombs); } catch (e) { /* 손상된 캐시는 무시 */ }
            }
        }

        this.gameSessionId = this.lsGet('golf_bet_game_session') || '';
        this.gameSessionOrigin = this.lsGet('golf_bet_game_session_origin') || '';
        // 이 업데이트 전에 진행 중이던 경기는 세션이 없다. 이어서 저장할 수 있게 하나 만들어요.
        if (!this.gameSessionId && this.rooms && this.rooms.length > 0) {
            this.continueGameSession();
        }
    },

    // 🔄 모든 걸 지우고 완전히 처음부터 새 게임을 시작하는 버튼이에요!
    restart() {
        if (confirm('현재 게임 결과를 기록하고 새로운 게임을 시작하시겠습니까? (등록된 인원은 유지됩니다)')) {
            // 선수들 명단은 놔두고, 점수랑 조 편성만 백지상태로 만들어요.
            const clearedAt = Date.now();
            this.players.forEach(p => {
                p.score = null;
                p.scoreUpdatedAt = clearedAt;
            });
            this.rooms = [];
            this.touchRooms();
            this.clearGameSession();
            this.saveCurrentGameToStorage();
            this.saveToStorage();
            this.renderPlayerList();
            this.showStep('players'); // 다시 선수 등록 화면으로 출발!
        }
    }
};

document.addEventListener('DOMContentLoaded', () => app.init());
