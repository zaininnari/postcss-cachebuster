import fs from 'fs';
import crypto from 'crypto';
import chalk from 'chalk';

import path from 'node:path';

const CHUNK_SIZE = 1024 * 1024;

function checksum(assetPath, size, algorithm) {
  const hash = crypto.createHash(algorithm);
  if (size <= CHUNK_SIZE) {
    return hash.update(fs.readFileSync(assetPath)).digest('hex');
  }

  const buffer = Buffer.alloc(CHUNK_SIZE);
  const fd = fs.openSync(assetPath, 'r');
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buffer)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const plugin = (opts = {}) => {
  const pattern = /url\((['"])?([^'")]+)(['"])?\)/g;
  // Match a complete URL, including parentheses inside quotes and spaces in CSS escapes.
  const importPattern = /^url\((?:(["'])((?:[^"'\\]|\\[^"'])+)\1|((?:[^"'()\\]|\\[^"'])+))\)/;
  const scheme = /^[a-zA-Z][a-zA-Z\d+.-]*:/;
  // prettier-ignore
  const supportedPropsDefault = [
    'background',
    'background-image',
    'border-image',
    'behavior',
    'src'
  ];

  opts.imagesPath = opts.imagesPath ? process.cwd() + opts.imagesPath : process.cwd();
  opts.cssPath = opts.cssPath ? process.cwd() + opts.cssPath : false;
  opts.type = opts.type || 'mtime';
  opts.paramName = opts.paramName || 'v';
  opts.hashAlgorithm = opts.hashAlgorithm || 'md5';
  opts.supportedProps = opts.supportedProps || supportedPropsDefault;
  opts.additionalProps = opts.additionalProps || [];
  const supportedProps = opts.supportedProps.concat(opts.additionalProps);

  function createCachebuster(assetPath, origPath, cache) {
    const type = opts.type;
    if (typeof type === 'function') {
      return type(assetPath, origPath);
    }

    if (cache.has(assetPath)) {
      return cache.get(assetPath);
    }

    let stats;
    try {
      stats = fs.statSync(assetPath, { throwIfNoEntry: false });
    } catch (error) {
      // Preserve the previous warning for inaccessible paths, e.g. ENAMETOOLONG.
      if (fs.existsSync(assetPath)) throw error;
    }
    if (!stats) {
      console.log('Cachebuster:', chalk.yellow('file unreachable or not exists', assetPath));
      return;
    }

    if (type === 'checksum' && !stats.isFile()) {
      console.log('Cachebuster:', chalk.yellow('not a regular file', assetPath));
      return;
    }

    const cachebuster =
      type === 'checksum' ? checksum(assetPath, stats.size, opts.hashAlgorithm) : stats.mtime.getTime().toString(16);
    cache.set(assetPath, cachebuster);
    return cachebuster;
  }

  const DUMMY_BASE = 'http://localhost';

  function parseAsset(originalUrl, isImport) {
    // Custom import handlers historically receive absolute URLs too.
    const customImport = isImport && typeof opts.type === 'function';
    const input = customImport ? originalUrl : originalUrl.trimStart();
    const isAbsolute = scheme.test(input);
    if (!customImport && (isAbsolute || input.startsWith('//'))) {
      return;
    }

    if (typeof opts.type !== 'function' && input.startsWith('#')) {
      return;
    }

    try {
      const assetUrl = isAbsolute ? new URL(originalUrl) : new URL(originalUrl, DUMMY_BASE);
      if (!customImport && assetUrl.origin !== DUMMY_BASE) {
        return;
      }
      if (!isImport && (assetUrl.pathname.startsWith('//') || assetUrl.pathname.includes(';base64'))) {
        return;
      }
      return { assetUrl, isAbsolute, pathname: decodeURI(assetUrl.pathname) };
    } catch (error) {
      if (error.code !== 'ERR_INVALID_URL' && !(error instanceof URIError)) throw error;
      console.log('Cachebuster:', chalk.yellow('invalid asset URL'));
    }
  }

  return {
    postcssPlugin: 'postcss-cachebuster',
    Once(root) {
      const cache = new Map();
      const cssPath = opts.cssPath || path.dirname(root.source?.input?.file || '');

      function rewriteUrl(match, quote, originalUrl, isImport) {
        const parsed = parseAsset(originalUrl, isImport);
        if (!parsed) return match;

        const { assetUrl, isAbsolute, pathname } = parsed;
        const rootRelative = /^\/(?!\/)/.test(originalUrl);
        // URL pathnames use POSIX separators on every platform.
        const assetPath = path.posix.join(rootRelative ? opts.imagesPath : cssPath, pathname);
        const originPath = rootRelative ? assetUrl.pathname : assetUrl.pathname.substring(1);
        const cachebuster = createCachebuster(assetPath, originPath, cache);
        if (cachebuster) {
          if (typeof opts.type === 'function') {
            assetUrl.pathname = cachebuster;
          } else {
            const prefix = assetUrl.search ? assetUrl.search + '&' : '?';
            assetUrl.search = prefix + opts.paramName + cachebuster;
          }
        }

        let url = assetUrl.href;
        if (!isAbsolute) {
          let outputPath = rootRelative ? assetUrl.pathname : assetUrl.pathname.substring(1);
          // Keep .// relative instead of turning it into a root-relative or external URL.
          if (isImport && typeof opts.type !== 'function' && assetUrl.pathname.startsWith('//')) {
            outputPath = originalUrl.split(/[?#]/, 1)[0];
          }
          url = outputPath + assetUrl.search + assetUrl.hash;
        }
        quote = quote || '"';
        return 'url(' + quote + url + quote + ')';
      }

      root.walkAtRules('import', function (atrule) {
        // Other plugins can leave whitespace and comments in params instead of raws.
        const prefix = atrule.params.match(/^(?:[ \t\n\f\r]|\/\*[\s\S]*?\*\/)*/)[0];
        const params = atrule.params.slice(prefix.length);
        atrule.params =
          prefix +
          params.replace(importPattern, (match, quote, quoted, unquoted) =>
            rewriteUrl(match, quote, quoted ?? unquoted, true),
          );
      });

      root.walkDecls(function (declaration) {
        if (supportedProps.includes(declaration.prop)) {
          declaration.value = declaration.value.replace(pattern, (match, quote, originalUrl) =>
            rewriteUrl(match, quote, originalUrl, false),
          );
        }
      });
    },
  };
};

plugin.postcss = true;

export default plugin;
