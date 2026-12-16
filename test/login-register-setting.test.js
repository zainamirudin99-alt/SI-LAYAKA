const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rpcHandler = require('../src/server/legacy-api/rpc.js');

const repoRoot = path.join(__dirname, '..');

function createMockRes() {
  const state = { statusCode: 200, body: null };
  return {
    state,
    setHeader() {},
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.body = payload;
      return this;
    },
    end() {
      return this;
    }
  };
}

test('auth-registration-setting.ts menyediakan helper parsing, baca, dan simpan system_settings dengan default true', async () => {
  const mod = await import('../src/lib/auth-registration-setting.ts');
  assert.equal(mod.LOGIN_REGISTER_SETTING_KEY, 'LOGIN_REGISTER_ENABLED');

  assert.equal(mod.parseLoginRegisterEnabled(undefined), true);
  assert.equal(mod.parseLoginRegisterEnabled(null), true);
  assert.equal(mod.parseLoginRegisterEnabled(''), true);
  assert.equal(mod.parseLoginRegisterEnabled(true), true);
  assert.equal(mod.parseLoginRegisterEnabled('true'), true);
  assert.equal(mod.parseLoginRegisterEnabled('1'), true);
  assert.equal(mod.parseLoginRegisterEnabled(false), false);
  assert.equal(mod.parseLoginRegisterEnabled('false'), false);
  assert.equal(mod.parseLoginRegisterEnabled('0'), false);
  assert.equal(mod.parseLoginRegisterEnabled('off'), false);

  // Mock Supabase DB: kosong -> insert -> update -> baca kembali
  const store = new Map();
  const mockDb = {
    from(table) {
      assert.equal(table, 'system_settings');
      return {
        select() {
          return {
            eq(col, val) {
              assert.equal(col, 'key');
              return {
                async maybeSingle() {
                  return { data: store.get(val) || null, error: null };
                }
              };
            }
          };
        },
        insert(row) {
          store.set(row.key, row);
          return Promise.resolve({ error: null });
        },
        update(patch) {
          return {
            eq(col, val) {
              assert.equal(col, 'key');
              const prev = store.get(val) || { key: val };
              store.set(val, Object.assign({}, prev, patch));
              return Promise.resolve({ error: null });
            }
          };
        }
      };
    }
  };

  const initial = await mod.getLoginRegisterSetting(mockDb);
  assert.equal(initial.enabled, true);
  assert.equal(initial.updatedAt, null);

  const disabled = await mod.setLoginRegisterSetting(mockDb, false, 'Super Admin (19900001)');
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.updatedBy, 'Super Admin (19900001)');

  const readDisabled = await mod.getLoginRegisterSetting(mockDb);
  assert.equal(readDisabled.enabled, false);
  assert.equal(readDisabled.updatedBy, 'Super Admin (19900001)');

  const reEnabled = await mod.setLoginRegisterSetting(mockDb, true, 'Super Admin (19900001)');
  assert.equal(reEnabled.enabled, true);

  const readEnabled = await mod.getLoginRegisterSetting(mockDb);
  assert.equal(readEnabled.enabled, true);
});

test('RPC register menolak pendaftaran akun baru di backend ketika LOGIN_REGISTER_ENABLED dinonaktifkan', async () => {
  const { setLoginRegisterEnabledCache } = rpcHandler._internals;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_KEY;
  const prevSrvKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    // Pastikan pengujian berjalan deterministik menggunakan cache memori tanpa menyentuh Supabase eksternal
    process.env.SUPABASE_URL = '';
    process.env.SUPABASE_KEY = '';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';

    setLoginRegisterEnabledCache(false);
    const resBlocked = createMockRes();
    await rpcHandler(
      {
        method: 'POST',
        headers: {},
        body: { method: 'register', params: ['Pegawai Baru', '199901012025011001', 'Fakultas Teknik'] }
      },
      resBlocked
    );
    assert.equal(resBlocked.state.body.success, false);
    assert.equal(resBlocked.state.body.statusCode, 403);
    assert.match(resBlocked.state.body.message, /dinonaktifkan oleh Super Admin/i);

    setLoginRegisterEnabledCache(true);
    const resAllowedValidation = createMockRes();
    await rpcHandler(
      {
        method: 'POST',
        headers: {},
        body: { method: 'register', params: ['', '', ''] }
      },
      resAllowedValidation
    );
    assert.equal(resAllowedValidation.state.body.success, false);
    assert.match(resAllowedValidation.state.body.message, /wajib diisi/i);
  } finally {
    setLoginRegisterEnabledCache(true);
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    else delete process.env.SUPABASE_URL;
    if (prevKey !== undefined) process.env.SUPABASE_KEY = prevKey;
    else delete process.env.SUPABASE_KEY;
    if (prevSrvKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevSrvKey;
    else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
});

test('Kontrak RBAC Super Admin, UI Aktivitas Sistem, LoginScreen, dan sinkronisasi client JS terjaga penuh', () => {
  const settingsRoute = fs.readFileSync(path.join(repoRoot, 'src/app/api/logs/settings/route.ts'), 'utf8');
  assert.match(settingsRoute, /user\.roleNormalized !== "super_admin"/);
  assert.match(settingsRoute, /status:\s*403/);
  assert.match(settingsRoute, /typeof body\.loginRegisterEnabled !== "boolean"/);
  assert.match(settingsRoute, /recordSystemActivity\(db,/);
  assert.match(settingsRoute, /LOG · Aktivitas Sistem/);

  const publicConfigRoute = fs.readFileSync(path.join(repoRoot, 'src/app/api/auth/login-config/route.ts'), 'utf8');
  assert.match(publicConfigRoute, /loginRegisterEnabled:\s*setting\.enabled/);
  assert.match(publicConfigRoute, /no-store/);

  const activityPanel = fs.readFileSync(path.join(repoRoot, 'src/components/logs/ActivityLogPanel.tsx'), 'utf8');
  assert.match(activityPanel, /\/api\/logs\/settings/);
  assert.match(activityPanel, /role="switch"/);
  assert.match(activityPanel, /Opsi Daftar Akun pada Halaman Login/);
  assert.match(activityPanel, /silayaka:login-register-setting-changed/);
  // Pastikan kontrol berada di cabang Aktivitas Sistem (setelah PasswordMonitorPanel)
  const pwdIdx = activityPanel.indexOf('<PasswordMonitorPanel');
  const toggleIdx = activityPanel.indexOf('Opsi Daftar Akun pada Halaman Login');
  assert.ok(pwdIdx > 0 && toggleIdx > pwdIdx, 'Kontrol toggle Daftar Akun harus berada di subtab Aktivitas Sistem');

  const loginScreen = fs.readFileSync(path.join(repoRoot, 'src/components/auth/LoginScreen.tsx'), 'utf8');
  assert.match(loginScreen, /initialLoginRegisterEnabled/);
  assert.match(loginScreen, /\/api\/auth\/login-config/);
  assert.match(loginScreen, /silayaka:login-register-setting-changed/);
  assert.match(loginScreen, /silayaka:refresh-login-config/);
  assert.match(loginScreen, /disabled=\{!loginRegisterEnabled\}/);

  const workspacePage = fs.readFileSync(path.join(repoRoot, 'src/server/workspace-page.tsx'), 'utf8');
  assert.match(workspacePage, /getLoginRegisterSetting/);
  assert.match(workspacePage, /initialLoginRegisterEnabled=\{loginRegisterSetting\.enabled\}/);

  const clientJs = fs.readFileSync(path.join(repoRoot, 'public/si-layaka-client.js'), 'utf8');
  assert.match(clientJs, /silayaka:refresh-login-config/);
  assert.match(clientJs, /if \(btn\.disabled \|\| btn\.hidden\) return;/);
  assert.match(clientJs, /if \(paneReg && paneReg\.hidden\) return;/);
});
