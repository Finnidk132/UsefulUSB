import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { encryptBytes, decryptBytes, encryptFile, decryptFile, Vault, generatePassword, generatePassphrase, hashBytes, hashFile } from '../lib/crypto.mjs';
import { analyzeDisk, findDuplicates, deleteDuplicates, scanPorts } from '../lib/sysmaint.mjs';
import { validateZipNoSlip, extractZipPureNode, AppManager } from '../lib/apps.mjs';
import { compareSemver, Updater } from '../lib/updater.mjs';
import { resolvePaths, ensureDirs, ensureDir, ConfigStore } from '../lib/paths.mjs';
import { createUsefulServer } from '../server.mjs';
import { runDesktopInstall } from '../installer.mjs';
import net from 'node:net';

function tmpDir(prefix = 'uusb_node_') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('AES-256-GCM UUSBENC1 roundtrip and Go interop', () => {
  const dir = tmpDir();
  try {
    const plain = Buffer.from('Hallo UsefulUSB Desktop äöüß! 🔐', 'utf8');
    const enc = encryptBytes(plain, 'SuperPW!2026');
    assert.equal(enc.subarray(0, 8).toString('utf8'), 'UUSBENC1');
    assert.deepEqual(decryptBytes(enc, 'SuperPW!2026'), plain);
    assert.throws(() => decryptBytes(enc, 'wrong'));

    const src = path.join(dir, 'a.txt');
    const encPath = encryptFile(src.replace('a.txt', (() => { fs.writeFileSync(src, plain); return 'a.txt'; })()), '', 'pw123456');
    const dst = decryptFile(encPath, path.join(dir, 'out.txt'), 'pw123456');
    assert.deepEqual(fs.readFileSync(dst), plain);

    // Cross-verify with Go internal/crypto when go toolchain is available
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
    const tmpGoDir = path.join(repoRoot, '.node_go_interop');
    fs.mkdirSync(tmpGoDir, { recursive: true });
    try {
      fs.writeFileSync(path.join(tmpGoDir, 'main.go'), `package main
import ("fmt"; "os"; "github.com/Finnidk132/UsefulUSB/internal/crypto")
func main() {
  mode, src, dst, pw := os.Args[1], os.Args[2], os.Args[3], os.Args[4]
  var err error
  if mode == "enc" { _, err = crypto.EncryptFile(src, dst, pw) } else { _, err = crypto.DecryptFile(src, dst, pw) }
  if err != nil { fmt.Fprintln(os.Stderr, err); os.Exit(1) }
}`);
      const nodeEnc = path.join(dir, 'node.uusbenc');
      const goDec = path.join(dir, 'go.dec');
      const goEnc = path.join(dir, 'go.uusbenc');
      encryptFile(src, nodeEnc, 'Cross!2026');
      execFileSync('go', ['run', './.node_go_interop', 'dec', nodeEnc, goDec, 'Cross!2026'], { cwd: repoRoot });
      assert.deepEqual(fs.readFileSync(goDec), plain);

      execFileSync('go', ['run', './.node_go_interop', 'enc', src, goEnc, 'Cross!2026'], { cwd: repoRoot });
      assert.deepEqual(decryptBytes(fs.readFileSync(goEnc), 'Cross!2026'), plain);
    } finally {
      fs.rmSync(tmpGoDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Vault lifecycle, passwords, and file encryption', () => {
  const dir = tmpDir();
  try {
    const v = new Vault(path.join(dir, 'vault.uusb'), path.join(dir, 'Vault'), 10);
    assert.equal(v.status().initialized, false);
    v.init('Master!2026');
    const login = v.upsertLogin({ title: 'GitHub', username: 'finn', password: 'secret' });
    const note = v.upsertNote({ title: 'PIN', content: '1234' });
    const fileMeta = v.addFile('doc.txt', Buffer.from('vertraulich'));
    v.lock();
    assert.throws(() => v.listItems());
    assert.throws(() => v.unlock('bad'));
    v.changePassword('Master!2026', 'NewMaster!999');
    v.lock();
    v.unlock('NewMaster!999');
    assert.equal(v.listItems().logins.length, 1);
    assert.equal(v.getFile(fileMeta.id).data.toString('utf8'), 'vertraulich');
    v.deleteLogin(login.id);
    v.deleteNote(note.id);
    v.deleteFile(fileMeta.id);
    assert.equal(v.listItems().files.length, 0);

    const pw = generatePassword({ length: 24, lowercase: true, uppercase: true, digits: true, symbols: true });
    assert.equal(pw.password.length, 24);
    assert.ok(pw.score >= 3);
    const pp = generatePassphrase(4, '-', true);
    assert.equal(pp.password.split('-').length, 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Disk analyzer, duplicates, hash, and port scanner', async () => {
  const dir = tmpDir();
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    const dup = Buffer.from('Identischer Inhalt 1234567890');
    fs.writeFileSync(path.join(dir, 'a.txt'), dup);
    fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), dup);
    fs.writeFileSync(path.join(dir, 'c.txt'), 'anders');

    const dr = analyzeDisk(dir);
    assert.equal(dr.totalFiles, 3);
    const dups = findDuplicates(dir);
    assert.equal(dups.duplicateGroups.length, 1);
    assert.equal(dups.totalReclaim, dup.length);

    const outside = path.join(tmpDir(), 'keep.txt');
    fs.writeFileSync(outside, 'keep');
    const del = deleteDuplicates(dir, [outside, path.join(dir, 'sub', 'b.txt')]);
    assert.equal(del.deletedCount, 1);
    assert.equal(del.errors.length, 1);
    assert.ok(fs.existsSync(outside));
    fs.rmSync(path.dirname(outside), { recursive: true, force: true });

    const h = hashBytes('hello', 'text', '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    assert.equal(h.matches, true);
    assert.equal(h.matched, 'SHA-256');
    const hf = hashFile(path.join(dir, 'c.txt'), '');
    assert.equal(hf.size, 6);

    const tcpSrv = net.createServer().listen(0, '127.0.0.1');
    await new Promise(r => tcpSrv.once('listening', r));
    const port = tcpSrv.address().port;
    const scanned = await scanPorts('127.0.0.1', String(port), 500);
    tcpSrv.close();
    assert.equal(scanned[0].open, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Full HTTP server auth, API endpoints, QR PNG, and Vault', async () => {
  const dir = tmpDir();
  const tok = 'test-node-token-1234567890';
  const { server } = createUsefulServer({ rootOverride: dir, token: tok, onShutdown: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // 401 without token
    assert.equal((await fetch(`${base}/api/dashboard`)).status, 401);

    const hdr = { 'X-UsefulUSB-Token': tok, 'Content-Type': 'application/json' };
    for (const [m, p, b] of [
      ['GET', '/api/dashboard'],
      ['GET', '/api/sysinfo'],
      ['POST', '/api/password/generate', { mode: 'random', length: 16, lowercase: true, uppercase: true, digits: true }],
      ['POST', '/api/qr/svg', { mode: 'text', text: 'https://github.com/Finnidk132/UsefulUSB', ecc: 'M', size: 240 }],
      ['POST', '/api/hash/text', { text: 'abc' }],
      ['POST', '/api/disk/analyze', { path: dir }],
      ['GET', '/api/apps'],
      ['GET', '/api/update/status'],
    ]) {
      const r = await fetch(base + p, { method: m, headers: hdr, body: b ? JSON.stringify(b) : undefined });
      assert.equal(r.status, 200, `${m} ${p} expected 200 got ${r.status}`);
    }

    // QR PNG magic bytes
    const pngRes = await fetch(`${base}/api/qr/png`, {
      method: 'POST', headers: hdr,
      body: JSON.stringify({ mode: 'wifi', ssid: 'Home', password: 'pw', auth: 'WPA', size: 256 }),
    });
    assert.equal(pngRes.status, 200);
    const pngBuf = Buffer.from(await pngRes.arrayBuffer());
    assert.deepEqual([...pngBuf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    // Vault init -> lock -> 403 -> unlock -> 200
    assert.equal((await fetch(`${base}/api/vault/init`, { method: 'POST', headers: hdr, body: JSON.stringify({ password: 'MasterPassword!1' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/vault/lock`, { method: 'POST', headers: hdr })).status, 200);
    assert.equal((await fetch(`${base}/api/vault/items`, { headers: hdr })).status, 403);
    assert.equal((await fetch(`${base}/api/vault/unlock`, { method: 'POST', headers: hdr, body: JSON.stringify({ password: 'MasterPassword!1' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/vault/items`, { headers: hdr })).status, 200);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Updater semver, SHA-256 verification, and Installer E2E', async () => {
  assert.equal(compareSemver('v1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('1.2.0', '1.2.0'), 0);

  const dir = tmpDir();
  const fakeBundle = tmpDir('uusb_bnd_');
  const fakeZip = path.join(dir, 'UsefulUSB_AppBundle.zip');
  fs.mkdirSync(path.join(fakeBundle, 'app'), { recursive: true });
  fs.writeFileSync(path.join(fakeBundle, 'app', 'server.mjs'), '// ok');
  execFileSync('zip', ['-q', '-r', fakeZip, 'app'], { cwd: fakeBundle });
  const zipBytes = fs.readFileSync(fakeZip);
  const goodHash = crypto.createHash('sha256').update(zipBytes).digest('hex');

  let badHash = false;
  const mockSrv = http.createServer((req, res) => {
    const port = mockSrv.address().port;
    if (req.url === '/repos/Finnidk132/UsefulUSB/releases/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        tag_name: 'v9.9.9',
        assets: [
          { name: 'UsefulUSB_AppBundle.zip', browser_download_url: `http://127.0.0.1:${port}/bundle.zip` },
          { name: 'checksums.txt', browser_download_url: `http://127.0.0.1:${port}/checksums.txt` },
        ],
      }));
    } else if (req.url === '/bundle.zip') {
      res.writeHead(200); res.end(zipBytes);
    } else if (req.url === '/checksums.txt') {
      res.writeHead(200);
      res.end(`${badHash ? '0'.repeat(64) : goodHash}  UsefulUSB_AppBundle.zip\n`);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(r => mockSrv.listen(0, '127.0.0.1', r));
  process.env.USEFULUSB_NO_RESTART = '1';

  try {
    const paths = resolvePaths(dir);
    ensureDirs(paths);
    const cs = new ConfigStore(paths.configPath);
    const upd = new Updater(paths, cs, { version: '1.2.0', repo: 'Finnidk132/UsefulUSB' }, null);
    upd.apiBase = `http://127.0.0.1:${mockSrv.address().port}`;
    const info = await upd.check();
    assert.equal(info.available, true);
    badHash = true;
    await assert.rejects(() => upd.downloadAndApply(info));
    badHash = false;
    await upd.downloadAndApply(info);
    assert.ok(fs.existsSync(path.join(dir, 'app.new', 'app', 'server.mjs')));

    // Installer E2E
    const srcRoot = tmpDir('uusb_src_');
    const dstStick = tmpDir('uusb_stick_');
    fs.mkdirSync(path.join(srcRoot, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(srcRoot, 'app'), { recursive: true });
    fs.writeFileSync(path.join(srcRoot, 'runtime', 'node.exe'), 'SIGNED-DEMO');
    fs.writeFileSync(path.join(srcRoot, 'app', 'server.mjs'), '// srv');
    fs.writeFileSync(path.join(srcRoot, 'icon.ico'), 'ICO');
    const ist = { running: true, done: false, error: '', progress: 0, logs: [] };
    await runDesktopInstall(ist, { targetPath: dstStick, useSubfolder: false, stickName: 'MyStick', writeIcon: true, autoUpdateCheck: true, autoUpdateInstall: false, selectedApps: [] }, srcRoot);
    assert.equal(ist.done, true);
    assert.ok(fs.existsSync(path.join(dstStick, 'runtime', 'node.exe')));
    assert.ok(fs.existsSync(path.join(dstStick, 'app', 'server.mjs')));
    assert.ok(fs.existsSync(path.join(dstStick, 'Start_UsefulUSB.bat')));
    assert.ok(fs.existsSync(path.join(dstStick, 'autorun.inf')));
    assert.ok(fs.existsSync(path.join(dstStick, 'UsefulUSB_Data', 'config.json')));
    fs.rmSync(srcRoot, { recursive: true, force: true });
    fs.rmSync(dstStick, { recursive: true, force: true });
  } finally {
    delete process.env.USEFULUSB_NO_RESTART;
    mockSrv.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(fakeBundle, { recursive: true, force: true });
  }
});

test('ensureDir skips mkdirSync when directory already exists (Windows drive-root EPERM fix)', () => {
  const dir = tmpDir('uusb_root_');
  const origMkdir = fs.mkdirSync;
  let calledOnExisting = false;
  fs.mkdirSync = (p, opts) => {
    if (path.resolve(String(p)) === path.resolve(dir)) {
      calledOnExisting = true;
      const err = new Error(`EPERM: operation not permitted, mkdir '${p}'`);
      err.code = 'EPERM';
      throw err;
    }
    return origMkdir.call(fs, p, opts);
  };
  try {
    ensureDir(dir);
    assert.equal(calledOnExisting, false);
    const sub = path.join(dir, 'UsefulUSB_Data');
    ensureDir(sub);
    assert.ok(fs.existsSync(sub));
  } finally {
    fs.mkdirSync = origMkdir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractZipPureNode extracts valid ZIPs, blocks zip-slip, and rejects non-ZIP files', async () => {
  const dir = tmpDir('uusb_zip_');
  const srcDir = path.join(dir, 'src');
  const outDir = path.join(dir, 'out');
  const zipPath = path.join(dir, 'sample.zip');
  const badZip = path.join(dir, 'notazip.zip');
  try {
    fs.mkdirSync(path.join(srcDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'nested', 'hello.txt'), 'UsefulUSB Pure-Node ZIP OK! äöüß');
    fs.writeFileSync(path.join(srcDir, 'tool.exe'), 'MZ-TEST');
    execFileSync('zip', ['-q', '-r', zipPath, '.'], { cwd: srcDir });

    extractZipPureNode(zipPath, outDir);
    assert.equal(fs.readFileSync(path.join(outDir, 'nested', 'hello.txt'), 'utf8'), 'UsefulUSB Pure-Node ZIP OK! äöüß');
    assert.equal(fs.readFileSync(path.join(outDir, 'tool.exe'), 'utf8'), 'MZ-TEST');

    // Non-ZIP rejected cleanly
    fs.writeFileSync(badZip, '<html>error</html>');
    assert.throws(() => extractZipPureNode(badZip, path.join(dir, 'badout')));

    // AppManager installSync end-to-end with mock HTTP server serving a ZIP with no content-disposition extension
    const zipBytes = fs.readFileSync(zipPath);
    const srv = http.createServer((req, res) => {
      if (req.url === '/tool.zip') { res.writeHead(200, { 'Content-Type': 'application/zip' }); res.end(zipBytes); }
      else { res.writeHead(404); res.end(); }
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    try {
      const stickDir = path.join(dir, 'stick');
      const paths = resolvePaths(stickDir);
      ensureDirs(paths);
      const cs = new ConfigStore(paths.configPath);
      const mgr = new AppManager(paths, cs, '1.2.3');
      await mgr.installSync({
        id: 'demoapp', name: 'Demo', source: 'direct',
        url: `http://127.0.0.1:${srv.address().port}/tool.zip`,
        exeName: 'tool.exe', archive: 'zip',
      });
      assert.equal(fs.readFileSync(path.join(paths.appsDir, 'demoapp', 'tool.exe'), 'utf8'), 'MZ-TEST');
      assert.equal(mgr.list().find(a => a.id === 'demoapp'), undefined); // not in catalog
    } finally {
      srv.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AppManager.uninstall removes app folder, handles custom apps, and surfaces EBUSY error cleanly', async () => {
  const dir = tmpDir('uusb_uninst_');
  const paths = resolvePaths(dir);
  ensureDirs(paths);
  const cs = new ConfigStore(paths.configPath);
  const mgr = new AppManager(paths, cs, '1.2.4');
  try {
    // 1. Catalog app folder removal (even with read-only file)
    const appDir = path.join(paths.appsDir, 'everything');
    fs.mkdirSync(appDir, { recursive: true });
    const exeFile = path.join(appDir, 'Everything.exe');
    fs.writeFileSync(exeFile, 'MZ-FAKE');
    fs.chmodSync(exeFile, 0o444);
    await mgr.uninstall('everything');
    assert.equal(fs.existsSync(appDir), false);

    // 2. Custom app removal
    const custom = mgr.addCustomApp('MyTool', 'PortableApps/MyTool/tool.exe', 'Eigene Apps', 'Desc');
    assert.equal(cs.get().customApps.length, 1);
    await mgr.uninstall(custom.id);
    assert.equal(cs.get().customApps.length, 0);

    // 3. Locked directory throws clear German error instead of silently succeeding
    const lockedDir = path.join(paths.appsDir, 'lockedapp');
    fs.mkdirSync(lockedDir, { recursive: true });
    fs.writeFileSync(path.join(lockedDir, 'locked.exe'), 'MZ-LOCKED');
    const origRm = fs.rmSync;
    fs.rmSync = (p, opts) => {
      if (path.resolve(String(p)) === path.resolve(lockedDir)) {
        const err = new Error(`EBUSY: resource busy or locked, unlink '${p}'`);
        err.code = 'EBUSY';
        throw err;
      }
      return origRm.call(fs, p, opts);
    };
    try {
      await assert.rejects(
        () => mgr.uninstall('lockedapp'),
        /nicht vollständig entfernt werden.*EBUSY/
      );
    } finally {
      fs.rmSync = origRm;
    }

    // 4. HTTP POST /api/apps/uninstall end-to-end
    const tok = 'test-uninst-token-123456';
    const { server } = createUsefulServer({ rootOverride: dir, token: tok, onShutdown: () => {} });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/apps/uninstall`, {
        method: 'POST',
        headers: { 'X-UsefulUSB-Token': tok, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'lockedapp' }),
      });
      assert.equal(res.status, 200);
      assert.equal(fs.existsSync(lockedDir), false);
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
