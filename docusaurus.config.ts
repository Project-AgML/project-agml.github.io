import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

const config: Config = {
  title: 'AgML',
  tagline: 'Agricultural machine learning, streamlined',
  favicon: 'img/agml/agml-logo.png',

  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  // Set the production url of your site here
  url: 'https://project-agml.github.io',
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: '/',

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'Project-AgML',
  projectName: 'project-agml.github.io',
  deploymentBranch: 'gh-pages',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/Project-AgML/project-agml.github.io/tree/main/AgML/',
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    // Replace with your project's social card
    image: 'img/agml/agml-logo.png',
    colorMode: {
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'AgML',
      logo: {
        alt: 'AgML',
        src: 'img/agml/agml-logo-mark.png',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'agmlSidebar',
          position: 'left',
          label: 'Docs',
        },
        {
          type: 'html',
          position: 'left',
          className: 'navbar__divider',
          value: '<span aria-hidden="true"></span>',
        },
        {to: '/datasets', label: 'Datasets', position: 'left', activeBaseRegex: '^/datasets/?$'},
        {to: '/models', label: 'Models', position: 'left'},
        {to: '/benchmarks', label: 'Benchmarks', position: 'left', activeBaseRegex: '^/(benchmarks|leaderboard)'},
        {
          type: 'html',
          position: 'left',
          className: 'navbar__divider',
          value: '<span aria-hidden="true"></span>',
        },
        {to: '/ag-stats', label: 'Ag Stats', position: 'left'},
        {to: '/datasets/explore', label: 'Explore', position: 'right'},
        {
          href: 'https://github.com/Project-AgML/AgML',
          label: 'View on GitHub',
          position: 'right',
          className: 'navbar__github-button',
        },
      ],
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
