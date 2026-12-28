# PostCSS Cachebuster [![Test](https://github.com/zaininnari/postcss-cachebuster/actions/workflows/test.yml/badge.svg)](https://github.com/zaininnari/postcss-cachebuster/actions/workflows/test.yml)

This project is a fork of https://github.com/glebmachine/postcss-cachebuster.

- Package name: `@zaininnari/postcss-cachebuster`
- This fork focuses on keeping the plugin working on modern Node.js/PostCSS.

This [PostCSS] plugin adds a cachebuster to local asset URLs using each file's modification time by default.

## Install

```bash
npm i -D @zaininnari/postcss-cachebuster
```

## Usage

```js
import postcss from 'postcss';
import cachebuster from '@zaininnari/postcss-cachebuster';

const result = await postcss([
  cachebuster({
    imagesPath: '/public',
    cssPath: '/public/css',
  }),
]).process(css, { from: undefined });

result.css;
```

The example resolves root-relative URLs from `public/` and relative URLs from `public/css/` under the working directory.
Use root-relative URLs for assets outside the CSS directory. The plugin normalizes away leading `../` segments before
resolving relative paths.

## Input css example

```css
@import url('/css/styles.css');
.foo {
  background-image: url('/images/index/logo.png');
  behavior: url('/behaviors/backgroundsize.min.htc');
}
@font-face {
  font-family: 'My font';
  src: url('fonts/myfont.ttf');
}
```

## Output css example

```css
@import url('/css/styles.css?v66f22a33fff');
.foo {
  background-image: url('/images/index/logo.png?v14f32a475b8');
  behavior: url('/behaviors/backgroundsize.min.htc?v15f55a666c2');
}
@font-face {
  font-family: 'My font';
  src: url('fonts/myfont.ttf?v32f14a88dcf');
}
```

## Configure

```js
import postcss from 'postcss';
import cachebuster from '@zaininnari/postcss-cachebuster';

postcss([
  cachebuster({
    imagesPath: '/public',
    cssPath: '/public/css',
  }),
]);
```

See [PostCSS] docs for examples for your environment.

[PostCSS]: https://postcss.org/

## Options

- `cssPath` - directory for relative URLs. Defaults to the input CSS file's directory, or the working directory if
  `from` is omitted.
- `imagesPath` - directory for root-relative URLs. Defaults to the working directory.
- `type` - define cachebuster type, `mtime` by default, allows: `mtime`, `checksum` (checksum based on a hash algorithm),
  or a function that receives the resolved file path and the URL pathname and returns the replacement pathname.
  The file path can be relative when both `cssPath` and `from` are omitted.
  The built-in modes skip external URLs and reuse results within a single stylesheet. A custom function runs for
  each processed reference, including external `@import url(...)` rules.
- `paramName` - prefix for the cachebuster value added to an asset's query
  string (defaults to `v`). The default of `v` produces URLs like
  `images/horse.jpg?v32f14a88dcf`. You can include an `=` to format it as a
  key/value parameter. For example, setting `paramName` to `v=` could produce
  URLs like `images/horse.jpg?v=32f14a88dcf`.
- `hashAlgorithm` - the hash algorithm to use when `type` is set to `checksum` (defaults to `md5`).
  See the [crypto.createHash()](https://nodejs.org/api/crypto.html#crypto_crypto_createhash_algorithm_options)
  documentation for information about available hash algorithms.
- `additionalProps` - array of additional CSS properties to support
- `supportedProps` - replacement array of supported CSS properties (see below
  for the default list of supported properties).

Start both path options with `/`. The plugin appends them to the working directory.
Symbolic links can point outside those directories.
When processing untrusted CSS, restrict the build process's filesystem access to the assets it needs.

Default supported properties:

- `background`
- `background-image`
- `border-image`
- `behavior`
- `src`

Add to this list by setting the `additionalProps` configuration option.
To add support for `mask-image` properties, for example:

```js
import postcss from 'postcss';
import cachebuster from '@zaininnari/postcss-cachebuster';

postcss([
  cachebuster({
    additionalProps: ['mask-image', '-webkit-mask-image'],
  }),
]);
```

Replace the default list by setting the `supportedProps` configuration option.
To limit the cachbusting to background images only, for example:

```js
import postcss from 'postcss';
import cachebuster from '@zaininnari/postcss-cachebuster';

postcss([
  cachebuster({
    supportedProps: ['background', 'background-image'],
  }),
]);
```

## Contributors

- Gleb Mikheev (https://github.com/glebmachine)
- Graham Bates (https://github.com/grahambates)
- Yusuke Yagyu (https://github.com/gyugyu)
- Jackson Ray Hamilton (https://github.com/jacksonrayhamilton)
