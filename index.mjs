import fs from 'fs';
import crypto from 'crypto';
import chalk from 'chalk';

import path from 'node:path';

/**
 * parsed
 * @typedef {Object} parsed
 * @property {URL} u
 * @property {boolean} isAbsolute
 * @property {boolean} isRootRelativeButNotProtocolRelative
 * @property {string} originalUrl
 */

const plugin = (opts = {}) => {
  const pattern = /url\((['"])?([^'")]+)(['"])?\)/g;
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

  /**
   * @param input {string}
   * @returns {parsed}
   */
  function parseUrlPreserveRelative(input) {
    const isAbsolute = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(input);
    const isRootRelativeButNotProtocolRelative = /^\/(?!\/)/.test(input);
    const u = isAbsolute ? new URL(input) : new URL(input, DUMMY_BASE);
    return { u, isAbsolute, isRootRelativeButNotProtocolRelative, originalUrl: input };
  }

  /**
   * @param parsed {parsed}
   * @returns {string|string}
   */
  function formatUrlPreserveRelative(parsed) {
    const u = parsed.u;
    const isAbsolute = parsed.isAbsolute;
    const isRootRelativeButNotProtocolRelative = parsed.isRootRelativeButNotProtocolRelative;

    if (isAbsolute) {
      return u.toString();
    }
    const url = `${u.pathname}${u.search}${u.hash}`;
    if (!isRootRelativeButNotProtocolRelative) {
      // remove start slash
      return url.substring(1);
    }
    return url;
  }

  return {
    postcssPlugin: 'postcss-cachebuster',
    Once(root) {
      const cache = new Map();
      const inputFile = opts.cssPath || root.source?.input?.file || '';

      root.walkAtRules('import', function walkThroughtImports(atrule) {
        pattern.lastIndex = 0;
        const results = pattern.exec(atrule.params);
        if (!results) return;

        const quote = results[1] || '"';
        const originalUrl = results[2];

        const parsed = parseUrlPreserveRelative(originalUrl);
        updateAssetUrl(parsed.u, inputFile, parsed.isRootRelativeButNotProtocolRelative, cache);

        atrule.params = 'url(' + quote + formatUrlPreserveRelative(parsed) + quote + ')';
      });

      root.walkDecls(function walkThroughtDeclarations(declaration) {
        // only image and font related declarations
        if (supportedProps.indexOf(declaration.prop) === -1) {
          return;
        }

        declaration.value = declaration.value.replace(pattern, function (match, quote, originalUrl) {
          quote = quote || '"';

          const parsed = parseUrlPreserveRelative(originalUrl);
          const assetUrl = parsed.u;

          // only locals
          if (
            assetUrl.toString().indexOf(DUMMY_BASE) !== 0 ||
            parsed.isAbsolute ||
            assetUrl.pathname.indexOf('//') === 0 ||
            assetUrl.pathname.indexOf(';base64') !== -1
          ) {
            return match;
          }

          updateAssetUrl(assetUrl, inputFile, parsed.isRootRelativeButNotProtocolRelative, cache);

          return 'url(' + quote + formatUrlPreserveRelative(parsed) + quote + ')';
        });
      });
    },
  };
};

plugin.postcss = true;

export default plugin;
