interface NodeFsModule {
  existsSync: (targetPath: string) => boolean;
  readFileSync: (targetPath: string, encoding: 'utf8') => string;
}

interface NodePathModule {
  join: (...segments: string[]) => string;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('node:fs') as NodeFsModule;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('node:path') as NodePathModule;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { sanitizeShareIntentKotlinSource, TARGET_RELATIVE_PATH } = require(
  '../../scripts/patch-share-intent-privacy'
) as {
  sanitizeShareIntentKotlinSource: (source: string) => string;
  TARGET_RELATIVE_PATH: string;
};

describe('share-intent native privacy patch', () => {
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
});
