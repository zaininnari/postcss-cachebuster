import postcss from 'postcss';
import path from 'node:path';
import fs from 'fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import chalk from 'chalk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import plugin from '../index.mjs';

const assert = async function (input, output, opts, expectations) {
  const result = await postcss([plugin(opts)]).process(input, { from: undefined });
  expect(result.css).toEqual(output);
  expect(result.warnings()).toHaveLength(0);
  if (expectations) {
    expectations();
  }
};

describe('postcss-cachebuster', function () {
  const horseMtime = fs.statSync('./test/files/horse.jpg').mtime.getTime().toString(16);
  const horseWithSpacesMtime = fs.statSync('./test/files/horse with spaces.jpg').mtime.getTime().toString(16);
  const fontMtime = fs.statSync('./test/files/opensansbold.ttf').mtime.getTime().toString(16);
  const htcMtime = fs.statSync('./test/files/backgroundsize.htc').mtime.getTime().toString(16);
  const cssMtime = fs.statSync('./test/css/styles.css').mtime.getTime().toString(16);

  afterEach(function () {
    vi.restoreAllMocks();
  });

  it('Process image, with relative path', async function () {
    await assert(
      'a { background-image : url("files/horse.jpg"); }',
      'a { background-image : url("files/horse.jpg?v' + horseMtime + '"); }',
      { cssPath: '/test/' },
    );
  });

  it('Process image, with absolute path', async function () {
    await assert(
      'a { background-image : url("/files/horse.jpg"); }',
      'a { background-image : url("/files/horse.jpg?v' + horseMtime + '"); }',
      { imagesPath: '/test/' },
    );
  });

  it('Process image, with spaces in name', async function () {
    await assert(
      'a { background-image : url("/files/horse with spaces.jpg"); }',
      'a { background-image : url("/files/horse%20with%20spaces.jpg?v' + horseWithSpacesMtime + '"); }',
      { imagesPath: '/test/' },
    );
  });

  it('Skip base64 images', async function () {
    await assert(
      'a { background-image : url("data:image/png;base64,iVBORw0"); }',
      'a { background-image : url("data:image/png;base64,iVBORw0"); }',
      { imagesPath: '/test/' },
    );
  });

  it('Keep malformed URLs and continue processing valid references', async function () {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const invalid = '@import url("sale50%.css") screen;a{background:url(%FF),url("files/horse.jpg")}';
    await assert(invalid, invalid.replace('horse.jpg', 'horse.jpg?v' + horseMtime), { cssPath: '/test/' });
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('Skip an invalid import URL before calling the custom type', async function () {
    const type = vi.fn();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const input = '@import url("https://[bad") print;';
    await assert(input, input, { type });
    expect(type).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith('Cachebuster:', chalk.yellow('invalid asset URL'));
  });

  it.each(['mtime', 'checksum'])('Skip fragment-only references before accessing files (%s)', async function (type) {
    const stat = vi.spyOn(fs, 'statSync');
    const input = 'a{background:url(#mask),url("#other")}';
    await assert(input, input, { type, cssPath: '/test/' });
    expect(stat).not.toHaveBeenCalled();
  });

  it('Do not read directories when calculating checksums', async function () {
    const read = vi.spyOn(fs, 'readFileSync');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const input = 'a{background:url("files/")}';
    await assert(input, input, { type: 'checksum', cssPath: '/test/' });
    expect(read).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('Propagate errors from a custom type', function () {
    const type = () => {
      throw new URIError('custom type failed');
    };
    const result = postcss([plugin({ type })]).process('a{background:url(x.jpg)}', { from: undefined });
    expect(() => result.css).toThrow('custom type failed');
  });

  it('Skip unresolved images', async function () {
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(function () {});
    await assert(
      'a { background-image : url("there/is/no/image.jpg"); }',
      'a { background-image : url("there/is/no/image.jpg"); }',
      { imagesPath: '/test/' },
      function () {
        expect(consoleLogSpy).toHaveBeenCalledExactlyOnceWith(
          'Cachebuster:',
          chalk.yellow('file unreachable or not exists', 'there/is/no/image.jpg'),
        );
      },
    );
  });

  it('Process font file', async function () {
    await assert(
      'a { src : url("files/opensansbold.ttf"); }',
      'a { src : url("files/opensansbold.ttf?v' + fontMtime + '"); }',
      { cssPath: '/test/' },
    );
  });

  it('Keep the missing file warning when the filesystem rejects the path', async function () {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(fs, 'statSync').mockImplementationOnce(() => {
      throw new Error('ENAMETOOLONG');
    });
    vi.spyOn(fs, 'existsSync').mockReturnValueOnce(false);
    const input = 'a{background:url("missing.jpg")}';
    await assert(input, input);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Cachebuster:',
      chalk.yellow('file unreachable or not exists', 'missing.jpg'),
    );
  });

  it('Process .htc file', async function () {
    await assert(
      'a { behavior : url("files/backgroundsize.htc"); }',
      'a { behavior : url("files/backgroundsize.htc?v' + htcMtime + '"); }',
      { cssPath: '/test/' },
    );
  });

  it('Add cachebuster to import css file', async function () {
    await assert('@import url("/css/styles.css");', '@import url("/css/styles.css?v' + cssMtime + '");', {
      imagesPath: '/test/',
    });
  });

  it.each(['mtime', 'checksum'])('Leave external URLs untouched without filesystem access (%s)', async function (type) {
    const stat = vi.spyOn(fs, 'statSync');
    const input = [
      '@import url("https://cdn.example.org/styles.css") print;',
      '@import url(//cdn.example.org/styles.css) screen;',
      '@import url(data:text/css,body%7B%7D);',
      'a{background:url(//localhost.example.org/styles.css),url(https://example.org/x),url(data:image/png;base64,abc)}',
    ].join('\n');
    await assert(input, input, { type, cssPath: '/test/css' });
    expect(stat).not.toHaveBeenCalled();
  });

  it('Keep import conditions and only rewrite the imported URL', async function () {
    const conditions = ' layer(theme) supports(display: grid) screen and (min-width: 30em);';
    await assert(
      '@import url("/css/styles.css")' + conditions,
      `@import url("/css/styles.css?v${cssMtime}")` + conditions,
      { imagesPath: '/test/' },
    );
  });

  it.each(['"', "'"])('Keep closing parentheses inside %s-quoted import URLs', function (quote) {
    const input = `@import url(${quote}styles.css?theme=(dark)#x${quote}) print; .after{color:red}`;
    const result = postcss([plugin({ cssPath: '/test/css' })]).process(input, { from: undefined });
    expect(result.css).toBe(input.replace('#x', `&v${cssMtime}#x`));
    expect(postcss.parse(result.css).nodes).toHaveLength(2);
  });

  it('Keep the complete filename when a quoted import path contains parentheses', async function () {
    const type = vi.fn(() => 'versioned.css');
    await assert('@import url("theme (dark).css");', '@import url("versioned.css");', { type });
    expect(type).toHaveBeenCalledExactlyOnceWith('theme (dark).css', 'theme%20(dark).css');
  });

  it.each(['　styles.css', '資料　見本.css', 'theme\u00a0light.css'])(
    'Keep non-ASCII whitespace in the import filename %s',
    async function (filename) {
      const type = vi.fn(() => 'changed.css');
      await assert('@import url( ' + filename + ' );', '@import url("changed.css");', { type });
      expect(type).toHaveBeenCalledExactlyOnceWith(filename, encodeURI(filename));
    },
  );

  it.each(['my\\ file.css', 'my\\20 file.css'])('Keep invoking the custom type for %s', async function (filename) {
    const type = vi.fn(() => 'changed.css');
    await assert('@import url(' + filename + ');', '@import url("changed.css");', { type });
    expect(type).toHaveBeenCalledOnce();
  });

  it('Leave previously unsupported whitespace around a quoted import path untouched', async function () {
    const input = '@import url( "../css/styles.css" ) screen;';
    await assert(input, input, { cssPath: '/test/css' });
  });

  it('Leave imports with embedded quotes untouched', async function () {
    const input = `@import url("../theme's.css");@import url('../theme"dark.css');`;
    const type = vi.fn();
    await assert(input, input, { type });
    expect(type).not.toHaveBeenCalled();
  });

  it.each([' ', '/* url(ignore.css) */', ' \n/* a */ /* b */ '])(
    'Preserve the prefix %j of an import created by another plugin',
    function (prefix) {
      const params = prefix + 'url(styles.css) layer(theme)';
      const root = postcss.root({ nodes: [postcss.atRule({ name: 'import', params })] });
      const type = vi.fn(() => 'changed.css');
      const result = postcss([plugin({ type })]).process(root, { from: undefined });
      expect(result.root.first.params).toBe(prefix + 'url("changed.css") layer(theme)');
      expect(type).toHaveBeenCalledExactlyOnceWith('styles.css', 'styles.css');
    },
  );

  it('Only rewrite a complete leading URL in an import', function () {
    const type = vi.fn();
    for (const params of ['"other.css" supports(background: url(x))', 'url("incomplete.css) screen']) {
      const root = postcss.root({ nodes: [postcss.atRule({ name: 'import', params })] });
      const result = postcss([plugin({ type })]).process(root, { from: undefined });
      expect(result.root.first.params).toBe(params);
    }
    expect(type).not.toHaveBeenCalled();
  });

  it('Treat ;base64 in a local import filename as part of the path', async function () {
    const stat = vi.spyOn(fs, 'statSync').mockReturnValueOnce({ mtime: new Date(42) });
    await assert('@import url("theme;base64.css");', '@import url("theme;base64.css?v2a");');
    expect(stat).toHaveBeenCalledExactlyOnceWith('theme;base64.css', { throwIfNoEntry: false });
  });

  it.each(['.//styles.css', './//styles.css', '/.//styles.css'])(
    'Keep local import %s local after adding the cachebuster',
    async function (url) {
      await assert(`@import url("${url}?x#y");`, `@import url("${url}?x&v${cssMtime}#y");`, {
        cssPath: '/test/css',
        imagesPath: '/test/css',
      });
    },
  );

  it('Keep skipping protocol-relative localhost URLs in declarations with a custom type', async function () {
    const type = vi.fn();
    const input = 'a{background:url("//localhost:8080/css/styles.css")}';
    await assert(input, input, { type });
    expect(type).not.toHaveBeenCalled();
  });

  it('Keep custom import URL handling', async function () {
    const type = vi.fn(() => 'versioned.css');
    await assert('@import url("https://example.org/a.css");', '@import url("https://example.org/versioned.css");', {
      type,
    });
    expect(type).toHaveBeenCalledExactlyOnceWith('a.css', 'a.css');
  });

  it('Add cachebuster to all imports in the css file', async function () {
    await assert(
      '@import url("/css/styles.css");@import url("/css/styles.css");',
      '@import url("/css/styles.css?v' + cssMtime + '");@import url("/css/styles.css?v' + cssMtime + '");',
      { imagesPath: '/test/' },
    );
  });

  it('Look up the same file once per stylesheet, keeping each query and fragment', function () {
    const processor = postcss([plugin({ imagesPath: '/test/', cssPath: '/test/' })]);
    const exists = vi.spyOn(fs, 'existsSync');
    const stat = vi.spyOn(fs, 'statSync');
    const input = '@import url("/css/styles.css");a{background:url("css/styles.css?x=1#icon")}';
    const output = `@import url("/css/styles.css?v${cssMtime}");a{background:url("css/styles.css?x=1&v${cssMtime}#icon")}`;

    for (let i = 1; i <= 2; i++) {
      expect(processor.process(input, { from: undefined }).css).toBe(output);
      expect(stat).toHaveBeenCalledTimes(i);
      expect(exists).not.toHaveBeenCalled();
    }
  });

  it('Reuse a checksum within a stylesheet and refresh it on the next build', function () {
    const processor = postcss([plugin({ type: 'checksum', cssPath: '/test/' })]);
    const read = vi.spyOn(fs, 'readFileSync').mockReturnValueOnce(Buffer.from('abc'));
    const input = 'a{background:url("files/horse.jpg"),url("files/horse.jpg")}';
    for (const hash of ['900150983cd24fb0d6963f7d28e17f72', 'ac17ceac5567ecf01eab7c474b3b8426']) {
      const url = `url("files/horse.jpg?v${hash}")`;
      expect(processor.process(input, { from: undefined }).css).toBe(`a{background:${url},${url}}`);
    }
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('Call a custom type for every reference, even for the same file', async function () {
    const type = vi.fn().mockReturnValueOnce('first.jpg').mockReturnValueOnce('second.jpg');
    await assert('a{background:url(x.jpg),url(x.jpg)}', 'a{background:url("first.jpg"),url("second.jpg")}', { type });
  });

  it('Change url with function', async function () {
    await assert(
      'a { background-image : url("files/horse.jpg"); }',
      'a { background-image : url("files/horse.abc123.jpg"); }',
      {
        type: function (assetPath, origPath) {
          expect(assetPath).to.equal(path.join(path.dirname(new URL(import.meta.url).pathname), 'files/horse.jpg'));
          expect(origPath).to.equal('files/horse.jpg');
          return 'files/horse.abc123.jpg';
        },
        cssPath: '/test/',
      },
    );
  });

  it('Change url with default checksum', async function () {
    await assert(
      'a { background-image : url("files/horse.jpg"); }',
      'a { background-image : url("files/horse.jpg?vac17ceac5567ecf01eab7c474b3b8426"); }',
      { type: 'checksum', cssPath: '/test/' },
    );
  });

  it('Change url with checksum using specified hash algorithm', async function () {
    await assert(
      'a { background-image : url("files/horse.jpg"); }',
      'a { background-image : url("files/horse.jpg?v8a88fc3de434b972f5bebdcd33474cc2259310c1"); }',
      { type: 'checksum', hashAlgorithm: 'sha1', cssPath: '/test/' },
    );
  });

  it('Hash large files in bounded reads and close the file on failure before retrying', function () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cachebuster-'));
    const file = path.join(dir, 'image.bin');
    const processor = postcss([plugin({ type: 'checksum', hashAlgorithm: 'sha256' })]);
    const build = () => processor.process('a{background:url(image.bin)}', { from: path.join(dir, 'styles.css') }).css;
    const chunkSize = 1024 * 1024;
    try {
      for (const size of [chunkSize - 1, chunkSize, chunkSize + 1, 2 * chunkSize]) {
        const data = Buffer.alloc(size, 42);
        data[size - 1] = 99;
        fs.writeFileSync(file, data);
        const hash = createHash('sha256').update(data).digest('hex');
        expect(build()).toBe(`a{background:url("image.bin?v${hash}")}`);
      }

      const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      const readSync = fs.readSync;
      const read = vi.spyOn(fs, 'readSync');
      const close = vi.spyOn(fs, 'closeSync');
      read.mockImplementationOnce(readSync).mockImplementationOnce(() => {
        throw new Error('read failed');
      });
      expect(build).toThrow('read failed');
      expect(close).toHaveBeenCalledExactlyOnceWith(read.mock.calls[0][0]);
      expect(build()).toBe(`a{background:url("image.bin?v${hash}")}`);
      expect(read.mock.calls.every(([, buffer]) => buffer.length <= chunkSize)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('Skip unrecognized CSS property', async function () {
    await assert('a { mask-image : url("/files/horse.jpg"); }', 'a { mask-image : url("/files/horse.jpg"); }', {
      imagesPath: '/test/',
    });
  });

  it('Add cachebuster for additional specified CSS property', async function () {
    await assert(
      'a { mask-image : url("/files/horse.jpg"); }',
      'a { mask-image : url("/files/horse.jpg?v' + horseMtime + '"); }',
      { imagesPath: '/test/', additionalProps: ['mask-image'] },
    );
  });
});
