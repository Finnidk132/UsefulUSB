/* Offline Mini-Games for UsefulUSB: Snake, 2048, Minesweeper */
window.UsefulGames = (function () {
  let cleanupFn = null;

  function stopAll() {
    if (cleanupFn) {
      cleanupFn();
      cleanupFn = null;
    }
  }

  function render(root, cfg, saveHighscore, toast) {
    stopAll();
    const hs = cfg.gameHighscores || {};
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🎮 Offline Mini-Spiele</h1>
          <p class="page-sub">Kurze Pause gefällig? Deine Highscores werden direkt auf dem USB-Stick gespeichert.</p>
        </div>
      </div>
      <div class="tabs" id="gameTabs">
        <button class="tab active" data-g="snake">🐍 Snake</button>
        <button class="tab" data-g="g2048">🔢 2048</button>
        <button class="tab" data-g="mine">💣 Minesweeper</button>
      </div>
      <div class="card" id="gameStage"></div>
    `;
    const stage = root.querySelector('#gameStage');
    const tabs = root.querySelectorAll('#gameTabs .tab');
    tabs.forEach(t => t.addEventListener('click', () => {
      tabs.forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      stopAll();
      if (t.dataset.g === 'snake') mountSnake(stage, hs, saveHighscore, toast);
      if (t.dataset.g === 'g2048') mount2048(stage, hs, saveHighscore, toast);
      if (t.dataset.g === 'mine') mountMine(stage, hs, saveHighscore, toast);
    }));
    mountSnake(stage, hs, saveHighscore, toast);
  }

  /* ---- SNAKE ---- */
  function mountSnake(stage, hs, saveHighscore, toast) {
    stage.innerHTML = `
      <div class="game-wrap">
        <div class="row">
          <span class="badge badge-info">Punkte: <b id="snScore">0</b></span>
          <span class="badge badge-ok">Rekord: <b id="snBest">${hs.snake || 0}</b></span>
          <select id="snSpeed" style="width:auto">
            <option value="130">Normal</option>
            <option value="90">Schnell</option>
            <option value="65">Turbo</option>
          </select>
          <button class="btn btn-primary btn-sm" id="snStart">Start / Neu</button>
        </div>
        <canvas id="snakeCanvas" width="360" height="360"></canvas>
        <div class="muted" style="font-size:12px">Steuerung: Pfeiltasten oder WASD</div>
      </div>
    `;
    const canvas = stage.querySelector('#snakeCanvas');
    const ctx = canvas.getContext('2d');
    const cells = 18;
    const size = canvas.width / cells;
    let snake = [{ x: 9, y: 9 }, { x: 8, y: 9 }, { x: 7, y: 9 }];
    let dir = { x: 1, y: 0 }, nextDir = { x: 1, y: 0 };
    let food = randFood();
    let score = 0, timer = null, alive = false;

    function randFood() {
      while (true) {
        const f = { x: Math.floor(Math.random() * cells), y: Math.floor(Math.random() * cells) };
        if (!snake.some(s => s.x === f.x && s.y === f.y)) return f;
      }
    }
    function draw() {
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = 'rgba(148,163,184,0.06)';
      for (let i = 0; i <= cells; i++) {
        ctx.beginPath(); ctx.moveTo(i * size, 0); ctx.lineTo(i * size, canvas.height); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * size); ctx.lineTo(canvas.width, i * size); ctx.stroke();
      }
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(food.x * size + size / 2, food.y * size + size / 2, size * 0.36, 0, Math.PI * 2);
      ctx.fill();
      snake.forEach((s, idx) => {
        ctx.fillStyle = idx === 0 ? '#22d3ee' : '#6366f1';
        ctx.fillRect(s.x * size + 2, s.y * size + 2, size - 4, size - 4);
      });
    }
    function step() {
      dir = nextDir;
      const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= cells || head.y >= cells || snake.some(s => s.x === head.x && s.y === head.y)) {
        clearInterval(timer); timer = null; alive = false;
        if (score > (hs.snake || 0)) {
          hs.snake = score;
          stage.querySelector('#snBest').textContent = score;
          saveHighscore(hs);
          toast(`Neuer Snake-Rekord: ${score}!`, 'ok');
        } else {
          toast(`Game Over! Punkte: ${score}`);
        }
        return;
      }
      snake.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        score += 10;
        stage.querySelector('#snScore').textContent = score;
        food = randFood();
      } else {
        snake.pop();
      }
      draw();
    }
    function start() {
      if (timer) clearInterval(timer);
      snake = [{ x: 9, y: 9 }, { x: 8, y: 9 }, { x: 7, y: 9 }];
      dir = { x: 1, y: 0 }; nextDir = { x: 1, y: 0 };
      food = randFood(); score = 0; alive = true;
      stage.querySelector('#snScore').textContent = '0';
      draw();
      timer = setInterval(step, Number(stage.querySelector('#snSpeed').value));
    }
    function onKey(e) {
      if (!alive) return;
      const k = e.key.toLowerCase();
      if ((k === 'arrowup' || k === 'w') && dir.y !== 1) { nextDir = { x: 0, y: -1 }; e.preventDefault(); }
      else if ((k === 'arrowdown' || k === 's') && dir.y !== -1) { nextDir = { x: 0, y: 1 }; e.preventDefault(); }
      else if ((k === 'arrowleft' || k === 'a') && dir.x !== 1) { nextDir = { x: -1, y: 0 }; e.preventDefault(); }
      else if ((k === 'arrowright' || k === 'd') && dir.x !== -1) { nextDir = { x: 1, y: 0 }; e.preventDefault(); }
    }
    stage.querySelector('#snStart').addEventListener('click', start);
    document.addEventListener('keydown', onKey);
    draw();
    cleanupFn = () => {
      if (timer) clearInterval(timer);
      document.removeEventListener('keydown', onKey);
    };
  }

  /* ---- 2048 ---- */
  function mount2048(stage, hs, saveHighscore, toast) {
    const colors = {
      0: '#1c2745', 2: '#334155', 4: '#475569', 8: '#d97706', 16: '#ea580c',
      32: '#dc2626', 64: '#e11d48', 128: '#7c3aed', 256: '#6366f1',
      512: '#2563eb', 1024: '#0891b2', 2048: '#10b981'
    };
    let grid = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
    let score = 0;

    stage.innerHTML = `
      <div class="game-wrap">
        <div class="row">
          <span class="badge badge-info">Punkte: <b id="g2Score">0</b></span>
          <span class="badge badge-ok">Rekord: <b id="g2Best">${hs.game2048 || 0}</b></span>
          <button class="btn btn-primary btn-sm" id="g2New">Neues Spiel</button>
        </div>
        <div class="g2048-grid" id="g2Grid"></div>
        <div class="row">
          <button class="btn btn-sm" data-d="left">⬅</button>
          <button class="btn btn-sm" data-d="up">⬆</button>
          <button class="btn btn-sm" data-d="down">⬇</button>
          <button class="btn btn-sm" data-d="right">➡</button>
        </div>
      </div>
    `;
    const gridEl = stage.querySelector('#g2Grid');

    function spawn() {
      const empty = [];
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (!grid[r][c]) empty.push([r, c]);
      if (!empty.length) return;
      const [r, c] = empty[Math.floor(Math.random() * empty.length)];
      grid[r][c] = Math.random() < 0.9 ? 2 : 4;
    }
    function draw() {
      gridEl.innerHTML = '';
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const v = grid[r][c];
          const el = document.createElement('div');
          el.className = 'g2048-cell';
          el.style.background = colors[v] || '#059669';
          el.style.color = v === 0 ? 'transparent' : '#fff';
          el.textContent = v || '';
          gridEl.appendChild(el);
        }
      }
      stage.querySelector('#g2Score').textContent = score;
      if (score > (hs.game2048 || 0)) {
        hs.game2048 = score;
        stage.querySelector('#g2Best').textContent = score;
        saveHighscore(hs);
      }
    }
    function slideRow(row) {
      let arr = row.filter(v => v !== 0);
      for (let i = 0; i < arr.length - 1; i++) {
        if (arr[i] === arr[i + 1]) {
          arr[i] *= 2;
          score += arr[i];
          arr.splice(i + 1, 1);
        }
      }
      while (arr.length < 4) arr.push(0);
      return arr;
    }
    function move(dir) {
      const prev = JSON.stringify(grid);
      if (dir === 'left') {
        grid = grid.map(slideRow);
      } else if (dir === 'right') {
        grid = grid.map(r => slideRow([...r].reverse()).reverse());
      } else if (dir === 'up') {
        for (let c = 0; c < 4; c++) {
          const col = slideRow([grid[0][c], grid[1][c], grid[2][c], grid[3][c]]);
          for (let r = 0; r < 4; r++) grid[r][c] = col[r];
        }
      } else if (dir === 'down') {
        for (let c = 0; c < 4; c++) {
          const col = slideRow([grid[3][c], grid[2][c], grid[1][c], grid[0][c]]).reverse();
          for (let r = 0; r < 4; r++) grid[r][c] = col[r];
        }
      }
      if (JSON.stringify(grid) !== prev) {
        spawn();
        draw();
      }
    }
    function reset() {
      grid = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
      score = 0;
      spawn(); spawn();
      draw();
    }
    function onKey(e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); move('left'); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); move('right'); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move('up'); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); move('down'); }
    }
    stage.querySelector('#g2New').addEventListener('click', reset);
    stage.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => move(b.dataset.d)));
    document.addEventListener('keydown', onKey);
    reset();
    cleanupFn = () => document.removeEventListener('keydown', onKey);
  }

  /* ---- MINESWEEPER ---- */
  function mountMine(stage, hs, saveHighscore, toast) {
    let rows = 9, cols = 9, mines = 10, board = [], over = false, first = true, secs = 0, timer = null;
    const numColors = ['', '#60a5fa', '#34d399', '#f87171', '#a78bfa', '#fbbf24', '#22d3ee', '#f472b6', '#94a3b8'];

    stage.innerHTML = `
      <div class="game-wrap">
        <div class="row">
          <select id="msDiff" style="width:auto">
            <option value="easy">Leicht (9×9, 10 Minen)</option>
            <option value="med">Mittel (12×12, 24 Minen)</option>
            <option value="hard">Schwer (14×14, 38 Minen)</option>
          </select>
          <span class="badge badge-warn">Zeit: <b id="msTime">0</b>s</span>
          <span class="badge badge-info">Flaggen: <b id="msFlags">0</b>/<b id="msTotal">10</b></span>
          <button class="btn btn-primary btn-sm" id="msNew">Neu starten</button>
        </div>
        <div class="mine-grid" id="msGrid"></div>
        <div class="muted" style="font-size:12px">Linksklick: Aufdecken · Rechtsklick: Flagge setzen</div>
      </div>
    `;
    const gridEl = stage.querySelector('#msGrid');

    function init() {
      if (timer) { clearInterval(timer); timer = null; }
      const d = stage.querySelector('#msDiff').value;
      if (d === 'easy') { rows = 9; cols = 9; mines = 10; }
      else if (d === 'med') { rows = 12; cols = 12; mines = 24; }
      else { rows = 14; cols = 14; mines = 38; }
      over = false; first = true; secs = 0;
      stage.querySelector('#msTime').textContent = '0';
      stage.querySelector('#msTotal').textContent = mines;
      board = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({ m: false, r: false, f: false, n: 0 })));
      draw();
    }
    function placeMines(sr, sc) {
      let placed = 0;
      while (placed < mines) {
        const r = Math.floor(Math.random() * rows);
        const c = Math.floor(Math.random() * cols);
        if (board[r][c].m || (Math.abs(r - sr) <= 1 && Math.abs(c - sc) <= 1)) continue;
        board[r][c].m = true;
        placed++;
      }
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        if (board[r][c].m) continue;
        let cnt = 0;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && board[nr][nc].m) cnt++;
        }
        board[r][c].n = cnt;
      }
      timer = setInterval(() => { secs++; stage.querySelector('#msTime').textContent = secs; }, 1000);
    }
    function reveal(r, c) {
      const cell = board[r][c];
      if (cell.r || cell.f || over) return;
      if (first) { first = false; placeMines(r, c); }
      cell.r = true;
      if (cell.m) {
        over = true;
        if (timer) clearInterval(timer);
        board.forEach(row => row.forEach(x => { if (x.m) x.r = true; }));
        toast('Boom! Mine erwischt.', 'err');
        draw();
        return;
      }
      if (cell.n === 0) {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) reveal(nr, nc);
        }
      }
      checkWin();
      draw();
    }
    function checkWin() {
      let unrev = 0;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!board[r][c].r) unrev++;
      if (unrev === mines && !over) {
        over = true;
        if (timer) clearInterval(timer);
        const d = stage.querySelector('#msDiff').value;
        const key = d === 'easy' ? 'minesweeperEasy' : d === 'med' ? 'minesweeperMed' : 'minesweeperHard';
        if (!hs[key] || secs < hs[key]) {
          hs[key] = secs;
          saveHighscore(hs);
          toast(`Gewonnen in ${secs}s — Neuer Rekord!`, 'ok');
        } else {
          toast(`Gewonnen in ${secs}s!`, 'ok');
        }
      }
    }
    function draw() {
      gridEl.style.gridTemplateColumns = `repeat(${cols}, 30px)`;
      gridEl.innerHTML = '';
      let flags = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cell = board[r][c];
          if (cell.f) flags++;
          const btn = document.createElement('button');
          btn.className = 'mine-cell' + (cell.r ? ' rev' : '') + (cell.r && cell.m ? ' boom' : '');
          if (cell.r) {
            if (cell.m) btn.textContent = '💣';
            else if (cell.n > 0) { btn.textContent = cell.n; btn.style.color = numColors[cell.n]; }
          } else if (cell.f) {
            btn.textContent = '🚩';
          }
          btn.addEventListener('click', () => reveal(r, c));
          btn.addEventListener('contextmenu', e => {
            e.preventDefault();
            if (over || cell.r) return;
            cell.f = !cell.f;
            draw();
          });
          gridEl.appendChild(btn);
        }
      }
      stage.querySelector('#msFlags').textContent = flags;
    }
    stage.querySelector('#msNew').addEventListener('click', init);
    stage.querySelector('#msDiff').addEventListener('change', init);
    init();
    cleanupFn = () => { if (timer) clearInterval(timer); };
  }

  return { render, stopAll };
})();
