const STORAGE_KEY = 'ultrareal_cfg_v1';
const DEFAULT_CFG = { owner: 'Jhonny-max', repo: 'estudio-ultrarealismo-dados', token: '' };

const state = {
  cfg: loadConfig(),
  mode: 'auto',
  selectedFiles: [],
  blobCache: new Map(),
  modalJob: null
};

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULT_CFG, ...JSON.parse(raw) } : { ...DEFAULT_CFG };
  } catch {
    return { ...DEFAULT_CFG };
  }
}

function saveConfig(cfg) {
  state.cfg = { ...DEFAULT_CFG, ...cfg };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.cfg));
}

function $(id) { return document.getElementById(id); }

function toast(msg, ms = 3200) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function ghHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${state.cfg.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra
  };
}

function apiUrl(path) {
  return `https://api.github.com/repos/${encodeURIComponent(state.cfg.owner)}/${encodeURIComponent(state.cfg.repo)}${path}`;
}

async function ghJson(path, opts = {}) {
  const res = await fetch(apiUrl(path), {
    ...opts,
    headers: ghHeaders(opts.headers || {})
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub ${res.status}: ${errText.slice(0, 140)}`);
  }
  return res.json();
}

async function ghRawBlobUrl(repoPath) {
  const key = `${state.cfg.owner}/${state.cfg.repo}/${repoPath}`;
  if (state.blobCache.has(key)) return state.blobCache.get(key);
  const res = await fetch(apiUrl(`/contents/${repoPath}`), {
    headers: ghHeaders({ Accept: 'application/vnd.github.raw+json' })
  });
  if (!res.ok) throw new Error(`Erro ao baixar ${repoPath} (${res.status})`);
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  state.blobCache.set(key, objUrl);
  return objUrl;
}

async function ghPutBase64(repoPath, base64Content, message) {
  let sha = undefined;
  try {
    const existing = await ghJson(`/contents/${repoPath}`);
    sha = existing.sha;
  } catch { /* novo arquivo */ }
  const body = { message, content: base64Content };
  if (sha) body.sha = sha;
  return ghJson(`/contents/${repoPath}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

function detectAspect(w, h) {
  const r = w / h;
  const targets = [
    ['9:16', 9 / 16],
    ['3:4', 3 / 4],
    ['1:1', 1],
    ['4:3', 4 / 3],
    ['16:9', 16 / 9]
  ];
  let best = '9:16';
  let minDiff = Infinity;
  for (const [label, val] of targets) {
    const d = Math.abs(r - val);
    if (d < minDiff) { minDiff = d; best = label; }
  }
  return best;
}

async function prepareImage(file) {
  const bitmap = await createImageBitmap(file);
  const maxDim = 2200;
  let w = bitmap.width;
  let h = bitmap.height;
  if (w > maxDim || h > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.93);
  const base64 = dataUrl.split(',')[1];
  return {
    name: file.name,
    width: w,
    height: h,
    aspect: detectAspect(w, h),
    previewUrl: dataUrl,
    base64
  };
}

function makeJobId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const rnd = Math.random().toString(36).slice(2, 6);
  return `${stamp}-${rnd}`;
}

function updateIssueLinks() {
  const url = `https://github.com/${state.cfg.owner}/${state.cfg.repo}/issues/new?labels=fila&title=Nova+Foto`;
  const link = $('issueFallbackLink');
  if (link) link.href = url;
}

async function verifyConnection(silent = false) {
  const dot = $('connDot');
  const label = $('connLabel');
  updateIssueLinks();

  if (!state.cfg.token) {
    dot.className = 'brand-dot';
    label.textContent = 'Conecte seu token GitHub para começar';
    $('setupBanner').classList.remove('hidden');
    updateSendButton();
    return false;
  }

  try {
    const repo = await ghJson('');
    dot.className = 'brand-dot ok';
    label.textContent = `${repo.private ? '🔒 Privado' : 'Público'} • ${repo.full_name}`;
    $('setupBanner').classList.add('hidden');
    $('settingsStatus').textContent = `Conectado com sucesso em ${repo.full_name}.`;
    updateSendButton();
    return true;
  } catch (err) {
    dot.className = 'brand-dot err';
    label.textContent = 'Token inválido ou sem permissão no repo';
    $('setupBanner').classList.remove('hidden');
    $('settingsStatus').textContent = `Falha na conexão: ${err.message}`;
    if (!silent) toast('Erro ao conectar. Verifique o token.');
    updateSendButton();
    return false;
  }
}

function updateSendButton() {
  $('sendBtn').disabled = !state.cfg.token || state.selectedFiles.length === 0;
}

function renderPreviews() {
  const grid = $('previewGrid');
  grid.innerHTML = '';
  if (state.selectedFiles.length === 0) {
    grid.classList.add('hidden');
    updateSendButton();
    return;
  }
  grid.classList.remove('hidden');
  state.selectedFiles.forEach((item, idx) => {
    const div = document.createElement('div');
    div.className = 'preview-item';
    div.innerHTML = `
      <img src="${item.previewUrl}" alt="Prévia" />
      <span class="preview-ratio">${item.aspect}</span>
      <button type="button" class="preview-remove" data-idx="${idx}">✕</button>
    `;
    div.querySelector('.preview-remove').addEventListener('click', () => {
      state.selectedFiles.splice(idx, 1);
      renderPreviews();
    });
    grid.appendChild(div);
  });
  updateSendButton();
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  toast(`Preparando ${files.length} foto(s)...`, 1800);
  for (const f of files) {
    try {
      const prepped = await prepareImage(f);
      state.selectedFiles.push(prepped);
    } catch (e) {
      toast(`Não foi possível ler ${f.name}`);
    }
  }
  renderPreviews();
}

async function uploadSelected() {
  if (!state.cfg.token || !state.selectedFiles.length) return;
  const wrap = $('uploadProgressWrap');
  const fill = $('uploadProgressFill');
  const txt = $('uploadProgressText');
  const btn = $('sendBtn');

  btn.disabled = true;
  wrap.classList.remove('hidden');
  const notes = $('notesInput').value.trim();
  const total = state.selectedFiles.length;
  let okCount = 0;

  try {
    for (let i = 0; i < total; i++) {
      const item = state.selectedFiles[i];
      const jobId = makeJobId();
      txt.textContent = `Enviando foto ${i + 1} de ${total}...`;
      fill.style.width = `${Math.round(((i + 0.25) / total) * 100)}%`;

      await ghPutBase64(
        `inbox/${jobId}/original.jpg`,
        item.base64,
        `inbox: adicionar foto ${jobId}`
      );

      fill.style.width = `${Math.round(((i + 0.75) / total) * 100)}%`;
      const jobMeta = {
        job_id: jobId,
        created_at: new Date().toISOString(),
        source: 'pwa-mobile',
        mode: state.mode,
        aspect: item.aspect,
        original_width: item.width,
        original_height: item.height,
        original_filename: item.name,
        notes
      };
      await ghPutBase64(
        `inbox/${jobId}/job.json`,
        utf8ToBase64(JSON.stringify(jobMeta, null, 2)),
        `inbox: criar pedido ${jobId}`
      );
      okCount++;
      fill.style.width = `${Math.round(((i + 1) / total) * 100)}%`;
    }

    state.selectedFiles = [];
    $('notesInput').value = '';
    $('fileInput').value = '';
    renderPreviews();
    toast(`${okCount} foto(s) enviada(s) para a fila do PC!`);
    switchTab('tabGallery');
    await refreshGallery();
  } catch (err) {
    toast(`Erro no envio: ${err.message}`, 4500);
  } finally {
    setTimeout(() => {
      wrap.classList.add('hidden');
      fill.style.width = '0%';
      updateSendButton();
    }, 600);
  }
}

async function listDirSafe(dirPath) {
  try {
    const items = await ghJson(`/contents/${dirPath}`);
    return Array.isArray(items) ? items.filter((x) => x.type === 'dir') : [];
  } catch {
    return [];
  }
}

async function fetchJsonInRepo(repoPath) {
  const res = await fetch(apiUrl(`/contents/${repoPath}`), {
    headers: ghHeaders({ Accept: 'application/vnd.github.raw+json' })
  });
  if (!res.ok) return null;
  return res.json();
}

function formatMode(m) {
  if (m === 'preservar_produto') return 'Preservar Pessoa/Produto';
  if (m === 'recriar_cena') return 'Recriar 100% Foto Real';
  return 'Automático';
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return iso; }
}

async function refreshGallery() {
  if (!state.cfg.token) return;
  const pList = $('pendingList');
  const dList = $('doneList');
  pList.innerHTML = '<div class="empty-state">Carregando fila...</div>';
  dList.innerHTML = '<div class="empty-state">Carregando galeria...</div>';

  try {
    const [inboxDirs, doneDirs] = await Promise.all([listDirSafe('inbox'), listDirSafe('done')]);
    inboxDirs.sort((a, b) => b.name.localeCompare(a.name));
    doneDirs.sort((a, b) => b.name.localeCompare(a.name));

    $('pendingCount').textContent = inboxDirs.length;
    $('doneCount').textContent = doneDirs.length;
    const badge = $('navBadge');
    if (inboxDirs.length > 0) {
      badge.textContent = inboxDirs.length;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }

    if (!inboxDirs.length) {
      pList.innerHTML = '<div class="empty-state">Nenhuma foto aguardando na fila.</div>';
    } else {
      pList.innerHTML = '';
      for (const d of inboxDirs) {
        const meta = await fetchJsonInRepo(`inbox/${d.name}/job.json`).catch(() => null);
        const card = document.createElement('div');
        card.className = 'job-card';
        card.innerHTML = `
          <img class="job-thumb" alt="Foto na fila" />
          <div class="job-info">
            <div class="job-title">${meta?.original_filename || d.name}</div>
            <div class="job-meta">${formatMode(meta?.mode)} • ${meta?.aspect || '9:16'} • ${formatDate(meta?.created_at)}</div>
            <span class="score-chip pending">⏳ Aguardando Antigravity no PC</span>
          </div>
        `;
        pList.appendChild(card);
        ghRawBlobUrl(`inbox/${d.name}/original.jpg`).then((u) => { card.querySelector('img').src = u; }).catch(() => {});
      }
    }

    if (!doneDirs.length) {
      dList.innerHTML = '<div class="empty-state">Nenhuma foto concluída ainda. Envie uma na aba Enviar!</div>';
    } else {
      dList.innerHTML = '';
      for (const d of doneDirs.slice(0, 30)) {
        const laudo = await fetchJsonInRepo(`done/${d.name}/laudo.json`).catch(() => null);
        const card = document.createElement('div');
        card.className = 'job-card';
        const scoreTxt = laudo ? `★ ${laudo.nota_original} → ${laudo.nota_final} / 10` : '✓ Concluída';
        card.innerHTML = `
          <img class="job-thumb" alt="Resultado" />
          <div class="job-info">
            <div class="job-title">${laudo?.titulo || d.name}</div>
            <div class="job-meta">${formatMode(laudo?.modo)} • ${formatDate(laudo?.processado_em)}</div>
            <span class="score-chip">${scoreTxt}</span>
          </div>
        `;
        card.addEventListener('click', () => openResultModal(d.name, laudo));
        dList.appendChild(card);
        ghRawBlobUrl(`done/${d.name}/resultado_ultrareal.jpg`).then((u) => { card.querySelector('img').src = u; }).catch(() => {});
      }
    }
  } catch (err) {
    toast(`Erro ao carregar galeria: ${err.message}`);
  }
}

function setSliderPos(pct) {
  $('cmpBeforeWrap').style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
  $('cmpHandle').style.left = `${pct}%`;
}

async function openResultModal(jobId, laudo) {
  state.modalJob = { jobId, laudo };
  $('modalTitle').textContent = laudo?.titulo || `Pedido ${jobId}`;
  $('modalMeta').textContent = `${formatMode(laudo?.modo)} • ${laudo?.resolucao_final || 'Alta resolução'} • Salvo no PC em Downloads\\Estudio-UltraRealismo\\Prontas\\${jobId}`;

  $('modalScores').innerHTML = `
    <div class="score-box"><small>Original</small><strong>${laudo?.nota_original ?? '—'}</strong></div>
    <div class="score-box hi"><small>Ultra Realista</small><strong>${laudo?.nota_final ?? '—'} / 10</strong></div>
  `;

  let auditHtml = `<h4>Conferência de Grau de Realismo</h4>`;
  if (laudo?.veredito) auditHtml += `<p class="muted" style="margin:0 0 10px;">${laudo.veredito}</p>`;
  if (Array.isArray(laudo?.criterios)) {
    for (const c of laudo.criterios) {
      auditHtml += `<div class="audit-row"><span>${c.nome}</span><strong>${c.nota_original ?? '-'} → ${c.nota_final}</strong></div>`;
    }
  }
  if (Array.isArray(laudo?.sinais_residuais) && laudo.sinais_residuais.length) {
    auditHtml += `<h4 style="margin-top:12px;">Sinais residuais (lupa 200%)</h4><ul style="margin:4px 0 0;padding-left:18px;color:var(--muted);">`;
    for (const s of laudo.sinais_residuais) auditHtml += `<li>${s}</li>`;
    auditHtml += `</ul>`;
  }
  $('modalAudit').innerHTML = auditHtml;

  setModalView('slider');
  $('cmpRange').value = 50;
  setSliderPos(50);
  $('resultModal').classList.remove('hidden');

  try {
    const [origUrl, finalUrl, sideUrl] = await Promise.all([
      ghRawBlobUrl(`done/${jobId}/original.jpg`).catch(() => ''),
      ghRawBlobUrl(`done/${jobId}/resultado_ultrareal.jpg`).catch(() => ''),
      ghRawBlobUrl(`done/${jobId}/comparacao_lado_a_lado.jpg`).catch(() => '')
    ]);
    state.modalJob.urls = { origUrl, finalUrl, sideUrl };
    $('cmpBeforeImg').src = origUrl || finalUrl;
    $('cmpAfterImg').src = finalUrl;
  } catch (err) {
    toast('Erro ao carregar imagens do resultado.');
  }
}

function setModalView(kind) {
  ['btnViewSlider', 'btnViewSide', 'btnViewFinal'].forEach((id) => $(id).classList.remove('active'));
  if (kind === 'slider') {
    $('btnViewSlider').classList.add('active');
    $('sliderStage').classList.remove('hidden');
    $('singleStage').classList.add('hidden');
  } else {
    $(kind === 'side' ? 'btnViewSide' : 'btnViewFinal').classList.add('active');
    $('sliderStage').classList.add('hidden');
    $('singleStage').classList.remove('hidden');
    const urls = state.modalJob?.urls || {};
    $('singleImg').src = kind === 'side' ? (urls.sideUrl || urls.finalUrl) : urls.finalUrl;
  }
}

function triggerDownload(url, filename) {
  if (!url) return toast('Imagem ainda carregando...');
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function switchTab(tabId) {
  document.querySelectorAll('.tab-view').forEach((s) => s.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  $(tabId).classList.remove('hidden');
  if (tabId === 'tabGallery') refreshGallery();
}

function init() {
  $('ownerInput').value = state.cfg.owner;
  $('repoInput').value = state.cfg.repo;
  $('tokenInput').value = state.cfg.token;

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('#modeChips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#modeChips .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.mode = chip.dataset.mode;
    });
  });

  $('fileInput').addEventListener('change', (e) => handleFiles(e.target.files));
  $('sendBtn').addEventListener('click', uploadSelected);
  $('refreshBtn').addEventListener('click', async () => {
    toast('Atualizando...', 1200);
    await verifyConnection(true);
    await refreshGallery();
  });

  $('quickConnectBtn').addEventListener('click', async () => {
    const t = $('quickTokenInput').value.trim();
    if (!t) return toast('Cole seu token do GitHub primeiro.');
    saveConfig({ ...state.cfg, token: t });
    $('tokenInput').value = t;
    const ok = await verifyConnection();
    if (ok) { toast('Conectado ao seu Estúdio Privado!'); refreshGallery(); }
  });

  $('saveSettingsBtn').addEventListener('click', async () => {
    saveConfig({
      owner: $('ownerInput').value.trim() || DEFAULT_CFG.owner,
      repo: $('repoInput').value.trim() || DEFAULT_CFG.repo,
      token: $('tokenInput').value.trim()
    });
    const ok = await verifyConnection();
    if (ok) toast('Configurações salvas e verificadas!');
  });

  $('clearTokenBtn').addEventListener('click', () => {
    saveConfig({ ...state.cfg, token: '' });
    $('tokenInput').value = '';
    $('quickTokenInput').value = '';
    verifyConnection(true);
    toast('Token removido deste aparelho.');
  });

  $('cmpRange').addEventListener('input', (e) => setSliderPos(Number(e.target.value)));
  $('btnViewSlider').addEventListener('click', () => setModalView('slider'));
  $('btnViewSide').addEventListener('click', () => setModalView('side'));
  $('btnViewFinal').addEventListener('click', () => setModalView('final'));
  $('closeModalBtn').addEventListener('click', () => $('resultModal').classList.add('hidden'));
  $('resultModal').addEventListener('click', (e) => {
    if (e.target === $('resultModal')) $('resultModal').classList.add('hidden');
  });

  $('downloadFinalBtn').addEventListener('click', () => {
    const j = state.modalJob;
    triggerDownload(j?.urls?.finalUrl, `${j?.jobId || 'foto'}_ultrareal.jpg`);
  });
  $('downloadSideBtn').addEventListener('click', () => {
    const j = state.modalJob;
    triggerDownload(j?.urls?.sideUrl, `${j?.jobId || 'foto'}_lado_a_lado.jpg`);
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  verifyConnection(true).then((ok) => { if (ok) refreshGallery(); });
}

document.addEventListener('DOMContentLoaded', init);
