const fs = require('node:fs');
const path = require('node:path');

const TARGET_RELATIVE_PATH = path.join(
  'node_modules',
  'expo-share-intent',
  'android',
  'src',
  'main',
  'java',
  'expo',
  'modules',
  'shareintent',
  'ExpoShareIntentModule.kt'
);

const FILENAME_LOG_PATTERN =
  /Log\.[a-zA-Z]+\(\s*"FileDirectory"\s*,\s*"File name: \$fileName"\s*\)/;
const URI_ERROR_PATTERN =
  /notifyError\(\s*"cannot retreive absoluteFilePath for \$uri: \$\{e\.message\}"\s*\)/;
const PRINT_STACK_TRACE_PATTERN =
  /\b[a-zA-Z_][a-zA-Z0-9_]*\.printStackTrace\(\s*\)/;
const RESIDUAL_FILENAME_LOG_PATTERN = /Log\.[a-zA-Z]+\([^)\n]*fileName[^)\n]*\)/;
const RESIDUAL_PRINT_STACK_TRACE_PATTERN = /\bprintStackTrace\s*\(/;

const FILENAME_PATCH_MARKER =
  '// Privacy: receipt filenames must not be logged.';
const URI_PATCH_MARKER =
  'notifyError("cannot retrieve shared file path")';
const STACK_TRACE_PATCH_MARKER =
  '// Privacy: exception stack traces must not log receipt URIs or paths.';

/**
 * Strips receipt filename, URI, and stack-trace logging from expo-share-intent's Android module.
 */
function sanitizeShareIntentKotlinSource(source) {
  let updated = source.replace(
    new RegExp(FILENAME_LOG_PATTERN.source, 'g'),
    FILENAME_PATCH_MARKER
  );
  updated = updated.replace(
    new RegExp(URI_ERROR_PATTERN.source, 'g'),
    URI_PATCH_MARKER
  );
  updated = updated.replace(
    new RegExp(PRINT_STACK_TRACE_PATTERN.source, 'g'),
    STACK_TRACE_PATCH_MARKER
  );

  if (RESIDUAL_FILENAME_LOG_PATTERN.test(updated)) {
    throw new Error(
      'expo-share-intent still logs fileName after privacy sanitization; update scripts/patch-share-intent-privacy.js.'
    );
  }

  if (RESIDUAL_PRINT_STACK_TRACE_PATTERN.test(updated)) {
    throw new Error(
      'expo-share-intent still calls printStackTrace() after privacy sanitization; update scripts/patch-share-intent-privacy.js.'
    );
  }

  return updated;
}

function patchShareIntentPrivacy(appRoot = path.resolve(__dirname, '..')) {
  const packagePath = path.join(appRoot, 'node_modules', 'expo-share-intent');

  if (!fs.existsSync(packagePath)) {
    throw new Error(
      `Missing expo-share-intent package at "${packagePath}".`
    );
  }

  const targetPath = path.join(appRoot, TARGET_RELATIVE_PATH);
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Missing expected target file at "${targetPath}".`);
  }

  const original = fs.readFileSync(targetPath, 'utf8');
  const isPatched =
    original.includes(FILENAME_PATCH_MARKER) &&
    original.includes(URI_PATCH_MARKER) &&
    original.includes(STACK_TRACE_PATCH_MARKER);
  const isUnpatched =
    FILENAME_LOG_PATTERN.test(original) &&
    URI_ERROR_PATTERN.test(original) &&
    PRINT_STACK_TRACE_PATTERN.test(original);

  if (!isPatched && !isUnpatched) {
    throw new Error(
      `Unrecognized expo-share-intent content in "${targetPath}": it does not match the expected unpatched snippets or the already-patched privacy result.`
    );
  }

  const sanitized = sanitizeShareIntentKotlinSource(original);

  if (sanitized !== original) {
    fs.writeFileSync(targetPath, sanitized, 'utf8');
    return { patched: true, found: true, targetPath };
  }

  return { patched: false, found: true, targetPath };
}

if (require.main === module) {
  try {
    patchShareIntentPrivacy();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  TARGET_RELATIVE_PATH,
  sanitizeShareIntentKotlinSource,
  patchShareIntentPrivacy,
};
