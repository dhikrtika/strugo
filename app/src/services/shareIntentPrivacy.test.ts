interface NodeFsModule {
  copyFileSync: (src: string, dest: string) => void;
  existsSync: (targetPath: string) => boolean;
  mkdirSync: (targetPath: string, options?: { recursive?: boolean }) => void;
  mkdtempSync: (prefix: string) => string;
  readFileSync: (targetPath: string, encoding: 'utf8') => string;
  rmSync: (
    targetPath: string,
    options?: { recursive?: boolean; force?: boolean }
  ) => void;
  writeFileSync: (targetPath: string, data: string, encoding: 'utf8') => void;
}

interface NodeOsModule {
  tmpdir: () => string;
}

interface NodePathModule {
  dirname: (targetPath: string) => string;
  join: (...segments: string[]) => string;
  resolve: (...segments: string[]) => string;
}

interface NodeChildProcessModule {
  spawnSync: (
    command: string,
    args: string[],
    options: { encoding: 'utf8' }
  ) => {
    status: number | null;
    stderr: string;
    stdout: string;
  };
}

interface PatchResult {
  patched: boolean;
  found: boolean;
  targetPath: string;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('node:fs') as NodeFsModule;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const os = require('node:os') as NodeOsModule;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('node:path') as NodePathModule;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { spawnSync } = require('node:child_process') as NodeChildProcessModule;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const shareIntentPrivacy = require('../../scripts/patch-share-intent-privacy') as {
  patchShareIntentPrivacy: (appRoot?: string) => PatchResult;
  sanitizeShareIntentKotlinSource: (source: string) => string;
  TARGET_RELATIVE_PATH: string;
};

const {
  patchShareIntentPrivacy,
  sanitizeShareIntentKotlinSource,
  TARGET_RELATIVE_PATH,
} = shareIntentPrivacy;

const UNPATCHED_SOURCE = [
  'fun getFileInfo() {',
  '    Log.d("FileDirectory", "File name: $fileName")',
  '    notifyError("cannot retreive absoluteFilePath for $uri: ${e.message}")',
  '    e.printStackTrace()',
  '}',
].join('\n');

const PATCHED_SOURCE = [
  'fun getFileInfo() {',
  '    // Privacy: receipt filenames must not be logged.',
  '    notifyError("cannot retrieve shared file path")',
  '    // Privacy: exception stack traces must not log receipt URIs or paths.',
  '}',
].join('\n');

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('share-intent native privacy patch', () => {
  const tempDirectories: string[] = [];

  function createAppRoot(packagePresent = true): string {
    const appRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'strugo-share-intent-')
    );
    tempDirectories.push(appRoot);

    if (packagePresent) {
      fs.mkdirSync(path.join(appRoot, 'node_modules', 'expo-share-intent'), {
        recursive: true,
      });
    }

    return appRoot;
  }

  function writeTarget(appRoot: string, source: string): string {
    const targetPath = path.join(appRoot, TARGET_RELATIVE_PATH);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, source, 'utf8');
    return targetPath;
  }

  afterEach(() => {
    for (const directory of tempDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('strips receipt filename, URI, and printStackTrace logging from Kotlin source', () => {
    const sampleSource = [
      'val fileName = cursor.getString(columnIndex)',
      'Log.i("FileDirectory", "File name: $fileName")',
      'e.printStackTrace()',
      'notifyError("cannot retreive absoluteFilePath for $uri: ${e.message}")',
    ].join('\n');

    const sanitized = sanitizeShareIntentKotlinSource(sampleSource);

    expect(sanitized).not.toContain('Log.i("FileDirectory"');
    expect(sanitized).not.toContain('File name: $fileName');
    expect(sanitized).not.toContain('printStackTrace');
    expect(sanitized).not.toContain('$uri');
    expect(sanitized).toContain(
      'notifyError("cannot retrieve shared file path")'
    );
  });

  it('throws loudly if an unexpected Log call referencing fileName remains', () => {
    const unexpectedSource = 'Log.d("CustomTag", "shared=$fileName")';

    expect(() => sanitizeShareIntentKotlinSource(unexpectedSource)).toThrow(
      /still logs fileName/
    );
  });

  it('throws loudly if an unexpected printStackTrace call remains', () => {
    const unexpectedSource = 'e.printStackTrace(System.err)';

    expect(() => sanitizeShareIntentKotlinSource(unexpectedSource)).toThrow(
      /still calls printStackTrace/
    );
  });

  it('guarantees the installed ExpoShareIntentModule.kt does not log receipt filenames or stack traces', () => {
    const modulePath = path.join(process.cwd(), TARGET_RELATIVE_PATH);
    expect(fs.existsSync(modulePath)).toBe(true);

    const installedSource = fs.readFileSync(modulePath, 'utf8');
    expect(installedSource).not.toMatch(
      /Log\.[a-zA-Z]+\([^)\n]*fileName[^)\n]*\)/
    );
    expect(installedSource).not.toContain('File name: $fileName');
    expect(installedSource).not.toMatch(/\bprintStackTrace\s*\(/);
  });

  it('throws loudly when the expo-share-intent package directory is missing', () => {
    const appRoot = createAppRoot(false);

    expect(() => patchShareIntentPrivacy(appRoot)).toThrow(
      /expo-share-intent/
    );
  });

  it('throws loudly when ExpoShareIntentModule.kt has moved or is missing', () => {
    const appRoot = createAppRoot(true);

    expect(() => patchShareIntentPrivacy(appRoot)).toThrow(
      /ExpoShareIntentModule\.kt/
    );
  });

  it('throws loudly when target content is unrecognized', () => {
    const appRoot = createAppRoot(true);
    const targetPath = writeTarget(appRoot, 'package changed\nfun unknown()\n');

    expect(() => patchShareIntentPrivacy(appRoot)).toThrow(
      new RegExp(escapeRegExp(targetPath))
    );
  });

  it('throws loudly when all patch markers exist alongside a residual fileName log', () => {
    const appRoot = createAppRoot(true);
    writeTarget(
      appRoot,
      `${PATCHED_SOURCE}\nLog.d("CustomTag", "shared=$fileName")\n`
    );

    expect(() => patchShareIntentPrivacy(appRoot)).toThrow(
      /still logs fileName/
    );
  });

  it('throws loudly when all patch markers exist alongside a residual printStackTrace call', () => {
    const appRoot = createAppRoot(true);
    writeTarget(appRoot, `${PATCHED_SOURCE}\ne.printStackTrace(System.err)\n`);

    expect(() => patchShareIntentPrivacy(appRoot)).toThrow(
      /still calls printStackTrace/
    );
  });

  it('patches valid unpatched upstream content and writes sanitized output', () => {
    const appRoot = createAppRoot(true);
    const targetPath = writeTarget(appRoot, UNPATCHED_SOURCE);

    const result = patchShareIntentPrivacy(appRoot);
    const output = fs.readFileSync(targetPath, 'utf8');

    expect(result).toEqual({ patched: true, found: true, targetPath });
    expect(output).not.toContain('File name: $fileName');
    expect(output).not.toContain('e.printStackTrace()');
    expect(output).toContain('notifyError("cannot retrieve shared file path")');
  });

  it('is idempotent when the target is already cleanly patched', () => {
    const appRoot = createAppRoot(true);
    const targetPath = writeTarget(appRoot, PATCHED_SOURCE);

    const first = patchShareIntentPrivacy(appRoot);
    const afterFirst = fs.readFileSync(targetPath, 'utf8');
    const second = patchShareIntentPrivacy(appRoot);
    const afterSecond = fs.readFileSync(targetPath, 'utf8');

    expect(first).toEqual({ patched: false, found: true, targetPath });
    expect(second).toEqual({ patched: false, found: true, targetPath });
    expect(afterFirst).toBe(PATCHED_SOURCE);
    expect(afterSecond).toBe(PATCHED_SOURCE);
  });

  it('exits 1 and writes an error to stderr when run as CLI with a missing target', () => {
    const appRoot = createAppRoot(false);
    const scriptDirectory = path.join(appRoot, 'scripts');
    fs.mkdirSync(scriptDirectory, { recursive: true });
    const cliPath = path.join(scriptDirectory, 'patch-share-intent-privacy.js');
    fs.copyFileSync(
      path.resolve(process.cwd(), 'scripts', 'patch-share-intent-privacy.js'),
      cliPath
    );

    const result = spawnSync(process.execPath, [cliPath], { encoding: 'utf8' });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/expo-share-intent/);
  });
});
