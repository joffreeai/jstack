import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { AVD, Device, LINE_PACKAGE } from '../../lib/android/device.js';
import { AVD_CONFIG, LINE_CERTIFICATES, createTablet, installLine, startAndWait } from '../../lib/android/setup.js';
import { errorPayload } from '../../lib/errors.js';
import { FakeDevice, tempDir } from '../helpers/fake-tablet.js';

const GOOD_CERT = 'b3540529bcfd0123456789abcdef0123456789abcdef0123456789abcdef0123';
const GOOD_CERT_2 = 'd31cd833af6c0123456789abcdef0123456789abcdef0123456789abcdef0123';
const BAD_CERT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PREFIX_ONLY_CERT = 'b3540529bcfdffffffffffffffffffffffffffffffffffffffffffffffffffff';
const SOURCE_STAMP_CERT = '1111111111111111111111111111111111111111111111111111111111111111';

const TEST_CERTS = [
  GOOD_CERT,
  GOOD_CERT_2,
  'e682fe0bcd600123456789abcdef0123456789abcdef0123456789abcdef0123',
  'e6e8036e01230123456789abcdef0123456789abcdef0123456789abcdef0123',
];

function apksignerOut({ v3 = true, certs = [GOOD_CERT], sourceStamp = SOURCE_STAMP_CERT } = {}) {
  const lines = [
    'Verifies',
    'Verified using v1 scheme (JAR signing): false',
    'Verified using v2 scheme (APK Signature Scheme v2): true',
    `Verified using v3 scheme (APK Signature Scheme v3): ${v3}`,
    `Number of signers: ${certs.length}`,
  ];
  certs.forEach((c, i) => {
    lines.push(`Signer #${i + 1} certificate DN: CN=LINE`);
    lines.push(`Signer #${i + 1} certificate SHA-256 digest: ${c}`);
  });
  if (sourceStamp) {
    lines.push('Source Stamp Signer certificate DN: CN=Stamp');
    lines.push(`Source Stamp Signer certificate SHA-256 digest: ${sourceStamp}`);
  }
  return `${lines.join('\n')}\n`;
}

function badgingOut({ pkg = LINE_PACKAGE, versionCode = '160100', versionName = '16.1.0', split = null, nativeCode = null } = {}) {
  const splitPart = split ? ` split='${split}'` : '';
  const vnPart = versionName !== null ? ` versionName='${versionName}'` : '';
  const lines = [`package: name='${pkg}' versionCode='${versionCode}'${vnPart}${splitPart}`];
  if (nativeCode) lines.push(`native-code: ${nativeCode.map((a) => `'${a}'`).join(' ')}`);
  return `${lines.join('\n')}\n`;
}

function makeSdk(t, { withImage = true, buildTools = ['34.0.0', '35.0.1', '9.0.0'] } = {}) {
  const sdk = tempDir('sdk');
  const state = tempDir('state');
  const javaHome = tempDir('jdk');
  t.after(() => {
    fs.rmSync(sdk, { recursive: true, force: true });
    fs.rmSync(state, { recursive: true, force: true });
    fs.rmSync(javaHome, { recursive: true, force: true });
  });
  if (withImage) {
    fs.mkdirSync(path.join(sdk, 'system-images/android-34/default/arm64-v8a'), { recursive: true });
  }
  for (const ver of buildTools) {
    const dir = path.join(sdk, 'build-tools', ver);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'apksigner'), '');
    fs.writeFileSync(path.join(dir, 'aapt'), '');
  }
  fs.mkdirSync(path.join(javaHome, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(javaHome, 'bin/java'), '');
  return { sdk, state, javaHome };
}

test('createTablet: refuses TABLET_EXISTS when ini or avd folder already exists, leaving files intact', async (t) => {
  const { sdk, state } = makeSdk(t);
  const avdHome = tempDir('avd');
  t.after(() => fs.rmSync(avdHome, { recursive: true, force: true }));

  const device = new Device({ sdk, state, run: () => ({ status: 0, stdout: '', stderr: '' }), launch: () => ({ pid: 1, unref() {} }) });

  // Existing .ini
  const ini = path.join(avdHome, `${AVD}.ini`);
  fs.writeFileSync(ini, 'keep-me');
  await assert.rejects(() => createTablet(device, { avdHome }), { code: 'TABLET_EXISTS' });
  assert.equal(fs.readFileSync(ini, 'utf8'), 'keep-me');
  fs.rmSync(ini);

  // Existing .avd directory
  const dir = path.join(avdHome, `${AVD}.avd`);
  fs.mkdirSync(dir);
  await assert.rejects(() => createTablet(device, { avdHome }), { code: 'TABLET_EXISTS' });
});

test('createTablet: refuses TABLET_IMAGE_MISSING with the sdk install command in its action', async (t) => {
  const { sdk, state } = makeSdk(t, { withImage: false });
  const avdHome = tempDir('avd');
  t.after(() => fs.rmSync(avdHome, { recursive: true, force: true }));

  const device = new Device({ sdk, state, run: () => ({ status: 0, stdout: '', stderr: '' }), launch: () => ({ pid: 1, unref() {} }) });
  await assert.rejects(
    () => createTablet(device, { avdHome }),
    (err) => {
      assert.equal(err.code, 'TABLET_IMAGE_MISSING');
      assert.ok(
        errorPayload(err).action.includes(
          '~/Library/Android/sdk/cmdline-tools/latest/bin/android --no-metrics sdk install "system-images;android-34;default;arm64-v8a"',
        ),
      );
      return true;
    },
  );
  assert.equal(fs.existsSync(path.join(avdHome, `${AVD}.ini`)), false);
});

test('createTablet: writes ini and config.ini with 0600/0700, starts, waits until booted, and configures settings', async (t) => {
  const { sdk, state } = makeSdk(t);
  const avdHome = tempDir('avd');
  t.after(() => fs.rmSync(avdHome, { recursive: true, force: true }));

  let bootPolls = 0;
  let started = false;
  const shellCommands = [];
  const device = new Device({
    sdk,
    state,
    launch() {
      started = true;
      return { pid: process.pid, unref() {} };
    },
    run(file, args) {
      if (file === '/bin/ps') return { status: 0, stdout: started ? '/sdk/emulator/emulator\n' : '', stderr: '' };
      if (args[0] === 'devices') {
        return { status: 0, stdout: started ? 'List of devices attached\nemulator-5580\tdevice\n' : 'List of devices attached\n', stderr: '' };
      }
      if (args.at(-1).startsWith('getprop')) {
        bootPolls += 1;
        return { status: 0, stdout: bootPolls >= 2 ? '1\n' : '\n', stderr: '' };
      }
      if (args[2] === 'shell') shellCommands.push(args[3]);
      return { status: 0, stdout: '', stderr: '' };
    },
  });

  const out = await createTablet(device, { avdHome, pollMs: 1, sleep: async () => {} });
  const avdDir = path.join(avdHome, `${AVD}.avd`);
  assert.deepEqual(out, { created: avdDir });

  // Permissions and exact file contents
  assert.equal(fs.statSync(avdDir).mode & 0o777, 0o700);
  const iniPath = path.join(avdHome, `${AVD}.ini`);
  const cfgPath = path.join(avdDir, 'config.ini');
  assert.equal(fs.statSync(iniPath).mode & 0o777, 0o600);
  assert.equal(fs.statSync(cfgPath).mode & 0o777, 0o600);
  assert.equal(
    fs.readFileSync(iniPath, 'utf8'),
    `avd.ini.encoding=UTF-8\npath=${avdDir}\npath.rel=avd/${AVD}.avd\ntarget=android-34\n`,
  );
  assert.equal(fs.readFileSync(cfgPath, 'utf8'), AVD_CONFIG);

  // Boot waited, its watch started, and initial settings applied
  assert.equal(bootPolls, 3);
  const [watch, settings, ...more] = shellCommands;
  assert.deepEqual(more, []);
  assert.match(watch, /svc power shutdown/);
  assert.match(settings, /settings put global window_animation_scale 0/);
  assert.match(settings, /settings put global transition_animation_scale 0/);
  assert.match(settings, /settings put global animator_duration_scale 0/);
  assert.match(settings, /cmd alarm set-timezone Asia\/Taipei/);
});

test('startAndWait: a tablet whose start hangs is turned off, so that the next command starts it anew', async () => {
  let clock = 0;
  const device = new FakeDevice({ running: false, booted: false });
  await assert.rejects(
    () =>
      startAndWait(device, {
        timeoutMs: 5000,
        pollMs: 2000,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      }),
    { code: 'TIMEOUT' },
  );
  assert.equal(device.isRunning(), false);
  assert.equal(device.called('start'), 1);
});

test('startAndWait: a tablet that is just turning itself off is started again, and one that is started only once', async () => {
  const wait = (device, before) => {
    let seconds = 0;
    return startAndWait(device, { now: () => seconds * 1000, sleep: async () => before(device, (seconds += 1)) });
  };
  const boots = (device) => {
    device.booted = false;
    device.onStart = () => (device.bootsAt = 3);
    return device;
  };
  const step = (device, seconds) => {
    if (device.goesOff && seconds === 2) Object.assign(device, { running: false, goesOff: false });
    if (device.bootsAt && --device.bootsAt === 0) device.booted = true;
  };

  const goingOff = boots(new FakeDevice({ running: true }));
  goingOff.goesOff = true;
  const again = await wait(goingOff, step);
  assert.deepEqual([again.started, goingOff.isBooted()], [true, true]);

  // Its watch runs out in the moment between the first look at it and the sign of life.
  const late = new FakeDevice({ running: true });
  const { keepOn } = late;
  late.keepOn = function toLate(options) {
    keepOn.call(this, options);
    if (this.called('keepOn') === 1) Object.assign(boots(this), { goesOff: true });
  };
  assert.equal((await wait(late, step)).started, true);

  const ready = new FakeDevice({ running: true });
  assert.equal((await wait(ready, step)).started, false);
  assert.equal(ready.called('keepOn'), 1);

  const broken = new FakeDevice({ running: false, booted: false });
  await assert.rejects(() => wait(broken, () => (broken.running = false)), { code: 'TIMEOUT' });
  assert.equal(broken.called('start'), 1, 'one that ends at once is not started over and over');
});

function makeInstallRig(t, opts = {}) {
  const { sdk, state, javaHome } = makeSdk(t, opts.sdkOpts);
  const work = tempDir('pkg');
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));

  const calls = [];
  let running = opts.running ?? false;
  let installedVersion = opts.beforeVersion ?? null;
  const afterVersion = opts.afterVersion === undefined ? '16.1.0' : opts.afterVersion;
  let unpackDirSeen = null;
  let unpackModeSeen = null;
  let installed = null;

  const device = new Device({
    sdk,
    state,
    launch() {
      opts.onStart?.();
      running = true;
      return { pid: process.pid, unref() {} };
    },
    run(file, args, runOpts) {
      calls.push({ file, args, opts: runOpts });
      if (file === '/bin/ps') return { status: 0, stdout: running ? '/sdk/emulator/emulator\n' : '', stderr: '' };
      if (file === '/usr/bin/unzip') {
        const dIndex = args.indexOf('-d');
        const dest = args[dIndex + 1];
        unpackDirSeen = dest;
        unpackModeSeen = fs.statSync(dest).mode & 0o777;
        for (const name of opts.zipApks ?? ['base.apk', 'config.arm64_v8a.apk']) {
          fs.writeFileSync(path.join(dest, name), 'fake-apk');
        }
        return { status: 0, stdout: '', stderr: '' };
      }
      if (file.endsWith('/apksigner')) {
        const apk = path.basename(args.at(-1));
        if (opts.apksigner) return opts.apksigner(apk, runOpts);
        return { status: 0, stdout: apksignerOut(), stderr: '' };
      }
      if (file.endsWith('/aapt')) {
        const apk = path.basename(args.at(-1));
        if (opts.aapt) return opts.aapt(apk);
        if (apk === 'base.apk') return { status: 0, stdout: badgingOut({ versionCode: '160100', versionName: '16.1.0' }), stderr: '' };
        return {
          status: 0,
          stdout: badgingOut({ versionCode: '160100', versionName: '', split: 'config.arm64_v8a', nativeCode: ['arm64-v8a'] }),
          stderr: '',
        };
      }
      if (file.endsWith('/adb')) {
        if (args[0] === 'devices') {
          return { status: 0, stdout: running ? 'List of devices attached\nemulator-5580\tdevice\n' : 'List of devices attached\n', stderr: '' };
        }
        if (args.at(-1).startsWith('getprop')) return { status: 0, stdout: '1\n', stderr: '' };
        if (args.includes('install-multiple')) {
          installed = args.filter((a) => a.endsWith('.apk')).map((f) => [path.basename(f), fs.readFileSync(f, 'utf8'), path.dirname(f)]);
          installedVersion = afterVersion;
          return { status: 0, stdout: 'Success\n', stderr: '' };
        }
        if (args[2] === 'shell' && args[3].startsWith(`dumpsys package ${LINE_PACKAGE}`)) {
          if (!installedVersion) return { status: 0, stdout: '', stderr: '' };
          return {
            status: 0,
            stdout: `  versionName=${installedVersion}\n  runtime permissions:\n    android.permission.POST_NOTIFICATIONS: granted=false\n    android.permission.CAMERA: granted=false\n`,
            stderr: '',
          };
        }
        return { status: 0, stdout: '', stderr: '' };
      }
      throw new Error(`unexpected tool call: ${file} ${args.join(' ')}`);
    },
  });

  const xapk = path.join(work, 'line.xapk');
  fs.writeFileSync(xapk, 'fake-zip');
  return {
    device,
    sdk,
    state,
    javaHome,
    work,
    xapk,
    calls,
    unpackDirSeen: () => unpackDirSeen,
    unpackModeSeen: () => unpackModeSeen,
    installed: () => installed,
  };
}

test('installLine: all good from .xapk (updates existing LINE without uninstall, cleans up unpack dir, picks newest build-tools)', async (t) => {
  const rig = makeInstallRig(t, { beforeVersion: '15.9.0', afterVersion: '16.1.0' });
  const res = await installLine(rig.device, rig.xapk, {
    env: { JAVA_HOME: rig.javaHome, PATH: '/usr/bin' },
    certificates: TEST_CERTS,
    sleep: async () => {},
  });

  assert.deepEqual(res, { before: '15.9.0', line: '16.1.0' });
  assert.equal(rig.unpackModeSeen(), 0o700);
  assert.equal(fs.existsSync(rig.unpackDirSeen()), false);
  assert.ok(rig.unpackDirSeen().startsWith(rig.state));

  // Newest build-tools (35.0.1 over 34.0.0 and 9.0.0) and JAVA_HOME passed to apksigner
  const signerCall = rig.calls.find((c) => c.file.endsWith('/apksigner'));
  assert.equal(signerCall.file, path.join(rig.sdk, 'build-tools/35.0.1/apksigner'));
  assert.equal(signerCall.opts.env.JAVA_HOME, rig.javaHome);

  // unzip exact flags
  const unzipCall = rig.calls.find((c) => c.file === '/usr/bin/unzip');
  assert.deepEqual(unzipCall.args.slice(0, 5), ['-j', '-o', '-qq', rig.xapk, '*.apk']);

  // install-multiple -r with 5 minute timeout, never uninstall
  const installCall = rig.calls.find((c) => c.args.includes('install-multiple'));
  assert.ok(installCall.args.includes('-r'));
  assert.equal(installCall.opts.timeout, 300_000);
  assert.equal(
    rig.calls.some((c) => c.args.includes('uninstall')),
    false,
  );

  // settlePermissions ran after install
  const pmCall = rig.calls.find((c) => c.args[2] === 'shell' && c.args[3].includes('pm grant'));
  assert.ok(pmCall);
  assert.match(pmCall.args[3], /POST_NOTIFICATIONS/);
  assert.match(pmCall.args[3], /CAMERA user-fixed/);
});

test('installLine: installs the files it checked, even when the ones it was given change in the meantime', async (t) => {
  for (const input of ['folder', 'single .apk']) {
    const work = tempDir('given');
    t.after(() => fs.rmSync(work, { recursive: true, force: true }));
    const files = input === 'folder' ? ['base.apk', 'config.arm64_v8a.apk'] : ['base.apk'];
    const write = (text) => files.forEach((name) => fs.writeFileSync(path.join(work, name), `${text} ${name}`));
    write('good');
    fs.writeFileSync(path.join(work, 'notes.txt'), 'not a package');

    const checked = [];
    const rig = makeInstallRig(t, {
      onStart: () => write('swapped'), // after the checks, while the tablet starts
      ...(input === 'folder' ? {} : { aapt: () => ({ status: 0, stdout: badgingOut({ nativeCode: ['arm64-v8a'] }), stderr: '' }) }),
    });
    const { run } = rig.device;
    rig.device.run = (file, args, opts) => {
      if (file.endsWith('/apksigner')) checked.push(args.at(-1));
      return run(file, args, opts);
    };
    await installLine(rig.device, input === 'folder' ? work : path.join(work, 'base.apk'), {
      env: { JAVA_HOME: rig.javaHome },
      certificates: TEST_CERTS,
      sleep: async () => {},
    });

    assert.deepEqual(rig.installed().map(([name, text]) => `${name}: ${text}`), files.map((name) => `${name}: good ${name}`), input);
    assert.deepEqual(checked, rig.installed().map(([name, , dir]) => path.join(dir, name)), 'the same files were checked');
    const [, , dir] = rig.installed()[0];
    assert.ok(dir.startsWith(rig.state));
    assert.equal(fs.existsSync(dir), false, 'the copy is gone');
    assert.equal(fs.readFileSync(path.join(work, 'base.apk'), 'utf8'), 'swapped base.apk', 'the given files are left alone');
  }
});

test('installLine: refuses a folder without packages and a file of another kind, before the tablet is started', async (t) => {
  const rig = makeInstallRig(t);
  const empty = path.join(rig.work, 'empty');
  fs.mkdirSync(empty);
  const text = path.join(rig.work, 'line.txt');
  fs.writeFileSync(text, 'not a package');
  for (const given of [empty, text]) {
    await assert.rejects(() => installLine(rig.device, given, { env: { JAVA_HOME: rig.javaHome }, certificates: TEST_CERTS }), { code: 'LINE_PACKAGE_REFUSED' });
  }
  assert.deepEqual(rig.calls, []);
  assert.deepEqual(fs.readdirSync(rig.state), []);
});

test('installLine: Homebrew Java is used when JAVA_HOME is unset', async (t) => {
  const rig = makeInstallRig(t, {
    beforeVersion: null,
    afterVersion: '16.1.0',
    aapt: () => ({ status: 0, stdout: badgingOut({ nativeCode: ['arm64-v8a'] }), stderr: '' }),
  });
  const singleApk = path.join(rig.work, 'line.apk');
  fs.writeFileSync(singleApk, 'fake-apk');

  const res = await installLine(rig.device, singleApk, {
    env: { PATH: '/usr/bin' },
    homebrewJava: rig.javaHome,
    certificates: TEST_CERTS,
    sleep: async () => {},
  });
  assert.deepEqual(res, { before: null, line: '16.1.0' });
  const signerCall = rig.calls.find((c) => c.file.endsWith('/apksigner'));
  assert.equal(signerCall.opts.env.JAVA_HOME, rig.javaHome);
  assert.equal(
    rig.calls.some((c) => c.file === '/usr/bin/unzip'),
    false,
  );
});

test('installLine: missing build-tools or missing Java fails with TABLET_TOOLS_MISSING', async (t) => {
  const noTools = makeInstallRig(t, { sdkOpts: { buildTools: [] } });
  await assert.rejects(
    () => installLine(noTools.device, noTools.xapk, { env: { JAVA_HOME: noTools.javaHome }, certificates: TEST_CERTS }),
    { code: 'TABLET_TOOLS_MISSING' },
  );

  const noJava = makeInstallRig(t);
  await assert.rejects(
    () =>
      installLine(noJava.device, noJava.xapk, {
        env: {},
        homebrewJava: path.join(noJava.work, 'missing-jdk'),
        certificates: TEST_CERTS,
      }),
    { code: 'TABLET_TOOLS_MISSING' },
  );
});

test('installLine: refuses unknown certificate, prefix-only match, two certs with one unknown, and missing v3', async (t) => {
  const cases = [
    { name: 'unknown cert', out: apksignerOut({ certs: [BAD_CERT] }) },
    { name: 'prefix-only 12-hex match', out: apksignerOut({ certs: [PREFIX_ONLY_CERT] }) },
    { name: 'two certs, one unknown', out: apksignerOut({ certs: [GOOD_CERT, BAD_CERT] }) },
    { name: 'no v3 scheme', out: apksignerOut({ v3: false, certs: [GOOD_CERT] }) },
    { name: 'no signer cert lines (source stamp only)', out: apksignerOut({ certs: [] }) },
  ];

  for (const c of cases) {
    const rig = makeInstallRig(t, { apksigner: () => ({ status: 0, stdout: c.out, stderr: '' }) });
    await assert.rejects(
      () => installLine(rig.device, rig.xapk, { env: { JAVA_HOME: rig.javaHome }, certificates: TEST_CERTS }),
      { code: 'LINE_PACKAGE_REFUSED' },
      c.name,
    );
    // Unpacked folder must be removed on refusal, and adb must never be called
    assert.equal(fs.existsSync(rig.unpackDirSeen()), false, `${c.name}: temp folder leaked`);
    assert.equal(
      rig.calls.some((call) => call.file.endsWith('/adb')),
      false,
      `${c.name}: adb called despite refusal`,
    );
  }

  // Without a list of its own, installLine accepts LINE's four published certificates, and only these.
  assert.equal(new Set(LINE_CERTIFICATES).size, 4);
  for (const cert of [...LINE_CERTIFICATES, GOOD_CERT]) {
    const rig = makeInstallRig(t, { apksigner: () => ({ status: 0, stdout: apksignerOut({ certs: [cert] }), stderr: '' }) });
    const done = installLine(rig.device, rig.xapk, { env: { JAVA_HOME: rig.javaHome }, sleep: async () => {} });
    if (cert === GOOD_CERT) await assert.rejects(done, { code: 'LINE_PACKAGE_REFUSED' });
    else assert.equal((await done).line, '16.1.0');
  }
});

test('installLine: refuses another package, two bases, mismatched split versionCode, and 32-bit only', async (t) => {
  const cases = [
    {
      name: 'another package',
      aapt: () => ({ status: 0, stdout: badgingOut({ pkg: 'com.example.other', nativeCode: ['arm64-v8a'] }), stderr: '' }),
    },
    {
      name: 'two bases',
      aapt: () => ({ status: 0, stdout: badgingOut({ nativeCode: ['arm64-v8a'] }), stderr: '' }),
    },
    {
      name: 'split versionCode mismatch',
      aapt: (apk) =>
        apk === 'base.apk'
          ? { status: 0, stdout: badgingOut({ versionCode: '160100', versionName: '16.1.0' }), stderr: '' }
          : { status: 0, stdout: badgingOut({ versionCode: '160200', versionName: '', split: 'config.arm64_v8a', nativeCode: ['arm64-v8a'] }), stderr: '' },
    },
    {
      name: '32-bit only',
      aapt: (apk) =>
        apk === 'base.apk'
          ? { status: 0, stdout: badgingOut({ versionCode: '160100', versionName: '16.1.0' }), stderr: '' }
          : { status: 0, stdout: badgingOut({ versionCode: '160100', versionName: '', split: 'config.armeabi_v7a', nativeCode: ['armeabi-v7a'] }), stderr: '' },
    },
  ];

  for (const c of cases) {
    const rig = makeInstallRig(t, { aapt: c.aapt });
    await assert.rejects(
      () => installLine(rig.device, rig.xapk, { env: { JAVA_HOME: rig.javaHome }, certificates: TEST_CERTS }),
      { code: 'LINE_PACKAGE_REFUSED' },
      c.name,
    );
    assert.equal(fs.existsSync(rig.unpackDirSeen()), false, `${c.name}: temp folder leaked`);
    assert.equal(
      rig.calls.some((call) => call.file.endsWith('/adb')),
      false,
      `${c.name}: adb called despite refusal`,
    );
  }
});

test('installLine: wrong version after install throws TABLET_FAILED and skips settlePermissions', async (t) => {
  const rig = makeInstallRig(t, { beforeVersion: '15.9.0', afterVersion: '15.9.0' });
  await assert.rejects(
    () =>
      installLine(rig.device, rig.xapk, {
        env: { JAVA_HOME: rig.javaHome },
        certificates: TEST_CERTS,
        sleep: async () => {},
      }),
    { code: 'TABLET_FAILED' },
  );
  assert.equal(fs.existsSync(rig.unpackDirSeen()), false);
  assert.equal(
    rig.calls.some((c) => c.args[2] === 'shell' && c.args[3].includes('pm grant')),
    false,
  );
});
