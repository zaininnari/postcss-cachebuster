import fs from 'fs';
import crypto from 'crypto';
import chalk from 'chalk';

import path from 'node:path';

const plugin = (opts = {}) => {
  const pattern = /url\((['"])?([^'")]+)(['"])?\)/g;
  const importPattern = new RegExp('^' + pattern.source);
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

    const cachebuster =
      type === 'checksum'
        ? crypto.createHash(opts.hashAlgorithm).update(fs.readFileSync(assetPath)).digest('hex')
        : stats.mtime.getTime().toString(16);
    cache.set(assetPath, cachebuster);
    return cachebuster;
  }

  /**
   * @param assetUrl {URL}
   * @param file {string}
   * @param imagesPath {string}
   * @param isRootRelativeButNotProtocolRelative {boolean}
   * @returns {string}
   */
  function resolveUrl(assetUrl, file, imagesPath, isRootRelativeButNotProtocolRelative) {
    let assetPath = decodeURI(assetUrl.pathname);

    // URL pathname always use '/', so use the POSIX API here to avoid introducing OS-specific path separators.
    const posixPath = path.posix;

    if (isRootRelativeButNotProtocolRelative) {
      assetPath = posixPath.join(imagesPath, assetPath);
    } else {
      assetPath = posixPath.join(opts.cssPath || posixPath.dirname(file), assetPath);
    }
    return assetPath;
  }

  /**
   * @param assetUrl {URL}
   * @param inputFile {string}
   * @param isRootRelativeButNotProtocolRelative {boolean}
   * @param cache {Map<string, string>}
   */
  function updateAssetUrl(assetUrl, inputFile, isRootRelativeButNotProtocolRelative, cache) {
    const assetPath = resolveUrl(assetUrl, inputFile, opts.imagesPath, isRootRelativeButNotProtocolRelative);

    // complete url with cachebuster
    const originPath = isRootRelativeButNotProtocolRelative ? assetUrl.pathname : assetUrl.pathname.substring(1);
    const cachebuster = createCachebuster(assetPath, originPath, cache);
    if (!cachebuster) {
      return;
    }

    if (typeof opts.type === 'function') {
      assetUrl.pathname = cachebuster;
    } else if (assetUrl.search && assetUrl.search.length > 1) {
      assetUrl.search = assetUrl.search + '&' + opts.paramName + cachebuster;
    } else {
      assetUrl.search = '?' + opts.paramName + cachebuster;
    }
  }

  const DUMMY_BASE = 'http://localhost';

  return {
    postcssPlugin: 'postcss-cachebuster',
    Once(root) {
      const cache = new Map();
      const inputFile = opts.cssPath || root.source?.input?.file || '';

      function rewriteUrl(match, quote, originalUrl, customImport) {
        // Custom import handlers historically receive absolute URLs too.
        const input = customImport ? originalUrl : originalUrl.trimStart();
        const isAbsolute = scheme.test(input);
        if (!customImport && (isAbsolute || input.startsWith('//'))) {
          return match;
        }

        const assetUrl = isAbsolute ? new URL(originalUrl) : new URL(originalUrl, DUMMY_BASE);
        if (
          !customImport &&
          (assetUrl.origin !== DUMMY_BASE ||
            assetUrl.pathname.startsWith('//') ||
            assetUrl.pathname.includes(';base64'))
        ) {
          return match;
        }

        const rootRelative = /^\/(?!\/)/.test(originalUrl);
        updateAssetUrl(assetUrl, inputFile, rootRelative, cache);

        let url = assetUrl.href;
        if (!isAbsolute) {
          const pathname = rootRelative ? assetUrl.pathname : assetUrl.pathname.substring(1);
          url = pathname + assetUrl.search + assetUrl.hash;
        }
        quote = quote || '"';
        return 'url(' + quote + url + quote + ')';
      }

      root.walkAtRules('import', function (atrule) {
        atrule.params = atrule.params.replace(importPattern, (match, quote, originalUrl) =>
          rewriteUrl(match, quote, originalUrl, typeof opts.type === 'function'),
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
