import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitepress';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

const SITE = 'https://stanislavkozachenko.github.io/css-typed-vars/';
const DESCRIPTION = 'Type-safe CSS custom properties: generate typed TypeScript constants from CSS, SCSS and Less variables, with a CLI or a Vite, webpack, Rspack, Rollup or esbuild plugin.';
const IMAGE = 'https://repository-images.githubusercontent.com/1204912196/ef5412c5-0846-4b94-bf5d-811202144eb9';

export default defineConfig({
  lang: 'en-US',
  title: 'css-typed-vars',
  titleTemplate: ':title — css-typed-vars',
  description: DESCRIPTION,
  base: '/css-typed-vars/',
  cleanUrls: true,
  lastUpdated: true,
  sitemap: { hostname: SITE },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/css-typed-vars/logo.svg' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'css-typed-vars' }],
    ['meta', { property: 'og:image', content: IMAGE }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: IMAGE }],
  ],
  // Each page's own address, title and description, for search engines and link previews.
  transformPageData(pageData) {
    const path = pageData.relativePath.replace(/(?:^|\/)index\.md$/, '').replace(/\.md$/, '');
    const title = pageData.frontmatter.layout === 'home' ? pageData.title : `${pageData.title} — css-typed-vars`;
    const description = pageData.description || DESCRIPTION;
    pageData.frontmatter.head ??= [];
    pageData.frontmatter.head.push(
      ['link', { rel: 'canonical', href: SITE + path }],
      ['meta', { property: 'og:url', content: SITE + path }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
    );
  },

  themeConfig: {
    logo: { src: '/logo.svg', alt: 'css-typed-vars', width: 24, height: 24 },
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'CLI', link: '/guide/cli' },
      { text: 'Plugin', link: '/guide/plugin' },
      {
        text: `v${version}`,
        items: [
          { text: 'Changelog', link: 'https://github.com/StanislavKozachenko/css-typed-vars/blob/main/CHANGELOG.md' },
          { text: 'npm', link: 'https://www.npmjs.com/package/css-typed-vars' },
        ],
      },
    ],

    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'Naming conventions', link: '/guide/naming-conventions' },
          { text: 'Supported formats', link: '/guide/supported-formats' },
          { text: 'Design tokens', link: '/guide/design-tokens' },
          { text: 'How it compares', link: '/guide/comparison' },
          { text: 'Migrating', link: '/guide/migrating' },
          { text: 'Recipes', link: '/guide/recipes' },
          { text: 'Troubleshooting', link: '/guide/troubleshooting' },
        ],
      },
      {
        text: 'CLI',
        items: [
          { text: 'Flags & config file', link: '/guide/cli' },
        ],
      },
      {
        text: 'Plugin',
        items: [
          { text: 'Vite, webpack, Rspack, Rollup, esbuild', link: '/guide/plugin' },
          { text: 'ESLint plugin', link: '/guide/eslint' },
        ],
      },
      {
        text: 'API',
        items: [
          { text: 'Usage examples', link: '/guide/usage' },
          { text: 'Programmatic API', link: '/guide/programmatic-api' },
        ],
      },
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/StanislavKozachenko/css-typed-vars' },
      { icon: 'npm', link: 'https://www.npmjs.com/package/css-typed-vars' },
    ],

    search: {
      provider: 'local',
    },

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © Stanislav Kozachenko',
    },

    editLink: {
      pattern: 'https://github.com/StanislavKozachenko/css-typed-vars/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
  },
});
