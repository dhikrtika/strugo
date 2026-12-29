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
  /Log\.[a-zA-Z]+\(\s*"FileDirectory"\s*,\s*"File name: \$fileName"\s*\)/g;
const URI_ERROR_PATTERN =
  /notifyError\(\s*"cannot retreive absoluteFilePath for \$uri: \$\{e\.message\}"\s*\)/g;
const PRINT_STACK_TRACE_PATTERN =
  /\b[a-zA-Z_][a-zA-Z0-9_]*\.printStackTrace\(\s*\)/g;
const RESIDUAL_FILENAME_LOG_PATTERN = /Log\.[a-zA-Z]+\([^)\n]*fileName[^)\n]*\)/;
const RESIDUAL_PRINT_STACK_TRACE_PATTERN = /\bprintStackTrace\s*\(/;

/**
 * Strips receipt filename, URI, and stack-trace logging from expo-share-intent's Android module.
 */
function sanitizeShareIntentKotlinSource(source) {
  let updated = source.replace(
    FILENAME_LOG_PATTERN,
    '// Privacy: receipt filenames must not be logged.'
  );
  updated = updated.replace(
    URI_ERROR_PATTERN,
    'notifyError("cannot retrieve shared file path")'
  );
  updated = updated.replace(
    PRINT_STACK_TRACE_PATTERN,
    '// Privacy: exception stack traces must not log receipt URIs or paths.'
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
  const targetPath = path.join(appRoot, TARGET_RELATIVE_PATH);
  if (!fs.existsSync(targetPath)) {
    return { patched: false, found: false, targetPath };
  }

  const original = fs.readFileSync(targetPath, 'utf8');
  const sanitized = sanitizeShareIntentKotlinSource(original);

  if (sanitized !== original) {
    fs.writeFileSync(targetPath, sanitized, 'utf8');
    return { patched: true, found: true, targetPath };
  }

  return { patched: false, found: true, targetPath };
}

if (require.main === module) {
  patchShareIntentPrivacy();
}

module.exports = {
  TARGET_RELATIVE_PATH,
  sanitizeShareIntentKotlinSource,
  patchShareIntentPrivacy,
};
