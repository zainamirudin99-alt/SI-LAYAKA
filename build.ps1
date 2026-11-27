# build.ps1
# Script to compile template files into a single deployable public/index.html file.

$index = Get-Content -Raw -Encoding utf8 "Index v2.txt"
$stylesheet = Get-Content -Raw -Encoding utf8 "Stylesheet v1.txt"
$logos = Get-Content -Raw -Encoding utf8 "Logo.txt"
$jsClient = Get-Content -Raw -Encoding utf8 "JavaScriptClient v2.txt"

# Polyfill to map google.script.run to fetch(/api/rpc) with unified progress & error states
$polyfill = @"
if (typeof google === 'undefined' || !google.script || !google.script.run) {
  var google = {
    script: {
      run: (function() {
        const SILENT_BG_METHODS = new Set([
          'getEligibilityFormOptions',
          'getDocGenFormOptions',
          'getUsulanNotifikasiSummary',
          'getUsulanPensiunNotifikasiSummary',
          'getUsulanKontrakNotifikasiSummary',
          'getApprovalSkCount',
          'getSkApprovalQueueCount',
          'getMenuAksesKontrak',
          'logout'
        ]);
        const trackBegin = (m) => {
          if (!SILENT_BG_METHODS.has(m) && window.__SILAYAKA_PROGRESS__ && typeof window.__SILAYAKA_PROGRESS__.begin === 'function') {
            window.__SILAYAKA_PROGRESS__.begin(m);
          }
        };
        const trackEnd = (m) => {
          if (!SILENT_BG_METHODS.has(m) && window.__SILAYAKA_PROGRESS__ && typeof window.__SILAYAKA_PROGRESS__.end === 'function') {
            window.__SILAYAKA_PROGRESS__.end();
          }
        };
        const fallbackNotifyError = (m, msg) => {
          if (SILENT_BG_METHODS.has(m)) return;
          if (typeof window.showToast === 'function') {
            window.showToast('error', msg);
          }
        };
        const createBuilder = (successHandler = null, failureHandler = null) => {
          return new Proxy({}, {
            get(builderTarget, builderProp) {
              if (builderProp === 'withSuccessHandler') {
                return function(fn) {
                  return createBuilder(fn, failureHandler);
                };
              }
              if (builderProp === 'withFailureHandler') {
                return function(fn) {
                  return createBuilder(successHandler, fn);
                };
              }
              return async function(...args) {
                if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                  const offMsg = 'Tidak ada koneksi internet. Periksa jaringan Anda lalu coba lagi.';
                  if (failureHandler) failureHandler({ message: offMsg });
                  else fallbackNotifyError(builderProp, offMsg);
                  return;
                }
                trackBegin(builderProp);
                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 120000);
                try {
                  const response = await fetch('/api/rpc', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ method: builderProp, params: args }),
                    signal: ctrl.signal
                  });
                  clearTimeout(timer);
                  const rawText = await response.text();
                  let data;
                  try {
                    data = JSON.parse(rawText);
                  } catch (parseErr) {
                    console.error('[RPC] non-JSON response from /api/rpc:', rawText.substring(0, 300));
                    const isGasError = rawText.includes('A server error occurred');
                    const cleanMsg = isGasError ? 'Gagal terhubung ke Google Apps Script (Server Error).' : 'Gagal membaca respon server.';
                    if (failureHandler) failureHandler({ message: cleanMsg });
                    else fallbackNotifyError(builderProp, cleanMsg);
                    return;
                  }
                  if (response.ok && data && data.success !== false) {
                    if (successHandler) successHandler(data);
                  } else {
                    const msg = (data && (data.message || data.error)) || 'Terjadi kesalahan pada server.';
                    if (failureHandler) failureHandler({ message: msg });
                    else {
                      console.error('[RPC] failure (no handler):', builderProp, msg);
                      fallbackNotifyError(builderProp, msg);
                    }
                  }
                } catch (err) {
                  clearTimeout(timer);
                  const msg = err.name === 'AbortError'
                    ? 'Permintaan melewati batas waktu (120 detik). Silakan coba lagi.'
                    : ((typeof navigator !== 'undefined' && navigator.onLine === false)
                      ? 'Koneksi internet terputus saat memproses permintaan.'
                      : (err.message || String(err)));
                  console.error('[RPC] catch:', builderProp, msg);
                  if (failureHandler) failureHandler({ message: msg });
                  else fallbackNotifyError(builderProp, msg);
                } finally {
                  trackEnd(builderProp);
                }
              };
            }
          });
        };

        return new Proxy({}, {
          get(target, prop) {
            if (prop === 'withSuccessHandler') {
              return function(fn) {
                return createBuilder(fn, null);
              };
            }
            if (prop === 'withFailureHandler') {
              return function(fn) {
                return createBuilder(null, fn);
              };
            }

            return async function(...args) {
              return createBuilder(null, null)[prop](...args);
            };
          }
        });
      })()
    }
  };
}
"@

$jsClientWithPolyfill = $jsClient.Replace("<script>", "<script>`n$polyfill")

# Perform replacements using exact literal string Replace
$output = $index.Replace("<?!= include('Stylesheet'); ?>", $stylesheet)
$output = $output.Replace("<?!= include('Logos'); ?>", $logos)
$output = $output.Replace("<?!= include('JavaScriptClient'); ?>", $jsClientWithPolyfill)

if (-not (Test-Path "public")) {
    New-Item -ItemType Directory -Path "public"
}

if (Test-Path "darkmode.png") {
    Copy-Item "darkmode.png" "public/darkmode.png" -Force
}

if (Test-Path "Art Center Civic Park Panorama.png") {
    Copy-Item "Art Center Civic Park Panorama.png" "public/art-center-civic-park.png" -Force
}

if (Test-Path "Universitas Diponegoro Multi Dome Aerial Panorama.png") {
    Copy-Item "Universitas Diponegoro Multi Dome Aerial Panorama.png" "public/undip-multi-dome-aerial.png" -Force
}

if (Test-Path "Monumen Equestrian Universitas Diponegoro semarak langit biru.png") {
    Copy-Item "Monumen Equestrian Universitas Diponegoro semarak langit biru.png" "public/monumen-equestrian-undip.png" -Force
}

[System.IO.File]::WriteAllText("public/index.html", $output, [System.Text.Encoding]::UTF8)
Write-Output "Successfully built public/index.html!"
