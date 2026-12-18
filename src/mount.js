'use strict';
// Monta o servidor WebDAV local como letra de unidade.
// Modo principal: rclone + WinFsp (rápido, com cache, sem limite de tamanho).
// Modo reserva: cliente WebDAV nativo do Windows (net use) — limite de 50 MB por arquivo.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_MAC = process.platform === 'darwin';

function macFuseInstalled() {
  return [
    '/Library/Frameworks/fuse-t.framework',
    '/Library/Filesystems/macfuse.fs',
    '/usr/local/lib/libfuse.dylib',
    '/opt/homebrew/lib/libfuse-t.dylib',
  ].some((p) => fs.existsSync(p));
}

function winfspInstalled() {
  if (IS_MAC) return true;
  const candidates = [
    'C:\\Program Files (x86)\\WinFsp\\bin\\winfsp-x64.dll',
    'C:\\Program Files\\WinFsp\\bin\\winfsp-x64.dll',
  ];
  return candidates.some((p) => fs.existsSync(p));
}

function macMountDir(name) {
  const clean = String(name || 'Tele2Drive').replace(/[/\\:*?"<>|]/g, '').trim() || 'Tele2Drive';
  return path.join(os.homedir(), clean);
}

function isMacMounted(mountPath) {
  return new Promise((resolve) => {
    execFile('mount', [], { timeout: 3000 }, (err, stdout) => {
      if (err) return resolve(false);
      const target = ` on ${mountPath} (`;
      resolve(String(stdout).includes(target));
    });
  });
}

// IMPORTANTE: nunca usar fs.*Sync em letras de unidade — este mesmo processo serve
// os arquivos da unidade montada e uma chamada síncrona trava tudo (deadlock).
const driveExists = (L) => {
  if (IS_MAC) return isMacMounted(macMountDir(L));
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    const t = setTimeout(() => finish(true), 3000); // sem resposta = considera ocupada
    fs.promises.access(`${L}:\\`).then(() => finish(true), (e) => finish(e.code !== 'ENOENT'));
  });
};

async function freeLetters(skip) {
  if (IS_MAC) {
    const names = ['Tele2Drive', 'TelegramDrive'];
    const used = await Promise.all(names.map((n) => (n === skip ? false : isMacMounted(macMountDir(n)))));
    const free = names.filter((n, i) => !used[i]);
    return free.length ? free : ['Tele2Drive'];
  }
  const letters = [];
  for (let c = 68; c <= 90; c++) letters.push(String.fromCharCode(c));
  const used = await Promise.all(letters.map((L) => (L === skip ? true : driveExists(L))));
  return letters.filter((L, i) => !used[i]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * O rclone cria uma pasta de cache por montagem (o endereço muda a cada vez), e as antigas nunca eram
 * reaproveitadas: em versões anteriores isso enchia o disco C:. Apaga as pastas antigas que não têm
 * nenhum envio pendente ("Dirty"). Devolve {apagados, bytes, mantidas}.
 */
async function limparCacheAntigo(cacheDir, manter) {
  const fsp = fs.promises;
  const r = { apagados: 0, bytes: 0, mantidas: 0 };
  const meta = path.join(cacheDir, 'vfsMeta'), dados = path.join(cacheDir, 'vfs');
  let pastas = [];
  try { pastas = await fsp.readdir(dados); } catch { return r; }
  const tamanho = async (d) => { let t = 0; try { for (const e of await fsp.readdir(d, { withFileTypes: true, recursive: true })) if (e.isFile()) { try { t += (await fsp.stat(path.join(e.parentPath || e.path, e.name))).size; } catch {} } } catch {} return t; };
  const temPendente = async (d) => {
    try {
      for (const e of await fsp.readdir(d, { withFileTypes: true, recursive: true })) {
        if (!e.isFile()) continue;
        const txt = await fsp.readFile(path.join(e.parentPath || e.path, e.name), 'utf8').catch(() => '');
        if (/"Dirty":\s*true/.test(txt)) return true;
      }
    } catch {}
    return false;
  };
  for (const p of pastas) {
    if (manter && p === manter) continue;
    if (await temPendente(path.join(meta, p))) { r.mantidas++; continue; }
    r.bytes += await tamanho(path.join(dados, p));
    await fsp.rm(path.join(dados, p), { recursive: true, force: true }).catch(() => {});
    await fsp.rm(path.join(meta, p), { recursive: true, force: true }).catch(() => {});
    r.apagados++;
  }
  return r;
}

class Mounter {
  constructor({ rclonePath, cacheDir, log }) {
    this.rclonePath = rclonePath;
    this.cacheDir = cacheDir;
    this.log = log || (() => {});
    this.proc = null;
    this.mode = null;
    this.letter = null;
    this.mountPath = null;
  }

  _emptyConf() { const p = path.join(this.cacheDir, 'rclone-vazio.conf'); if (!fs.existsSync(p)) fs.writeFileSync(p, ''); return p; }

  hasRclone() { return !!this.rclonePath && fs.existsSync(this.rclonePath); }

  async mount({ letter, port, token, label, cacheSizeGB, comCache }) {
    if (IS_MAC) return this._mountMac({ letter, port, token, label, cacheSizeGB, comCache });
    letter = String(letter || 'T').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 1) || 'T';
    if (await driveExists(letter)) throw new Error(`Drive ${letter}: is already in use. Pick another one.`);
    if (this.hasRclone() && winfspInstalled()) return this._mountRclone({ letter, port, token, label, cacheSizeGB, comCache });
    if (!winfspInstalled()) this.log('WinFsp not found — using the native Windows mode (50 MB limit per file).');
    return this._mountNetUse({ letter, port });
  }

  async _mountMac({ letter, port, token, label, cacheSizeGB, comCache }) {
    const volName = String(letter && letter.length > 1 ? letter : (label || 'Tele2Drive')).replace(/[/\\:*?"<>|]/g, '').trim() || 'Tele2Drive';
    const mountPath = macMountDir(volName);
    if (await isMacMounted(mountPath)) {
      await this._run('umount', ['-f', mountPath]);
    }
    fs.mkdirSync(mountPath, { recursive: true });
    if (this.hasRclone() && macFuseInstalled()) {
      return this._mountRcloneMac({ volName, mountPath, port, token, cacheSizeGB, comCache });
    }
    this.log('Mounting with native macOS WebDAV at', mountPath);
    const url = token ? `http://127.0.0.1:${port}/_dav/${token}/` : `http://127.0.0.1:${port}/`;
    const r = await this._run('mount_webdav', ['-S', '-v', volName, url, mountPath]);
    if (!r.ok) {
      throw new Error('macOS WebDAV mount failed: ' + (r.out.trim() || 'unknown error'));
    }
    this.mode = 'webdav';
    this.letter = volName;
    this.mountPath = mountPath;
    return { mode: 'webdav', letter: volName, mountPath };
  }

  async _mountRcloneMac({ volName, mountPath, port, token, cacheSizeGB, comCache }) {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const tmpRclone = path.join(this.cacheDir, 'tmp');
    fs.mkdirSync(tmpRclone, { recursive: true });
    const args = [
      'mount', ':webdav:', mountPath,
      `--webdav-url=http://127.0.0.1:${port}/`,
      ...(token ? [`--webdav-bearer-token=${token}`] : []),
      '--webdav-vendor=other',
      `--temp-dir=${tmpRclone}`,
      ...(comCache ? ['--vfs-cache-mode=full', `--vfs-cache-max-size=${cacheSizeGB || 10}G`, '--vfs-cache-max-age=168h', '--vfs-write-back=3s'] : ['--vfs-cache-mode=off']),
      '--vfs-read-chunk-size=16M',
      '--vfs-read-chunk-size-limit=256M',
      '--buffer-size=1M',
      '--dir-cache-time=10s',
      '--poll-interval=0',
      '--timeout=2h',
      '--contimeout=30s',
      '--low-level-retries=20',
      '--transfers=2',
      `--cache-dir=${this.cacheDir}`,
      `--volname=${volName}`,
      '--log-level=NOTICE',
      '--no-checksum',
      `--config=${this._emptyConf()}`,
    ];
    this.log('Mounting with rclone at', mountPath, comCache ? '(with disk cache)' : '(direct upload, no disk cache)');
    const proc = spawn(this.rclonePath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TMPDIR: tmpRclone },
    });
    this.proc = proc;
    let lastErr = '';
    const RUIDO = /can't change size without --vfs-cache-mode|is recommended for this remote|symlinks not supported|have no hashes in common/i;
    const onData = (d) => { for (const s of d.toString().split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) { if (RUIDO.test(s)) continue; lastErr = s; this.log('[rclone]', s); } };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    let exited = false;
    proc.on('exit', (code) => { exited = true; this.log('rclone exited with code', code); if (this.proc === proc) { this.proc = null; this.mode = null; this.letter = null; this.mountPath = null; if (this.onUnexpectedExit) this.onUnexpectedExit(code); } });
    for (let i = 0; i < 60; i++) {
      if (exited) throw new Error('rclone could not mount: ' + lastErr);
      if (await isMacMounted(mountPath)) { this.mode = 'rclone'; this.letter = volName; this.mountPath = mountPath; return { mode: 'rclone', letter: volName, mountPath }; }
      await sleep(500);
    }
    await this.unmount();
    throw new Error('Timed out waiting for the drive to appear. ' + lastErr);
  }

  async _mountRclone({ letter, port, token, label, cacheSizeGB, comCache }) {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    // rclone buffers uploads in a temp folder. Without --temp-dir it uses the Windows temp
    // folder on C:, which can hold gigabytes during large copies. Keep it next to the cache.
    const tmpRclone = path.join(this.cacheDir, 'tmp');
    fs.mkdirSync(tmpRclone, { recursive: true });
    const args = [
      'mount', ':webdav:', `${letter}:`,
      `--webdav-url=http://127.0.0.1:${port}/`,
      `--webdav-bearer-token=${token}`,
      '--webdav-vendor=other',
      `--temp-dir=${tmpRclone}`,
      // Padrão: envio direto (cache desligado). A cópia do Windows vai direto para o Telegram, sem gravar
      // nada no disco local. "Com cache" (opção) guarda cópias no disco e permite editar arquivos na unidade.
      ...(comCache ? ['--vfs-cache-mode=full', `--vfs-cache-max-size=${cacheSizeGB || 10}G`, '--vfs-cache-max-age=168h', '--vfs-write-back=3s'] : ['--vfs-cache-mode=off']),
      '--vfs-read-chunk-size=16M',
      '--vfs-read-chunk-size-limit=256M',
      '--buffer-size=1M', // ícones/miniaturas leem pouco: não puxar 16 MB adiantados de cada arquivo
      '--dir-cache-time=10s',
      '--poll-interval=0',
      '--timeout=2h',
      '--contimeout=30s',
      '--low-level-retries=20',
      '--transfers=2',
      `--cache-dir=${this.cacheDir}`,
      `--volname=${label || 'Tele2Drive'}`,
      '-o', 'FileSystemName=Tele2Drive',
      '--log-level=NOTICE',
      '--no-checksum',
      `--config=${this._emptyConf()}`,
    ];
    this.log('Mounting with rclone at', `${letter}:`, comCache ? '(with disk cache)' : '(direct upload, no disk cache)');
    const proc = spawn(this.rclonePath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Belt and braces: some rclone code paths use os.TempDir() instead of --temp-dir.
      env: { ...process.env, TMPDIR: tmpRclone, TEMP: tmpRclone, TMP: tmpRclone },
    });
    this.proc = proc;
    let lastErr = '';
    // avisos normais do modo direto (o Windows tenta reservar o tamanho do arquivo antes de copiar)
    const RUIDO = /can't change size without --vfs-cache-mode|is recommended for this remote|symlinks not supported|have no hashes in common/i;
    const onData = (d) => { for (const s of d.toString().split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) { if (RUIDO.test(s)) continue; lastErr = s; this.log('[rclone]', s); } };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    let exited = false;
    proc.on('exit', (code) => { exited = true; this.log('rclone exited with code', code); if (this.proc === proc) { this.proc = null; this.mode = null; this.letter = null; if (this.onUnexpectedExit) this.onUnexpectedExit(code); } });
    for (let i = 0; i < 60; i++) {
      if (exited) throw new Error('rclone could not mount: ' + lastErr);
    this.mode = 'rclone'; this.letter = letter; this.mountPath = `${letter}:\\`; return { mode: 'rclone', letter, mountPath: `${letter}:\\` };
      await sleep(500);
    }
    this.unmount();
    throw new Error('Timed out waiting for the drive to appear. ' + lastErr);
  }

  _run(cmd, args) {
    return new Promise((resolve) => execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout) + String(stderr) })));
  }

  async _mountNetUse({ letter, port }) {
    await this._run('sc', ['start', 'WebClient']);
    const r = await this._run('net', ['use', `${letter}:`, `http://127.0.0.1:${port}/`, '/persistent:no']);
    if (!r.ok) throw new Error('Native mode failed (net use): ' + r.out.trim() + '\nInstall WinFsp (winfsp.dev) for full mode.');
    this.mode = 'netuse'; this.letter = letter; this.mountPath = `${letter}:\\`;
    return { mode: 'netuse', letter, mountPath: `${letter}:\\` };
  }

  async unmount() {
    const letter = this.letter;
    const mountPath = this.mountPath;
    if (IS_MAC && mountPath) {
      let r = await this._run('umount', [mountPath]);
      if (!r.ok) r = await this._run('umount', ['-f', mountPath]);
      if (!r.ok) await this._run('diskutil', ['unmount', 'force', mountPath]);
    }
    if (this.mode === 'netuse' && letter) await this._run('net', ['use', `${letter}:`, '/delete', '/y']);
    if (this.proc) {
      const p = this.proc;
      this.proc = null;
      try { p.kill(); } catch {}
      if (!IS_MAC) await this._run('taskkill', ['/PID', String(p.pid), '/T', '/F']);
    }
    if (IS_MAC && mountPath) {
      try {
        const entries = await fs.promises.readdir(mountPath);
        if (!entries.length) await fs.promises.rmdir(mountPath);
      } catch {}
    }
    this.mode = null; this.letter = null; this.mountPath = null;
  }
}

module.exports = { Mounter, winfspInstalled, macFuseInstalled, freeLetters, driveExists, limparCacheAntigo, macMountDir };
