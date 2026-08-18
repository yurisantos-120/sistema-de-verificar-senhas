async function api(path, method='GET', body) {
  const opts = { method, headers: {} };
  if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(path, opts);
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return res.json();
  }
  // fallback: try to parse text as JSON, otherwise return raw text
  const text = await res.text();
  try { return JSON.parse(text); } catch (e) { return text; }
}

const ICONS = {
  eye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.4"/></svg>',
  eyeSlash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0112 20c-7 0-11-8-11-8a21.33 21.33 0 015.06-7.06" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M1 1l22 22" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clipboard: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="9" y="2" width="6" height="4" rx="1" stroke="currentColor" stroke-width="1.4"/><path d="M5 8h14v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polyline points="3 6 5 6 21 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 11v6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 11v6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  download: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><polyline points="7 10 12 15 17 10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15V3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  expand: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polyline points="5 12 12 5 19 12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  collapse: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polyline points="5 12 12 19 19 12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};

async function loadCreds(){
  const creds = await api('/api/credentials');
  const ul = document.getElementById('creds'); ul.innerHTML='';
  for (let i = 0; i < creds.length; i++) {
    const c = creds[i];
    const li = document.createElement('li');
    li.className = 'cred-item';

    // create a grid-like row: index | user | pass | actions
    const row = document.createElement('div');
    row.className = 'cred-row';

    // index
    const idx = document.createElement('div'); idx.textContent = (i+1); idx.className = 'text-muted small';

    // user
    const userWrap = document.createElement('div');
    const userSpan = document.createElement('div');
    userSpan.textContent = c.username || '—'; userSpan.className = 'cred-user';
    userWrap.appendChild(userSpan);

    // pass (masked by default)
    const passWrap = document.createElement('div');
    const passSpan = document.createElement('div');
    passSpan.textContent = '••••••••';
    passSpan.className = 'cred-pass';
    passSpan.dataset.real = c.password || '';
    passSpan.dataset.visible = 'false';
    passWrap.appendChild(passSpan);

    // actions
    const actions = document.createElement('div'); actions.className = 'cred-actions d-flex align-items-center';

    // show/hide password button (starts hidden)
    const showBtn = document.createElement('button');
    showBtn.type = 'button';
    showBtn.className = 'btn btn-sm btn-outline-light';
    showBtn.setAttribute('aria-pressed', 'false');
    showBtn.title = 'Mostrar senha';
    showBtn.innerHTML = ICONS.eye;
    showBtn.onclick = () => {
      const visible = passSpan.dataset.visible === 'true';
      if (visible) {
        passSpan.textContent = '••••••••';
        passSpan.dataset.visible = 'false';
        showBtn.setAttribute('aria-pressed', 'false');
        showBtn.innerHTML = ICONS.eye;
        showBtn.title = 'Mostrar senha';
      } else {
        passSpan.textContent = passSpan.dataset.real || '';
        passSpan.dataset.visible = 'true';
        showBtn.setAttribute('aria-pressed', 'true');
        showBtn.innerHTML = ICONS.eyeSlash;
        showBtn.title = 'Ocultar senha';
      }
    };

    // copy credential button
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm btn-outline-light';
    copyBtn.title = 'Copiar credencial';
    copyBtn.innerHTML = ICONS.clipboard;
    copyBtn.onclick = async () => {
      const defaultHTML = ICONS.clipboard;
      try {
        await navigator.clipboard.writeText(`${c.username}:${c.password}`);
        copyBtn.innerHTML = ICONS.check + '<span class="visually-hidden">Copiado</span>';
        setTimeout(()=>{ copyBtn.innerHTML = defaultHTML; }, 1000);
      }
      catch { alert('Falha ao copiar'); }
    };

    // delete button
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-sm btn-danger';
    del.setAttribute('aria-label', `Remover credencial ${i+1}`);
    del.title = 'Remover credencial';
    del.innerHTML = ICONS.trash;
    del.onclick = async () => {
      if (!confirm(`Remover credencial ${i+1}?`)) return;
      del.disabled = true;
      try { await api('/api/credentials/' + c.id, 'DELETE'); } catch (e) { alert('Erro ao remover'); }
      loadCreds();
    };

    actions.appendChild(showBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(del);

    row.appendChild(idx);
    row.appendChild(userWrap);
    row.appendChild(passWrap);
    row.appendChild(actions);

    li.appendChild(row);
    ul.appendChild(li);
  }
  // update credential count display when present
  try{ const cc = document.getElementById('credCount'); if (cc) cc.textContent = (creds || []).length; } catch(e){ }
}

async function loadProfiles(){
  const profiles = await api('/api/profiles');
  const ul = document.getElementById('profiles');
  const select = document.getElementById('targetProfileId');
  if (ul) ul.innerHTML = '';
  if (select) select.innerHTML = '<option value="">Sem perfil</option>';

  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i];

    if (ul) {
      const li = document.createElement('li');
      li.className = 'd-flex justify-content-between align-items-center gap-2';
      const label = document.createElement('span');
      label.textContent = `${profile.name} (${profile.protocol.toUpperCase()} • ${profile.method})`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-sm btn-outline-danger';
      del.textContent = 'Remover';
      del.onclick = async () => {
        if (!confirm(`Remover perfil ${profile.name}?`)) return;
        try {
          await api('/api/profiles/' + profile.id, 'DELETE');
          loadProfiles();
        } catch (e) {
          alert(e && e.error ? e.error : 'Erro ao remover perfil');
        }
      };
      li.appendChild(label); li.appendChild(del); ul.appendChild(li);
    }

    if (select) {
      const opt = document.createElement('option');
      opt.value = profile.id;
      opt.textContent = profile.name;
      select.appendChild(opt);
    }
  }
}

async function loadTargets(){
  const t = await api('/api/targets');
  const ul = document.getElementById('targets'); ul.innerHTML='';
  const sel = document.getElementById('selectTarget'); sel.innerHTML='';
  for (let i = 0; i < t.length; i++) {
    const tg = t[i];
    const descriptor = tg.profile_name ? `${tg.host || tg.url || 'host'}${tg.port ? ':' + tg.port : ''} — ${tg.profile_name}` : (tg.url || tg.host || 'Alvo sem URL');
    const li = document.createElement('li');
    const label = document.createElement('div');
    label.className = 'd-flex flex-column';
    const text = document.createElement('span');
    text.textContent = `${i+1}. ${descriptor}`;
    text.className = 'text-truncate';
    label.appendChild(text);

    const actions = document.createElement('div');
    actions.className = 'd-flex align-items-center gap-2';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm btn-outline-light';
    copyBtn.title = 'Copiar URL';
    copyBtn.innerHTML = ICONS.clipboard;
    copyBtn.onclick = async () => {
      const defaultHTML = ICONS.clipboard;
      try { await navigator.clipboard.writeText(tg.url || ''); copyBtn.innerHTML = ICONS.check + '<span class="visually-hidden">Copiado</span>'; setTimeout(()=>copyBtn.innerHTML = defaultHTML,900); } catch { alert('Falha ao copiar'); }
    };

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-sm btn-outline-danger';
    del.setAttribute('aria-label', `Remover alvo ${i+1}`);
    del.title = 'Remover alvo';
    del.innerHTML = ICONS.trash;
    del.onclick = async () => {
      if (!confirm(`Remover alvo ${i+1}?`)) return;
      del.disabled = true;
      try { await api('/api/targets/' + tg.id, 'DELETE'); } catch (e) { alert('Erro ao remover'); }
      loadTargets();
    };

    actions.appendChild(copyBtn);
    actions.appendChild(del);

    li.appendChild(label);
    li.appendChild(actions);
    ul.appendChild(li);

    const opt = document.createElement('option');
    opt.value = tg.id; opt.textContent = `${i+1}. ${descriptor}`;
    sel.appendChild(opt);
  }
  try{ const tc = document.getElementById('targetCount'); if (tc) tc.textContent = (t || []).length; } catch(e){ }
}

document.getElementById('addCred').onclick = async ()=>{
  const u = document.getElementById('username').value;
  const p = document.getElementById('password').value;
  await api('/api/credentials','POST',{username:u,password:p});
  document.getElementById('username').value=''; document.getElementById('password').value='';
  loadCreds();
};

document.getElementById('addTarget').onclick = async ()=>{
  const host = document.getElementById('targetHost').value.trim();
  const port = document.getElementById('targetPort').value;
  const profileId = document.getElementById('targetProfileId').value;
  const url = document.getElementById('targetUrl').value.trim();

  if (profileId) {
    if (!host) return alert('Informe o host ou IP do alvo para o perfil selecionado.');
    await api('/api/targets', 'POST', { host, port: port || null, profileId: Number(profileId) });
    document.getElementById('targetHost').value = '';
    document.getElementById('targetPort').value = '';
    document.getElementById('targetProfileId').value = '';
  } else {
    if (!url) return alert('Informe a URL do alvo ou selecione um perfil.');
    await api('/api/targets', 'POST', { url });
    document.getElementById('targetUrl').value = '';
  }
  loadTargets();
};

document.getElementById('addProfile').onclick = async ()=>{
  const payload = {
    name: document.getElementById('profileName').value.trim(),
    protocol: document.getElementById('profileProtocol').value,
    login_path: document.getElementById('profileLoginPath').value.trim(),
    method: document.getElementById('profileMethod').value,
    username_field: document.getElementById('profileUsernameField').value.trim(),
    password_field: document.getElementById('profilePasswordField').value.trim(),
    success_redirect: document.getElementById('profileSuccessRedirect').value.trim(),
    logout_path: document.getElementById('profileLogoutPath').value.trim()
  };

  try {
    await api('/api/profiles', 'POST', payload);
    document.getElementById('profileName').value = '';
    document.getElementById('profileProtocol').value = 'http';
    document.getElementById('profileLoginPath').value = '';
    document.getElementById('profileMethod').value = 'POST';
    document.getElementById('profileUsernameField').value = '';
    document.getElementById('profilePasswordField').value = '';
    document.getElementById('profileSuccessRedirect').value = '';
    document.getElementById('profileLogoutPath').value = '';
    await loadProfiles();
  } catch (e) {
    alert(e && e.error ? e.error : 'Erro ao criar perfil');
  }
};

const RESULTS_PREVIEW_MAX = 8000; // chars before truncation
let _fullResults = null;
let _showFull = false;

function escapeHtmlTags(s){ return String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g,' ').trim(); }

function analyzeResult(r){
  // Prefer backend-declared outcome when available to avoid UI-side false positives.
  if (typeof r.success === 'boolean') return !!r.success;

  // Heuristic fallback to determine whether this result indicates a successful login.
  // Use HTTP status and snippet content as a secondary check.
  const status = Number(r.status || 0);
  const snippet = String(r.snippet || '').toLowerCase();
  const failureKeywords = ['invalid','incorrect','failed','error','senha incorreta','senha','login','usuário','usuario','senha inválida','credencial inválida','not found'];
  const successKeywords = ['logout','dashboard','welcome','bem-vindo','success','logged in','sessão','painel','home','iniciado','sair'];

  const statusOk = status >= 200 && status < 400;
  // if snippet contains clear success words, treat as success
  for (const kw of successKeywords) { if (snippet.indexOf(kw) !== -1) return true; }
  // if snippet includes failure markers, treat as failure
  for (const kw of failureKeywords) { if (snippet.indexOf(kw) !== -1) return false; }
  // fallback: rely on status only
  return statusOk && !!r.username;
}

function renderReadableResults(obj, container, previewLimit){
  container.innerHTML = '';
  const target = obj.target || obj.url || null;
  if (target){
    const h = document.createElement('div'); h.className = 'result-summary'; h.textContent = 'Alvo: ' + target; container.appendChild(h);
  }
  // If backend explicitly returned already_authenticated, render a prominent 'in use' message and stop.
  if (obj && obj.status === 'already_authenticated'){
    const box = document.createElement('div'); box.className = 'result-item occupied';
    const row = document.createElement('div'); row.className = 'result-row';

    const info = document.createElement('div'); info.className = 'result-info';
    const title = document.createElement('div'); title.className = 'result-user'; title.textContent = '🟠 Equipamento em uso';
    const sub = document.createElement('div'); sub.className = 'result-meta'; sub.textContent = 'Alguém está acessando este equipamento. A verificação de credenciais não foi iniciada.';
    info.appendChild(title); info.appendChild(sub);

    row.appendChild(info);
    box.appendChild(row);
    container.appendChild(box);
    return;
  }

  // If backend returned unreachable, show clear 'no access' message and stop.
  if (obj && obj.status === 'unreachable'){
    const box = document.createElement('div'); box.className = 'result-item unreachable';
    const row = document.createElement('div'); row.className = 'result-row';

    const info = document.createElement('div'); info.className = 'result-info';
    const title = document.createElement('div'); title.className = 'result-user'; title.textContent = '🔴 Sem acesso';
    const sub = document.createElement('div'); sub.className = 'result-meta'; sub.textContent = 'Não foi possível acessar o equipamento através da URL cadastrada.';
    info.appendChild(title); info.appendChild(sub);

    // optionally include a short technical note if available (but do not reveal sensitive details)
    if (obj.message && typeof obj.message === 'string'){
      const tech = document.createElement('div'); tech.className = 'result-meta small text-muted'; tech.style.marginTop='8px'; tech.textContent = 'Detalhe técnico: ' + obj.message;
      box.appendChild(tech);
    }

    row.appendChild(info);
    box.appendChild(row);
    container.appendChild(box);
    return;
  }

  // If backend returned accessible (reachable and available), show a friendly note and continue rendering results
  if (obj && obj.status === 'accessible'){
    const box = document.createElement('div'); box.className = 'result-item available';
    const row = document.createElement('div'); row.className = 'result-row';
    const info = document.createElement('div'); info.className = 'result-info';
    const title = document.createElement('div'); title.className = 'result-user'; title.textContent = '🟢 Equipamento acessível e disponível';
    const sub = document.createElement('div'); sub.className = 'result-meta'; sub.textContent = 'O equipamento respondeu. Iniciando verificação de credenciais.';
    info.appendChild(title); info.appendChild(sub);
    row.appendChild(info);
    box.appendChild(row);
    container.appendChild(box);
    // Note: do not return here — continue to render results if present
  }

  const results = Array.isArray(obj.results) ? obj.results : (Array.isArray(obj) ? obj : null);
  if (!results){
    // fallback: show raw
    const pre = document.createElement('pre'); pre.className = 'result-snippet'; pre.textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2); container.appendChild(pre); return;
  }

  const list = document.createElement('div');
  // Pre-process results to avoid session-bleed mislabeling: group by normalized snippet and prefer explicit success markers
  const successKeywords = ['logout','dashboard','welcome','bem-vindo','success','logged in','sessão','painel','home','iniciado','sair'];
  const failureKeywords = ['invalid','incorrect','failed','error','senha incorreta','senha','login','usuário','usuario','senha inválida','credencial inválida','not found'];

  // compute normalized snippets and initial local success heuristic
  const processed = results.map(r => {
    const sn = escapeHtmlTags(r.snippet || '').toLowerCase().trim();
    const initial = analyzeResult(r);
    return Object.assign({}, r, { _snippetNorm: sn, _initialSuccess: initial, _localSuccess: initial });
  });

  // group by snippet
  const groups = {};
  for (const p of processed){
    const key = p._snippetNorm || '__empty__';
    groups[key] = groups[key] || [];
    groups[key].push(p);
  }
  // refine: if within a group some entries have explicit success keywords, mark only those as success
  for (const key of Object.keys(groups)){
    const arr = groups[key];
    const anySuccessKw = arr.some(r => successKeywords.some(kw => (r._snippetNorm || '').indexOf(kw) !== -1));
    if (anySuccessKw){
      for (const r of arr){
        r._localSuccess = successKeywords.some(kw => (r._snippetNorm || '').indexOf(kw) !== -1);
      }
    }
  }

  const toShow = (_showFull) ? processed : processed.slice(0, previewLimit);
  for (let i=0;i<toShow.length;i++){
    const r = toShow[i];
    const item = document.createElement('div'); item.className = 'result-item';
    const row = document.createElement('div'); row.className = 'result-row';

    const info = document.createElement('div'); info.className = 'result-info';
    const user = document.createElement('div'); user.className = 'result-user'; user.textContent = (r.username || r.user || '—');
    // show password in results as requested
    const pass = document.createElement('div'); pass.className = 'result-pass'; pass.textContent = r.password ? 'Senha: ' + r.password : '';
    info.appendChild(user); info.appendChild(pass);

    const meta = document.createElement('div'); meta.className = 'result-meta';
    const success = !!r._localSuccess;
    const badge = document.createElement('div'); badge.className = 'result-badge ' + (success ? 'badge-success' : 'badge-fail'); badge.textContent = success ? 'Sucesso' : 'Falha';
    meta.appendChild(badge);
    if (r.status) { const st = document.createElement('div'); st.className = 'result-meta'; st.style.marginLeft='8px'; st.textContent = 'Código: ' + r.status; meta.appendChild(st); }

    row.appendChild(info); row.appendChild(meta);
    item.appendChild(row);

    // descriptive text for lay users
    const desc = document.createElement('div'); desc.className = 'result-meta';
    if (success){ desc.textContent = 'Credencial válida — o sistema aceita esse par.'; } else { desc.textContent = 'Credencial inválida ou acesso negado.'; }
    item.appendChild(desc);

    // snippet toggle
    if (r.snippet){
      const snippetText = escapeHtmlTags(r.snippet).slice(0, 8000);
      const toggle = document.createElement('button'); toggle.type='button'; toggle.className='snippet-toggle'; toggle.textContent = 'Mostrar snippet';
      const pre = document.createElement('pre'); pre.className='result-snippet'; pre.textContent = snippetText; pre.style.display='none';
      toggle.onclick = ()=>{ if (pre.style.display==='none'){ pre.style.display='block'; toggle.textContent='Ocultar snippet'; } else { pre.style.display='none'; toggle.textContent='Mostrar snippet'; } };
      item.appendChild(toggle); item.appendChild(pre);
    }

    list.appendChild(item);
  }
  container.appendChild(list);
  if (!_showFull && results.length > previewLimit){
    const more = document.createElement('div'); more.className='result-meta'; more.textContent = `Mostrando ${previewLimit} de ${results.length} resultados. Use 'Mostrar completo' para ver todos.`; container.appendChild(more);
  }
}

function renderResultsPreview(){
  const resultsEl = document.getElementById('results');
  const toggleBtn = document.getElementById('resultsToggle');
  const downloadBtn = document.getElementById('resultsDownload');
  if (_fullResults == null) { resultsEl.innerHTML = ''; if (toggleBtn) toggleBtn.style.display='none'; if (downloadBtn) downloadBtn.style.display='none'; return; }

  // structured object: show friendly view
  if (typeof _fullResults === 'object' && (_fullResults.target || Array.isArray(_fullResults.results))){
    renderReadableResults(_fullResults, resultsEl, 5);
    if (toggleBtn) { toggleBtn.style.display = (_fullResults && Array.isArray(_fullResults.results) && _fullResults.results.length > 5) ? '' : 'none'; toggleBtn.innerHTML = _showFull ? ICONS.collapse + '<span class="visually-hidden">Mostrar menos</span>' : ICONS.expand + '<span class="visually-hidden">Mostrar completo</span>'; }
    if (downloadBtn) downloadBtn.style.display = _fullResults ? '' : 'none';
    return;
  }

  // else fallback to previous text behavior
  const asString = typeof _fullResults === 'string' ? _fullResults : JSON.stringify(_fullResults, null, 2);
  if (!_showFull && asString.length > RESULTS_PREVIEW_MAX){
    const txt = asString.slice(0, RESULTS_PREVIEW_MAX) + '\n\n...[preview truncado]...\nUse "Mostrar completo" ou "Baixar JSON" para ver tudo.';
    resultsEl.textContent = txt;
    if (toggleBtn) { toggleBtn.style.display = ''; toggleBtn.innerHTML = ICONS.expand + '<span class="visually-hidden">Mostrar completo</span>'; }
    if (downloadBtn) downloadBtn.style.display = '';
  } else {
    resultsEl.textContent = asString;
    if (toggleBtn) { toggleBtn.style.display = (asString.length > RESULTS_PREVIEW_MAX) ? '' : 'none'; toggleBtn.innerHTML = ICONS.collapse + '<span class="visually-hidden">Mostrar menos</span>'; }
    if (downloadBtn) downloadBtn.style.display = _fullResults ? '' : 'none';
  }
}

document.getElementById('runAll').onclick = async () => {
  const targetId = document.getElementById('selectTarget').value;
  const resultsEl = document.getElementById('results');
  if (!targetId) return alert('Escolha um alvo');
  resultsEl.textContent = 'Executando verificação...';
  _fullResults = null; _showFull = false; renderResultsPreview();
  try {
    const results = await api('/api/checks/run', 'POST', { targetId: Number(targetId) });
    _fullResults = results;
    _showFull = false;
    renderResultsPreview();
  } catch (e) {
    _fullResults = 'Erro ao executar verificação: ' + (e && e.message ? e.message : String(e));
    _showFull = true;
    renderResultsPreview();
  }
};

document.getElementById('viewChecks').onclick = async () => {
  const resultsEl = document.getElementById('results');
  resultsEl.textContent = 'Carregando histórico...';
  _fullResults = null; _showFull = false; renderResultsPreview();
  try {
    const checks = await api('/api/checks');
    _fullResults = checks;
    _showFull = false;
    renderResultsPreview();
  } catch (e) {
    _fullResults = 'Erro ao carregar histórico: ' + (e && e.message ? e.message : String(e));
    _showFull = true;
    renderResultsPreview();
  }
};

// results toolbar handlers
async function copyResultsToClipboard(){
  if (_fullResults == null) return;
  const asString = typeof _fullResults === 'string' ? _fullResults : JSON.stringify(_fullResults, null, 2);
  try {
    await navigator.clipboard.writeText(asString);
    const b = document.getElementById('resultsCopy');
    if (b){
      const defaultHTML = ICONS.clipboard + '<span class="visually-hidden">Copiar</span>';
      b.innerHTML = ICONS.check + '<span class="visually-hidden">Copiado</span>';
      setTimeout(()=>{ b.innerHTML = defaultHTML; },900);
    }
  }
  catch { alert('Falha ao copiar para a área de transferência'); }
}

function downloadResultsAsFile(){
  if (_fullResults == null) return;
  const asString = typeof _fullResults === 'string' ? _fullResults : JSON.stringify(_fullResults, null, 2);
  const blob = new Blob([asString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'discover-results.json'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function toggleFullResults(){
  _showFull = !_showFull; renderResultsPreview();
}

// wire toolbar buttons if present
function wireResultsToolbar(){
  const copyBtn = document.getElementById('resultsCopy');
  const downloadBtn = document.getElementById('resultsDownload');
  const toggleBtn = document.getElementById('resultsToggle');
  if (copyBtn) copyBtn.onclick = copyResultsToClipboard;
  if (downloadBtn) downloadBtn.onclick = downloadResultsAsFile;
  if (toggleBtn) toggleBtn.onclick = toggleFullResults;
}

// inicialização
loadCreds(); loadProfiles(); loadTargets();
wireResultsToolbar();

// small UI wiring: toggle password input visibility
const pwToggle = document.getElementById('toggleShowPassword');
if (pwToggle){
  pwToggle.addEventListener('click', ()=>{
    const inp = document.getElementById('password');
    if (!inp) return;
    if (inp.type === 'password'){ inp.type = 'text'; pwToggle.textContent = '🙈'; } else { inp.type = 'password'; pwToggle.textContent = '👁️'; }
  });
}
