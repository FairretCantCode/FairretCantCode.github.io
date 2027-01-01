// Save text to a file the user names.
//  - Browsers with showSaveFilePicker (desktop Chrome, Edge and similar, on https or localhost):
//    the system Save window, where the user picks the name AND the folder.
//  - Other browsers: a web page can't choose a folder. Ask for the name, then start a normal
//    download. The browser's own download settings decide where it goes.
// Call saveTextFile() straight from a click: browsers only open the Save window then.

const NAME_KEY = 'kingshot-export-name';
export const DEFAULT_NAME = 'kingshot-setups.json';

// Turn what the user typed into a filename that is safe on Windows, macOS and Linux.
export function cleanFileName(input, fallback = DEFAULT_NAME) {
  let base = String(input ?? '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '-')
    .trim()
    .replace(/\.json$/i, '')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!base || /^-+$/.test(base)) return fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(base)) base = '_' + base;
  return [...base].slice(0, 100).join('').replace(/[.\s]+$/, '') + '.json';
}

function storedName() {
  try { return cleanFileName(localStorage.getItem(NAME_KEY)); } catch { return DEFAULT_NAME; }
}
function rememberName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch {}
}

// Returns { status: 'saved' | 'downloading' | 'cancelled', name? }. Throws if writing fails.
// 'saved' = fully written. 'downloading' = handed to the browser (a page can't see the result).
// env.suggested: a name to offer instead of the last one used. env.remember: false = don't offer
// this name next time. The rest of env is only for tests.
export async function saveTextFile(text, env = {}) {
  const picker = 'picker' in env ? env.picker : globalThis.showSaveFilePicker?.bind(globalThis);
  const askName = env.askName || askNameDialog;
  const download = env.download || startDownload;
  const keep = name => { if (env.remember !== false) rememberName(name); };
  const suggested = env.suggested ? cleanFileName(env.suggested) : storedName();

  if (picker) {
    let handle;
    try {
      handle = await picker({
        id: 'kingshot-export', // the browser reopens the last folder used for this id
        suggestedName: suggested,
        types: [{ description: 'Kingshot setups (JSON)', accept: { 'application/json': ['.json'] } }],
      });
    } catch (e) {
      if (e?.name === 'AbortError') return { status: 'cancelled' };
      // Save window blocked (for example in an embedded page): fall through to the download.
      handle = null;
    }
    if (handle) {
      // From here on, errors are real write errors. Don't hide them behind a second download.
      const out = await handle.createWritable();
      try {
        await out.write(text);
        await out.close(); // the file only appears once close() succeeds
      } catch (e) {
        try { await out.abort?.(); } catch {}
        throw e;
      }
      keep(cleanFileName(handle.name, suggested));
      return { status: 'saved', name: handle.name };
    }
  }

  const typed = await askName(suggested);
  if (typed == null) return { status: 'cancelled' };
  const name = cleanFileName(typed, suggested);
  download(text, name);
  keep(name);
  return { status: 'downloading', name };
}

function startDownload(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // some browsers start the download late
}

// In-page dialog (window.prompt is blocked in some embedded browsers). Resolves to the typed
// name, or null if cancelled.
function askNameDialog(suggested) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'save-dialog';
    d.setAttribute('aria-labelledby', 'save-title');
    d.innerHTML = `<form method="dialog">
      <h2 id="save-title">Export setups</h2>
      <label>File name <input type="text" maxlength="120" autocomplete="off" spellcheck="false"></label>
      <p class="small muted">This browser doesn't let websites choose a folder. The file goes to your
        browser's download folder. To pick a folder each time, turn on your browser's "ask where to
        save" download setting, if it has one, or use desktop Chrome or Edge.</p>
      <div class="row"><span class="spacer"></span>
        <button type="button" data-cancel>Cancel</button>
        <button type="submit" class="primary" value="save">Download</button></div>
    </form>`;
    const input = d.querySelector('input');
    input.value = suggested;
    d.querySelector('[data-cancel]').addEventListener('click', () => d.close(''));
    d.addEventListener('close', () => {
      const name = d.returnValue === 'save' ? input.value : null; // Escape leaves returnValue empty
      d.remove();
      resolve(name);
    }, { once: true });
    document.body.appendChild(d);
    d.showModal();
    input.focus();
    input.setSelectionRange(0, suggested.replace(/\.json$/i, '').length);
  });
}
