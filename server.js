const express = require('express');
const path = require('path');
const http = require('http');
const https = require('https');
const axios = require('axios');
const cheerio = require('cheerio');
const crypto = require('crypto');
const db = require('./db');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function normalizeProfileRow(profile) {
  if (!profile) return null;
  return {
    id: profile.id,
    name: profile.name,
    protocol: profile.protocol,
    login_path: profile.login_path,
    method: profile.method,
    username_field: profile.username_field,
    password_field: profile.password_field,
    success_redirect: profile.success_redirect,
    logout_path: profile.logout_path || null,
    logout_method: (profile.logout_method || 'GET').toUpperCase(),
    created_at: profile.created_at
  };
}

function buildTargetLoginUrl(target, profile) {
  if (!target) return null;

  if (profile) {
    const protocol = (profile.protocol || 'http').toLowerCase();
    const host = target.host || (target.url ? new URL(target.url).hostname : '');
    const portValue = target.port || (target.url ? new URL(target.url).port : '');
    const loginPath = profile.login_path || '/';
    const defaultPort = protocol === 'https' ? 443 : 80;
    let portSegment = '';

    if (portValue && Number(portValue) !== defaultPort) {
      portSegment = `:${portValue}`;
    }

    return `${protocol}://${host}${portSegment}${loginPath.startsWith('/') ? loginPath : `/${loginPath}`}`;
  }

  return target.url || null;
}

function getProfileDataForTarget(target, callback) {
  if (!target || !target.profile_id) {
    return callback(null, null);
  }

  db.get('SELECT * FROM profiles WHERE id = ?', [target.profile_id], (err, profile) => {
    if (err) return callback(err, null);
    callback(null, normalizeProfileRow(profile));
  });
}

function getTargetUrlForDisplay(target) {
  if (!target) return '';
  if (target.url && !target.profile_id) return target.url;
  if (target.profile_id && target.host) {
    return `${target.host}${target.port ? `:${target.port}` : ''}`;
  }
  return target.url || '';
}

function parseLoginForm(bodyText, pageUrl) {
  const $ = cheerio.load(bodyText || '');
  const form = $('form').first();
  if (!form || !form.length) {
    return { actionUrl: pageUrl, method: 'GET', inputs: [] };
  }

  const method = String(form.attr('method') || 'GET').toUpperCase();
  const action = form.attr('action') || pageUrl;
  const inputs = [];

  form.find('input, textarea, select').each((_, el) => {
    const field = $(el);
    const name = field.attr('name');
    if (!name) return;

    inputs.push({
      name,
      value: field.attr('value') || '',
      type: (field.attr('type') || 'text').toLowerCase(),
      checked: field.attr('checked') !== undefined,
      disabled: field.attr('disabled') !== undefined
    });
  });

  return {
    actionUrl: new URL(action, pageUrl).href,
    method,
    inputs
  };
}

function buildProfileFormPayload(formInputs, profile, username, password) {
  const payload = {};

  for (const input of formInputs) {
    const name = input.name;
    if (!name) continue;
    if (['submit', 'button', 'reset'].includes((input.type || '').toLowerCase())) continue;
    if (input.type === 'checkbox' && !input.checked) continue;
    if (input.disabled) continue;

    if (name === profile.username_field) {
      payload[name] = username;
      continue;
    }
    if (name === profile.password_field) {
      payload[name] = password;
      continue;
    }

    payload[name] = input.value ?? '';
  }

  return payload;
}

async function performProfileLogout(profile, loginUrl, sessionJar) {
  if (!profile) {
    return { status: 'logout_inconclusive', success: false, message: 'Perfil ausente.' };
  }

  // If logout_path is not provided, do not attempt logout but mark as inconclusive
  if (!profile.logout_path) {
    return { status: 'logout_inconclusive', success: false, message: 'Perfil não possui caminho de logout configurado.' };
  }

  const method = (profile.logout_method || 'GET').toUpperCase();
  try {
    const logoutUrl = new URL(profile.logout_path, loginUrl).href;
    const client = wrapper(axios.create({ jar: sessionJar, withCredentials: true, proxy: false }));
    let response;

    if (method === 'POST') {
      const formData = new URLSearchParams({ save: 'Sair', 'submit-url': profile.login_path || '/' }).toString();
      response = await client.post(logoutUrl, formData, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, validateStatus: null, maxRedirects: 0, timeout: 10000, proxy: false });
    } else {
      response = await client.get(logoutUrl, { validateStatus: null, maxRedirects: 0, timeout: 10000, proxy: false });
    }

    const body = typeof response.data === 'string' ? response.data : JSON.stringify(response.data || '');
    const preview = safeBodyPreview(body, 300);
    const successText = /OK:\s*logout successfully!|logged out|logout success|logout successfully|sair com sucesso|logout realizado/i.test(body);

    if (successText) {
      return { status: 'logout_success', success: true, message: 'Logout realizado com sucesso.', preview };
    }

    return { status: 'logout_inconclusive', success: false, message: 'O logout foi solicitado, mas a resposta não confirmou saída.', preview };
  } catch (err) {
    const message = err && err.message ? err.message : 'Erro ao tentar logout do perfil.';
    return { status: 'logout_failed', success: false, message };
  }
}

async function runProfileLogin(target, profile, username, password) {
  const loginUrl = buildTargetLoginUrl(target, profile);
  if (!loginUrl) {
    return { status: 'inconclusive', success: false, reason: 'missing-login-url', message: 'URL de login do perfil não pôde ser montada.' };
  }

  const jar = new CookieJar();
  const client = wrapper(axios.create({ jar, withCredentials: true, proxy: false }));

  try {
    const initial = await client.get(loginUrl, { validateStatus: null, maxRedirects: 0, timeout: 10000, proxy: false });
    const bodyText = typeof initial.data === 'string' ? initial.data : JSON.stringify(initial.data || '');
    const location = (initial.headers && (initial.headers.location || initial.headers.Location)) || '';
    const pageInfo = parseLoginForm(bodyText, loginUrl);

    if (profile.method === 'BASIC') {
      const basicResult = await tryBasicAuth(loginUrl, username, password, jar);
      const rawText = typeof basicResult.rawBody === 'string' ? basicResult.rawBody : JSON.stringify(basicResult.rawBody || '');
      const thingLocation = (basicResult.headers && (basicResult.headers.location || basicResult.headers.Location)) || '';
      const successRedirect = profile.success_redirect || '/index';
      const success = /302|301/.test(String(basicResult.status)) && thingLocation && thingLocation.toLowerCase().includes(successRedirect.toLowerCase())
        || rawText.toLowerCase().includes(successRedirect.toLowerCase().replace(/\//g, ''))
        || /welcome|dashboard|logged in|success|login successful|index/i.test(rawText);

      const res = {
        status: success ? 'credential_found' : (/invalid|incorrect|failed|error/i.test(rawText) ? 'credential_invalid' : 'inconclusive'),
        success,
        reason: success ? 'profile-basic-success' : 'profile-basic-check',
        httpStatus: basicResult.status,
        location: thingLocation,
        inconclusive: !success && !/invalid|incorrect|failed|error/i.test(rawText),
        snippet: safeBodyPreview(rawText, 800),
        cookies: jar.getCookiesSync ? jar.getCookiesSync(loginUrl) : [],
        sessionJar: jar,
        isProfile: true
      };

      if (success) {
        res.logout = await performProfileLogout(profile, loginUrl, jar);
      }

      return res;
    }

    const actionUrl = pageInfo.actionUrl || loginUrl;
    const formPayload = buildProfileFormPayload(pageInfo.inputs, profile, username, password);
    const answer = await client.post(actionUrl, new URLSearchParams(formPayload).toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      validateStatus: null,
      maxRedirects: 0,
      timeout: 10000,
      proxy: false
    });

    const rawText = typeof answer.data === 'string' ? answer.data : JSON.stringify(answer.data || '');
    const redirectLocation = (answer.headers && (answer.headers.location || answer.headers.Location)) || location || '';
    const successRedirect = profile.success_redirect || '/index';
    const success = Boolean(
      redirectLocation && redirectLocation.toLowerCase().includes(successRedirect.toLowerCase())
    ) || /success|welcome|dashboard|logged in|index|home/i.test(rawText)
      && !/invalid|incorrect|failed|error|senha incorreta|credencial inválida|user name|password/i.test(rawText);

    const result = {
      status: success ? 'credential_found' : (/invalid|incorrect|failed|error|senha incorreta|credencial inválida|invalid username|invalid password/i.test(rawText) ? 'credential_invalid' : 'inconclusive'),
      success,
      reason: success ? 'profile-post-success' : 'profile-post-check',
      httpStatus: answer.status,
      location: redirectLocation,
      inconclusive: !success && !/invalid|incorrect|failed|error|senha incorreta|credencial inválida|invalid username|invalid password/i.test(rawText),
      snippet: safeBodyPreview(rawText, 800),
      cookies: jar.getCookiesSync ? jar.getCookiesSync(loginUrl) : [],
      sessionJar: jar,
      isProfile: true
    };

    if (success) {
      result.logout = await performProfileLogout(profile, loginUrl, jar);
    }

    return result;
  } catch (err) {
    const message = err && err.message ? err.message : 'Erro ao testar perfil.';
    return {
      status: 'unreachable',
      success: false,
      reason: 'profile-request-error',
      message,
      httpStatus: null,
      inconclusive: true,
      snippet: message,
      isProfile: true
    };
  }
}

// --- CRUD Credenciais ---
app.get('/api/credentials', (req, res) => {
  db.all('SELECT * FROM credentials', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/credentials', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'username e password obrigatórios' });
  db.run('INSERT INTO credentials (username, password) VALUES (?, ?)', [username, password], function(err){
    if (err) return res.status(500).json({ error: err.message });
    res.json({ id: this.lastID, username, password });
  });
});

app.delete('/api/credentials/:id', (req, res) => {
  db.run('DELETE FROM credentials WHERE id = ?', [req.params.id], function(err){
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// --- CRUD Profiles ---
app.get('/api/profiles', (req, res) => {
  db.all('SELECT * FROM profiles ORDER BY name ASC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows.map(normalizeProfileRow));
  });
});

app.post('/api/profiles', (req, res) => {
  const profile = req.body || {};
  const name = String(profile.name || '').trim();
  const protocol = String(profile.protocol || '').trim().toLowerCase();
  const loginPath = String(profile.login_path || '').trim();
  const method = String(profile.method || '').trim().toUpperCase();
  const usernameField = String(profile.username_field || '').trim();
  const passwordField = String(profile.password_field || '').trim();
  const successRedirect = String(profile.success_redirect || '').trim();
  const logoutPath = profile.logout_path !== undefined && profile.logout_path !== null ? String(profile.logout_path || '').trim() : null;
  const logoutMethod = String(profile.logout_method || 'GET').trim().toUpperCase();

  if (!name) return res.status(400).json({ error: 'Nome do perfil é obrigatório.' });
  if (!['http', 'https'].includes(protocol)) return res.status(400).json({ error: 'Protocolo deve ser http ou https.' });
  if (!loginPath || !loginPath.startsWith('/')) return res.status(400).json({ error: 'Caminho de login deve começar com /.' });
  if (!['POST', 'BASIC'].includes(method)) return res.status(400).json({ error: 'Método deve ser POST ou BASIC.' });
  if (!usernameField) return res.status(400).json({ error: 'Campo do usuário é obrigatório.' });
  if (!passwordField) return res.status(400).json({ error: 'Campo da senha é obrigatório.' });
  if (!successRedirect || !successRedirect.startsWith('/')) return res.status(400).json({ error: 'Caminho de sucesso deve começar com /.' });
  if (logoutPath && !logoutPath.startsWith('/')) return res.status(400).json({ error: 'Caminho de logout deve começar com / se informado.' });
  if (!['GET', 'POST'].includes(logoutMethod)) return res.status(400).json({ error: 'logout_method deve ser GET ou POST.' });

  db.run(
    'INSERT INTO profiles (name, protocol, login_path, method, username_field, password_field, success_redirect, logout_path, logout_method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [name, protocol, loginPath, method, usernameField, passwordField, successRedirect, logoutPath, logoutMethod],
    function (err) {
      if (err) {
        if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
          return res.status(409).json({ error: 'Já existe um perfil com esse nome.' });
        }
        return res.status(500).json({ error: err.message });
      }

      db.get('SELECT * FROM profiles WHERE id = ?', [this.lastID], (profileErr, row) => {
        if (profileErr) return res.status(500).json({ error: profileErr.message });
        res.status(201).json(normalizeProfileRow(row));
      });
    }
  );
});

app.delete('/api/profiles/:id', (req, res) => {
  db.get('SELECT COUNT(*) as count FROM targets WHERE profile_id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (row && row.count > 0) {
      return res.status(400).json({ error: 'Não é permitido remover um perfil que esteja vinculado a algum alvo.' });
    }

    db.run('DELETE FROM profiles WHERE id = ?', [req.params.id], function (deleteErr) {
      if (deleteErr) return res.status(500).json({ error: deleteErr.message });
      res.json({ deleted: this.changes });
    });
  });
});

// --- CRUD Targets ---
app.get('/api/targets', (req, res) => {
  db.all(`SELECT t.*, p.name AS profile_name, p.protocol, p.login_path, p.method, p.username_field, p.password_field, p.success_redirect, p.logout_path
          FROM targets t
          LEFT JOIN profiles p ON p.id = t.profile_id
          ORDER BY t.id ASC`, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });

    const mapped = rows.map((row) => {
      const profile = row.profile_id ? normalizeProfileRow({
        id: row.profile_id,
        name: row.profile_name,
        protocol: row.protocol,
        login_path: row.login_path,
        method: row.method,
        username_field: row.username_field,
        password_field: row.password_field,
        success_redirect: row.success_redirect,
        logout_path: row.logout_path
      }) : null;

      return {
        id: row.id,
        url: row.url || buildTargetLoginUrl({ host: row.host, port: row.port, url: row.url }, profile),
        host: row.host,
        port: row.port,
        profile_id: row.profile_id,
        profile: profile,
        profile_name: row.profile_name || null,
        created_at: row.created_at
      };
    });

    res.json(mapped);
  });
});

app.post('/api/targets', (req, res) => {
  const { url, host, port, profileId } = req.body || {};

  if (profileId) {
    const normalizedHost = String(host || '').trim();
    const profileIdNumber = Number(profileId);

    if (!normalizedHost) return res.status(400).json({ error: 'Host ou IP do alvo é obrigatório quando houver perfil.' });
    if (!Number.isInteger(profileIdNumber) || profileIdNumber <= 0) return res.status(400).json({ error: 'profileId inválido.' });
    if (port !== undefined && port !== null && port !== '') {
      const portNumber = Number(port);
      if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
        return res.status(400).json({ error: 'Porta deve estar entre 1 e 65535.' });
      }
    }

    db.get('SELECT * FROM profiles WHERE id = ?', [profileIdNumber], (err, profile) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!profile) return res.status(404).json({ error: 'Perfil não encontrado.' });

      const finalUrl = buildTargetLoginUrl({ host: normalizedHost, port: port !== undefined && port !== null && port !== '' ? Number(port) : null }, profile);
      db.run('INSERT INTO targets (url, host, port, profile_id) VALUES (?, ?, ?, ?)', [finalUrl, normalizedHost, port !== undefined && port !== null && port !== '' ? Number(port) : null, profileIdNumber], function(insertErr) {
        if (insertErr) return res.status(500).json({ error: insertErr.message });
        res.status(201).json({ id: this.lastID, url: finalUrl, host: normalizedHost, port: port !== undefined && port !== null && port !== '' ? Number(port) : null, profile_id: profileIdNumber, profile: normalizeProfileRow(profile) });
      });
    });
    return;
  }

  if (!url) return res.status(400).json({ error: 'url obrigatória' });
  db.run('INSERT INTO targets (url, host, port, profile_id) VALUES (?, NULL, NULL, NULL)', [url], function(err){
    if (err) return res.status(500).json({ error: err.message });
    res.status(201).json({ id: this.lastID, url });
  });
});

app.delete('/api/targets/:id', (req, res) => {
  db.run('DELETE FROM targets WHERE id = ?', [req.params.id], function(err){
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// --- Checks e lógica de detecção automática ---
async function tryBasicAuth(url, username, password, jar) {
  try {
    const usedJar = jar || new CookieJar();
    const client = wrapper(axios.create({ jar: usedJar, withCredentials: true }));
    const res = await client.get(url, {
      auth: { username, password },
      maxRedirects: 0,
      validateStatus: null
    });
    // Return full response body (rawBody) and jar so caller can follow-up using the same session.
    return { success: null, status: res.status, rawBody: res.data, headers: res.headers, jar: usedJar };
  } catch (err) {
    return { success: false, status: err.response ? err.response.status : null, rawBody: err.response ? err.response.data : String(err.message), headers: err.response ? err.response.headers : {}, jar: jar };
  }
}

function encodePostTableValue(value) {
  return String(value ?? '')
    .replace(/%20/g, '+')
    .replace(/!/g, '%21')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/~/g, '%7E');
}

function safeBodyPreview(rawData, limit = 300) {
  const value = typeof rawData === 'string' ? rawData : (rawData === undefined || rawData === null ? '' : JSON.stringify(rawData));
  return String(value).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function getProxyEnvironmentSummary() {
  return {
    HTTP_PROXY: process.env.HTTP_PROXY || null,
    HTTPS_PROXY: process.env.HTTPS_PROXY || null,
    ALL_PROXY: process.env.ALL_PROXY || null,
    NO_PROXY: process.env.NO_PROXY || null,
    http_proxy: process.env.http_proxy || null,
    https_proxy: process.env.https_proxy || null,
    all_proxy: process.env.all_proxy || null,
    no_proxy: process.env.no_proxy || null
  };
}

function computePostSecurityFlag(fields) {
  let inputVal = '';

  for (const field of fields) {
    const name = field.name;
    if (!name || name === 'postSecurityFlag' || name === 'csrftoken') continue;
    if (field.disabled === true) continue;

    const type = String(field.type || 'text').toLowerCase();
    const isSubmitButton = type === 'submit' || type === 'reset' || type === 'button';

    if (isSubmitButton && field.isClick !== true) continue;
    if ((type === 'radio' || type === 'checkbox') && !field.checked) continue;
    if ((type === 'select-one' || type === 'select-multiple') && field.value === '') continue;

    const encodedName = name.replace(/\[/g, '%5B').replace(/\]/g, '%5D');
    const encodedValue = encodeURIComponent(String(field.value ?? ''));
    const normalizedValue = encodedValue
      .replace(/!/g, '%21')
      .replace(/'/g, '%27')
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/~/g, '%7E')
      .replace(/%20/g, '+');

    inputVal += encodedName + '=' + normalizedValue + '&';
  }

  let csum = 0;
  let i = 0;
  while (i < inputVal.length) {
    if ((i + 4) > inputVal.length) {
      if (i < inputVal.length) csum += (inputVal.charCodeAt(i) << 24);
      if ((i + 1) < inputVal.length) csum += (inputVal.charCodeAt(i + 1) << 16);
      if ((i + 2) < inputVal.length) csum += (inputVal.charCodeAt(i + 2) << 8);
      break;
    }

    csum += (inputVal.charCodeAt(i) << 24) + (inputVal.charCodeAt(i + 1) << 16) + (inputVal.charCodeAt(i + 2) << 8) + inputVal.charCodeAt(i + 3);
    i += 4;
  }

  csum = (csum & 0xffff) + (csum >> 16);
  csum = csum & 0xffff;
  csum = (~csum) & 0xffff;
  return csum;
}

async function tryFormLogin(pageUrl, formFields, username, password, jar) {
  try {
    const actionUrl = new URL(formFields.action || pageUrl, pageUrl).href;
    const orderedFields = [];

    for (const field of formFields.inputs || []) {
      const name = field.name;
      if (!name) continue;

      const cloned = { ...field };
      if (name === 'username') cloned.value = username;
      else if (name === 'password') cloned.value = password;
      else if (name === 'save') cloned.value = cloned.value || 'Login';
      else if (name === 'postSecurityFlag') cloned.value = '';
      else if (name === 'challenge') cloned.value = cloned.value || '';
      if (name === 'save') cloned.isClick = true;

      orderedFields.push(cloned);
    }

    const postSecurityFlag = computePostSecurityFlag(orderedFields);
    const formData = {};
    for (const field of orderedFields) {
      formData[field.name] = field.value ?? '';
    }
    formData.postSecurityFlag = String(postSecurityFlag);

    const usedJar = jar || new CookieJar();
    const client = wrapper(axios.create({ jar: usedJar, withCredentials: true }));
    const res = await client.post(actionUrl, new URLSearchParams(formData).toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      maxRedirects: 0,
      validateStatus: null
    });

    return {
      success: null,
      status: res.status,
      rawBody: res.data,
      headers: res.headers,
      jar: usedJar,
      cookies: usedJar && usedJar.getCookies ? (usedJar.getCookiesSync ? usedJar.getCookiesSync(actionUrl) : []) : []
    };
  } catch (err) {
    return {
      success: false,
      status: err.response ? err.response.status : null,
      rawBody: err.response ? err.response.data : String(err.message),
      headers: err.response ? err.response.headers : {},
      jar: jar,
      cookies: []
    };
  }
}

// helper: Dice's coefficient over character bigrams for quick similarity check
function bigramDice(a, b){
  if (!a || !b) return 0;
  const bigrams = s => {
    const arr = [];
    for (let i=0;i<s.length-1;i++){ arr.push(s.slice(i,i+2)); }
    return arr;
  };
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.length === 0 || B.length === 0) return 0;
  const map = new Map();
  for (const x of A){ map.set(x, (map.get(x)||0)+1); }
  let intersect = 0;
  for (const y of B){ const c = map.get(y)||0; if (c>0){ intersect++; map.set(y, c-1); } }
  return (2.0*intersect) / (A.length + B.length);
}

// Extract a relevant snippet and compute a normalized hash/size for comparison
function extractSnippetMeta(rawData, headers){
  const contentType = (headers && (headers['content-type'] || headers['Content-Type'])) || '';
  // Normalize rawData into a string in a safe way; if it's an object assume JSON and stringify
  let dataStr = '';
  if (rawData === undefined || rawData === null) dataStr = '';
  else if (typeof rawData === 'string') dataStr = rawData;
  else {
    try { dataStr = JSON.stringify(rawData); } catch (e) { dataStr = String(rawData); }
  }

  let snippet = '';
  try {
    if (contentType.includes('application/json')){
      // For JSON responses, keep a serialized representation for debugging/audit
      snippet = dataStr.slice(0, 2000);
    } else if (contentType.includes('text/html')){
      const $ = cheerio.load(dataStr);
      const body = $('body').first();
      const bodyHtml = (body && body.length) ? (body.html() || body.text()) : $.root().text();
      snippet = String(bodyHtml).slice(0, 2000);
    } else {
      // fallback: raw string (could be JSON string or plain text)
      snippet = dataStr.slice(0, 2000);
    }
  } catch (e){ snippet = dataStr.slice(0,2000); }

  let normalized = String(snippet || '').replace(/<[^>]*>/g, '').replace(/\s+/g,' ').trim().toLowerCase();
  try { normalized = normalized.normalize('NFD').replace(/\p{M}/gu, ''); } catch (e) { /* ignore if normalize not supported */ }
  const hash = crypto.createHash('sha256').update(normalized).digest('hex');
  const size = Buffer.byteLength(dataStr, 'utf8');
  return { snippet, normalized, hash, size };
}

async function checkTargetAccessibility(targetUrl) {
  const parsed = new URL(targetUrl);
  const requestUrl = `${parsed.protocol}//${parsed.hostname}${parsed.port ? ':' + parsed.port : ''}${parsed.pathname || '/'}`;
  const proxyInfo = getProxyEnvironmentSummary();
  const baseLog = {
    targetUrl,
    url: requestUrl,
    protocol: parsed.protocol,
    host: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? '443' : '80'),
    proxy: proxyInfo
  };

  try {
    const client = parsed.protocol === 'https:' ? https : http;
    const response = await new Promise((resolve, reject) => {
      const req = client.request({
        protocol: parsed.protocol,
        host: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname || '/',
        method: 'GET',
        timeout: 10000,
        headers: { 'User-Agent': 'Mozilla/5.0 VerificadorCredenciais/1.0' }
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            httpStatus: res.statusCode || null,
            headers: res.headers || {},
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      });

      req.on('timeout', () => req.destroy(new Error('Request timeout')));
      req.on('error', reject);
      req.end();
    });

    const contentType = response.headers['content-type'] || '';
    const location = response.headers.location || response.headers.Location || '';
    const bodyPreview = safeBodyPreview(response.body, 300);

    console.log('[accessibility]', {
      ...baseLog,
      httpStatus: response.httpStatus,
      location,
      contentType,
      bodyPreview,
      method: 'native-http'
    });

    return {
      status: 'accessible',
      success: false,
      httpStatus: response.httpStatus,
      location,
      contentType,
      bodyPreview,
      message: 'Equipamento acessível.'
    };
  } catch (err) {
    const originalMessage = err && err.message ? err.message : String(err);
    const code = err && err.code ? err.code : null;
    const cause = err && err.cause ? err.cause : null;
    const isProtocolIssue = code === 'HPE_INVALID_CONSTANT' || /Expected HTTP\/, RTSP\/ or ICE\//i.test(originalMessage) || /Received HTTP\/0\.9 when not allowed/i.test(originalMessage);

    console.log('[accessibility]', {
      ...baseLog,
      error: originalMessage,
      code,
      cause,
      method: 'native-http',
      reason: isProtocolIssue ? 'invalid-http-response' : 'diagnostic-fallback'
    });

    if (isProtocolIssue) {
      return {
        status: 'protocol_invalid',
        success: false,
        httpStatus: null,
        reason: 'invalid-http-response',
        message: 'Conexão TCP estabelecida, mas a resposta não segue o padrão HTTP válido do equipamento. Diagnóstico: resposta protocol error (HTML bruto / HTTP/0.9).'
      };
    }

    try {
      const axiosRes = await axios.get(targetUrl, { validateStatus: null, timeout: 10000, maxRedirects: 0, proxy: false });
      const bodyPreview = safeBodyPreview(axiosRes.data, 300);
      console.log('[accessibility][axios-fallback]', {
        ...baseLog,
        httpStatus: axiosRes.status,
        contentType: axiosRes.headers && (axiosRes.headers['content-type'] || axiosRes.headers['Content-Type']),
        bodyPreview,
        method: 'axios-fallback',
        proxyDisabled: true
      });

      return {
        status: 'accessible',
        success: false,
        httpStatus: axiosRes.status,
        location: axiosRes.headers && (axiosRes.headers.location || axiosRes.headers.Location) ? (axiosRes.headers.location || axiosRes.headers.Location) : '',
        contentType: axiosRes.headers && (axiosRes.headers['content-type'] || axiosRes.headers['Content-Type']) || '',
        bodyPreview,
        message: 'Equipamento acessível, mas com resposta incompatível com o parser HTTP do Node.'
      };
    } catch (axiosErr) {
      const axiosMessage = axiosErr && axiosErr.message ? axiosErr.message : String(axiosErr);
      const axiosCode = axiosErr && axiosErr.code ? axiosErr.code : null;
      const axiosCause = axiosErr && axiosErr.cause ? axiosErr.cause : null;
      console.log('[accessibility][axios-fallback]', {
        ...baseLog,
        error: axiosMessage,
        code: axiosCode,
        cause: axiosCause,
        method: 'axios-fallback',
        reason: 'connectivity-or-parser-failure',
        proxyDisabled: true
      });

      if (axiosCode === 'ECONNREFUSED' || axiosCode === 'ECONNRESET' || axiosCode === 'ENOTFOUND' || axiosCode === 'EHOSTUNREACH' || axiosCode === 'ECONNABORTED') {
        return { status: 'unreachable', success: false, httpStatus: null, reason: 'connection-error', message: axiosMessage };
      }

      if (axiosCode === 'HPE_INVALID_CONSTANT' || /Expected HTTP\/, RTSP\/ or ICE\//i.test(axiosMessage) || /Received HTTP\/0\.9 when not allowed/i.test(axiosMessage)) {
        return {
          status: 'protocol_invalid',
          success: false,
          httpStatus: null,
          reason: 'invalid-http-response',
          message: 'Conexão TCP foi estabelecida, mas a resposta não é um HTTP válido conforme o parser do Node.'
        };
      }

      return {
        status: 'inconclusive',
        success: false,
        httpStatus: null,
        reason: 'parser-or-transport-error',
        message: `Diagnóstico inconclusivo: ${axiosMessage}`
      };
    }
  }
}

async function checkAuthentication(targetUrl) {
  // Legacy: keep function but do not use /status.asp by default.
  // This implementation now delegates to checkLoginPageAuthentication to avoid requiring /status.asp.
  return await checkLoginPageAuthentication(targetUrl);
}

async function checkLoginPageAuthentication(targetUrl) {
  // Perform a GET to the configured target URL (typically /admin/login.asp)
  try {
    const parsed = new URL(targetUrl);
    const jar = new CookieJar();
    const client = wrapper(axios.create({ jar, withCredentials: true, proxy: false }));
    const res = await client.get(targetUrl, { validateStatus: null, maxRedirects: 0, timeout: 10000, proxy: false });

    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
    const contentType = (res.headers && (res.headers['content-type'] || res.headers['Content-Type'])) || '';
    const location = (res.headers && (res.headers.location || res.headers.Location)) || '';
    const preview = safeBodyPreview(body, 300);

    console.log('[checkAuthentication]', {
      url: targetUrl,
      httpStatus: res.status,
      location,
      contentType,
      bodyPreview: preview,
      method: 'GET'
    });

    const normalizedText = String(body || '');
    // Known message indicating already authenticated when trying to interact with login flow
    if (/ERROR:\s*you have logined! please logout at first and then login!/i.test(normalizedText)) {
      return {
        status: 'already_authenticated',
        success: false,
        httpStatus: res.status,
        reason: 'already-authenticated-message',
        message: 'O equipamento já possui uma sessão administrativa ativa. A verificação de credenciais não foi iniciada.'
      };
    }

    // If the page appears to be the login form page, assume not authenticated
    const hasLoginFormSignals = /name\s*=\s*["']?username["']?/i.test(normalizedText) && /name\s*=\s*["']?password["']?/i.test(normalizedText) && /boaform\/admin\/formlogin|admin\/login\.asp/i.test(normalizedText);
    if (hasLoginFormSignals) {
      return {
        status: 'not_authenticated',
        success: false,
        httpStatus: res.status,
        reason: 'login-page-detected',
        message: 'Sessão não autenticada.'
      };
    }

    // If the response is a redirect to login or root, treat as not authenticated
    if (res.status >= 300 && res.status < 400 && location) {
      return {
        status: 'not_authenticated',
        success: false,
        httpStatus: res.status,
        reason: 'redirect-to-login',
        message: 'Sessão não autenticada.'
      };
    }

    // Otherwise inconclusive — do not assume authenticated
    return {
      status: 'inconclusive',
      success: false,
      httpStatus: res.status,
      reason: 'page-indeterminate',
      message: 'Resposta da página de login não permitiu determinar o estado da sessão.'
    };
  } catch (err) {
    const message = err && err.message ? err.message : 'Equipamento inacessível.';
    const code = err && err.code ? err.code : null;
    console.log('[checkAuthentication]', {
      url: targetUrl,
      error: message,
      code,
      reason: 'connection-error',
      method: 'GET'
    });
    // Distinguish connection failures from protocol-invalid, but checkTargetAccessibility already handles protocol diagnostics.
    return {
      status: 'unreachable',
      success: false,
      httpStatus: null,
      reason: 'connection-error',
      message
    };
  }
}

// Logout implementation: uses the same sessionJar from a successful login attempt
async function logoutSession(targetUrl, sessionJar) {
  try {
    const parsed = new URL(targetUrl);
    const actionUrl = new URL('/boaform/admin/formLogout', parsed.origin).href;
    const client = wrapper(axios.create({ jar: sessionJar, withCredentials: true, proxy: false }));

    const formData = new URLSearchParams({ save: 'Sair', 'submit-url': '/admin/login.asp' }).toString();
    const res = await client.post(actionUrl, formData, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      maxRedirects: 0,
      validateStatus: null
    });

    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
    const bodyPreview = safeBodyPreview(body, 300);
    const logoutOk = /OK:\s*logout successfully!/i.test(body);

    console.log('[logoutSession]', { actionUrl, httpStatus: res.status, bodyPreview, logoutOk });

    // Confirmation: GET /admin/login.asp using the same session
    const loginUrl = new URL('/admin/login.asp', parsed.origin).href;
    try {
      const confirmRes = await client.get(loginUrl, { validateStatus: null, maxRedirects: 0 });
      const confirmBody = typeof confirmRes.data === 'string' ? confirmRes.data : JSON.stringify(confirmRes.data || '');
      const confirmPreview = safeBodyPreview(confirmBody, 300);
      const hasLoginForm = /name\s*=\s*["']?username["']?/i.test(confirmBody) && /name\s*=\s*["']?password["']?/i.test(confirmBody);

      console.log('[logoutSession][confirm]', { loginUrl, httpStatus: confirmRes.status, bodyPreview: confirmPreview, hasLoginForm });

      if (logoutOk && hasLoginForm) {
        return { status: 'logout_success', success: true, message: 'Logout realizado e confirmado com sucesso.' };
      }
      if (logoutOk && !hasLoginForm) {
        return { status: 'logout_inconclusive', success: false, message: 'Logout retornou OK, porém não foi possível confirmar retorno à página de login.' };
      }

      // If logout response didn't contain expected OK message, but confirmation shows login page, still consider success
      if (!logoutOk && hasLoginForm) {
        return { status: 'logout_success', success: true, message: 'Sessão parece ter sido encerrada (confirmado pela página de login), apesar da resposta de logout não conter texto esperado.' };
      }

      return { status: 'logout_failed', success: false, message: 'Não foi possível confirmar logout. Resposta de confirmação: ' + confirmPreview };
    } catch (confirmErr) {
      console.log('[logoutSession][confirm] error', confirmErr && confirmErr.message ? confirmErr.message : confirmErr);
      if (logoutOk) {
        return { status: 'logout_inconclusive', success: false, message: 'Logout retornou OK, mas falha ao confirmar via GET /admin/login.asp.' };
      }
      return { status: 'logout_failed', success: false, message: logoutOk ? 'Logout OK mas confirmação falhou' : (confirmErr && confirmErr.message ? confirmErr.message : 'Erro de confirmação') };
    }
  } catch (err) {
    console.log('[logoutSession] error', { targetUrl, error: err && err.message ? err.message : err, code: err && err.code ? err.code : null });
    return { status: 'logout_failed', success: false, message: err && err.message ? err.message : 'Erro desconhecido durante logout' };
  }
}

async function detectAndTest(url, username, password, sessionJar) {
  try {
    const usedJar = sessionJar || new CookieJar();
    const client = wrapper(axios.create({ jar: usedJar, withCredentials: true, proxy: false }));
    const initial = await client.get(url, { validateStatus: null, maxRedirects: 0, proxy: false });

    const contentType = (initial.headers && (initial.headers['content-type'] || initial.headers['Content-Type'])) || '';
    const bodyText = typeof initial.data === 'string' ? initial.data : (initial.data ? JSON.stringify(initial.data) : '');
    const formFields = [];
    let formAction = url;

    if (contentType.includes('text/html') && bodyText) {
      const $ = cheerio.load(bodyText);
      const form = $('form').has('input[type=password]').first();
      if (form && form.length) {
        formAction = form.attr('action') || form.attr('formAction') || url;
        form.find('input, textarea, select').each((_, el) => {
          const field = $(el);
          const name = field.attr('name');
          if (!name) return;
          formFields.push({
            name,
            value: field.attr('value') || '',
            type: (field.attr('type') || 'text').toLowerCase()
          });
        });
      }
    }

    let outcome = null;
    const www = initial.headers['www-authenticate'] || initial.headers['WWW-Authenticate'] || '';

    if (/basic/i.test(www)) {
      outcome = await tryBasicAuth(url, username, password, usedJar);
    } else if (formFields.length) {
      outcome = await tryFormLogin(url, { action: formAction, inputs: formFields }, username, password, usedJar);
    } else {
      outcome = { success: false, status: initial.status, rawBody: initial.data, headers: initial.headers, jar: usedJar, cookies: [] };
    }

    const rawText = typeof outcome.rawBody === 'string' ? outcome.rawBody : (outcome.rawBody ? JSON.stringify(outcome.rawBody) : '');
    const httpStatus = Number.isInteger(outcome.status) ? outcome.status : initial.status;
    const location = (outcome.headers && (outcome.headers.location || outcome.headers.Location)) || '';
    const outcomeMeta = extractSnippetMeta(rawText || '', outcome.headers || {});

    let resultStatus = 'inconclusive';
    let success = false;
    let reason = 'unknown';
    let inconclusive = false;

    if (/ERROR:\s*you have logined! please logout at first and then login!/i.test(rawText)) {
      resultStatus = 'already_authenticated';
      success = false;
      reason = 'already-authenticated';
    } else if ((httpStatus === 301 || httpStatus === 302) && location) {
      const normalizedLocation = String(location).trim().toLowerCase();
      if (normalizedLocation === '/' || normalizedLocation.includes('/index') || normalizedLocation.includes('/home')) {
        resultStatus = 'credential_found';
        success = true;
        reason = 'http-redirect-success';
      } else {
        resultStatus = 'inconclusive';
        reason = 'http-redirect-other';
        inconclusive = true;
      }
    } else if (/ERROR:\s*invalid username!/i.test(rawText)) {
      resultStatus = 'credential_invalid';
      reason = 'invalid-username';
    } else if (/ERROR:\s*invalid password!/i.test(rawText)) {
      resultStatus = 'credential_invalid';
      reason = 'invalid-password';
    } else if (/ERROR:/i.test(rawText)) {
      resultStatus = 'credential_invalid';
      reason = 'error-known';
    } else {
      resultStatus = 'inconclusive';
      reason = 'inconclusive';
      inconclusive = true;
    }

    outcome.status = resultStatus;
    outcome.httpStatus = httpStatus;
    outcome.success = success;
    outcome.reason = reason;
    outcome.inconclusive = !!inconclusive;
    outcome.snippet = outcomeMeta.snippet;
    outcome.hash = outcomeMeta.hash;
    outcome.size = outcomeMeta.size;
    outcome.location = location;
    outcome.cookies = outcome.cookies || [];
    // expose the CookieJar used for this attempt so callers can perform logout with same session
    outcome.sessionJar = usedJar;

    try {
      console.log('[detectAndTest] attempt:', {
        url,
        username,
        httpStatus,
        location,
        reason: outcome.reason,
        resultStatus: outcome.status,
        success: outcome.success,
        inconclusive: outcome.inconclusive,
        contentType,
        bodyPreview: safeBodyPreview(rawText || '', 300)
      });
    } catch (e) {
      console.log('[detectAndTest] attempt: (unable to stringify debug info)');
    }

    return outcome;
  } catch (err) {
    return { success: false, status: 'inconclusive', httpStatus: null, inconclusive: true, snippet: err.message, reason: 'exception' };
  }
}

app.post('/api/checks/run', async (req, res) => {
  const { targetId, credentialIds } = req.body;
  if (!targetId) return res.status(400).json({ error: 'targetId obrigatório' });

  db.get('SELECT t.*, p.* FROM targets t LEFT JOIN profiles p ON p.id = t.profile_id WHERE t.id = ?', [targetId], async (err, target) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!target) return res.status(404).json({ error: 'target não encontrado' });

    const profile = target.profile_id ? normalizeProfileRow(target) : null;
    const targetUrlToTest = buildTargetLoginUrl({ host: target.host, port: target.port, url: target.url }, profile) || target.url;

    let credentials = [];
    if (Array.isArray(credentialIds) && credentialIds.length) {
      const placeholders = credentialIds.map(() => '?').join(',');
      db.all(`SELECT * FROM credentials WHERE id IN (${placeholders})`, credentialIds, (err2, rows) => {
        if (err2) return res.status(500).json({ error: err2.message });
        credentials = rows;
        runTestsSequentially();
      });
    } else {
      db.all('SELECT * FROM credentials', (err3, rows) => {
        if (err3) return res.status(500).json({ error: err3.message });
        credentials = rows;
        runTestsSequentially();
      });
    }

    async function runTestsSequentially() {
      const results = [];

      const accessibility = await checkTargetAccessibility(targetUrlToTest);
      if (accessibility.status === 'unreachable') {
        return res.json({ status: 'unreachable', success: false, message: accessibility.message || 'Equipamento inacessível.' });
      }
      if (accessibility.status === 'protocol_invalid') {
        return res.json({ status: 'protocol_invalid', success: false, message: accessibility.message || 'Conexão TCP estabelecida, mas a resposta não é HTTP válido.' });
      }
      if (accessibility.status === 'inconclusive') {
        return res.json({ status: 'inconclusive', success: false, message: accessibility.message || 'Diagnóstico de acessibilidade inconclusivo.' });
      }

      if (profile) {
        const authCheck = await runProfileLogin({ host: target.host, port: target.port, url: targetUrlToTest }, profile, credentials[0]?.username || '', credentials[0]?.password || '');
        if (!credentials.length) {
          return res.json({ status: 'no_credentials', success: false, message: 'Não há credenciais cadastradas para testar.' });
        }

        for (const cred of credentials) {
          const outcome = await runProfileLogin({ host: target.host, port: target.port, url: targetUrlToTest }, profile, cred.username, cred.password);
          const messageObj = {
            status: outcome.status,
            reason: outcome.reason || '',
            snippet: outcome.snippet || '',
            cookies: outcome.cookies || [],
            inconclusive: !!outcome.inconclusive,
            logout: outcome.logout || null
          };

          db.run('INSERT INTO checks (target_id, username, password, success, status_code, message) VALUES (?, ?, ?, ?, ?, ?)',
            [targetId, cred.username, cred.password, outcome.success ? 1 : 0, outcome.httpStatus || outcome.status || null, JSON.stringify(messageObj)], function(err4) {
              if (err4) console.error('DB insert error', err4);
            });

          results.push({
            username: cred.username,
            password: cred.password,
            status: outcome.status,
            success: outcome.success,
            reason: outcome.reason,
            inconclusive: !!outcome.inconclusive,
            httpStatus: outcome.httpStatus || null,
            location: outcome.location || null,
            logout: outcome.logout || null
          });

          if (outcome.status === 'credential_found') {
            return res.json({ target: targetUrlToTest, status: outcome.status, success: true, username: cred.username, results, logout: outcome.logout || null });
          }

          if (outcome.status === 'credential_invalid') continue;
          if (outcome.status === 'inconclusive') continue;
        }

        return res.json({ target: targetUrlToTest, status: 'no_valid_credential', success: false, results });
      }

      const authState = await checkAuthentication(targetUrlToTest);
      if (authState.status === 'unreachable') {
        return res.json({ status: 'unreachable', success: false, message: authState.message || 'Equipamento inacessível.' });
      }
      if (authState.status === 'already_authenticated') {
        return res.json({ status: 'already_authenticated', success: false, message: authState.message || 'O equipamento já possui uma sessão administrativa ativa. A verificação de credenciais não foi iniciada.' });
      }
      if (authState.status === 'inconclusive') {
        return res.json({ status: 'inconclusive', success: false, message: authState.message || 'Resposta da página de login não permitiu determinar o estado da sessão.' });
      }

      for (const cred of credentials) {
        const outcome = await detectAndTest(targetUrlToTest, cred.username, cred.password);
        const messageObj = {
          status: outcome.status,
          reason: outcome.reason || '',
          snippet: outcome.snippet || '',
          cookies: outcome.cookies || [],
          inconclusive: !!outcome.inconclusive
        };

        db.run('INSERT INTO checks (target_id, username, password, success, status_code, message) VALUES (?, ?, ?, ?, ?, ?)',
          [targetId, cred.username, cred.password, outcome.success ? 1 : 0, outcome.httpStatus || outcome.status || null, JSON.stringify(messageObj)], function(err4) {
            if (err4) console.error('DB insert error', err4);
          });

        results.push({
          username: cred.username,
          password: cred.password,
          status: outcome.status,
          success: outcome.success,
          reason: outcome.reason,
          inconclusive: !!outcome.inconclusive,
          httpStatus: outcome.httpStatus || null,
          location: outcome.location || null
        });

        if (outcome.status === 'credential_found') {
          let logoutResult = { status: 'logout_inconclusive', success: false, message: 'Logout not attempted.' };
          try {
            if (outcome.sessionJar) {
              logoutResult = await logoutSession(targetUrlToTest, outcome.sessionJar);
            }
          } catch (e) {
            console.log('[runTestsSequentially] logout error', e && e.message ? e.message : e);
            logoutResult = { status: 'logout_failed', success: false, message: e && e.message ? e.message : 'Logout exception' };
          }

          return res.json({ target: targetUrlToTest, status: outcome.status, success: outcome.success, username: cred.username, results, logout: logoutResult });
        }

        if (outcome.status === 'already_authenticated') {
          return res.json({ target: targetUrlToTest, status: outcome.status, success: outcome.success, username: cred.username, results });
        }

        if (outcome.status === 'credential_invalid') continue;
        if (outcome.status === 'inconclusive') continue;
      }

      const finalStatus = results.some(r => r.status === 'credential_found') ? 'credential_found' : 'no_valid_credential';
      return res.json({ target: targetUrlToTest, status: finalStatus, success: false, results });
    }
  });
});

app.get('/api/checks', (req, res) => {
  db.all('SELECT * FROM checks ORDER BY checked_at DESC LIMIT 200', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.listen(PORT, () => console.log(`Servidor rodando em http://localhost:${PORT}`));
