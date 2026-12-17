import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

// Same layout as hindsight-docs: the docs are the site, served from the root,
// and the landing page is docs/index.mdx with `slug: /`.
const BASE_URL = (process.env.DOCS_BASE_URL || '/').replace(/\/?$/, '/');
const SITE_URL = (process.env.DOCS_SITE_URL || 'https://flywheel.vectorize.io').replace(/\/$/, '');
const REPO_URL = 'https://github.com/hindsightai/flywheel';

const config: Config = {
  title: 'Hindsight Flywheel',
  tagline: 'Documentation for Hindsight Flywheel',
  favicon: 'img/favicon.png',

  future: {
    v4: true,
    // Rspack and SWC, as in hindsight-docs. The webpack build in 3.9.2 fails
    // against current webpack (ProgressPlugin rejects webpackbar's options).
    experimental_faster: true,
  },

  url: SITE_URL,
  baseUrl: BASE_URL,

  customFields: {
    repoUrl: REPO_URL,
  },

  organizationName: 'vectorize-io',
  projectName: 'hindsight-os',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  // .md pages are plain CommonMark, so UI strings such as `{count}` print as
  // written. Only .mdx pages (the landing page) run as MDX.
  markdown: {
    format: 'detect',
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  headTags: [
    {tagName: 'link', attributes: {rel: 'preconnect', href: 'https://fonts.googleapis.com'}},
    {tagName: 'link', attributes: {rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: 'anonymous'}},
    {
      tagName: 'link',
      attributes: {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap',
        media: 'print',
        onload: "this.media='all'",
      },
    },
  ],

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          routeBasePath: '/',
          breadcrumbs: false,
          editUrl: `${REPO_URL}/edit/develop/flywheel-docs/`,
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themes: [
    [
      '@easyops-cn/docusaurus-search-local',
      {
        hashed: true,
        docsRouteBasePath: '/',
        indexBlog: false,
        highlightSearchTermsOnTargetPage: false,
      },
    ],
  ],

  themeConfig: {
    metadata: [
      {
        name: 'description',
        content: 'Flywheel gives an AI team a business outcome to own, and uses Hindsight memory so the team learns from its own results.',
      },
    ],
    colorMode: {
      defaultMode: 'dark',
      respectPrefersColorScheme: true,
    },
    navbar: {
      logo: {
        alt: 'Flywheel',
        src: 'img/flywheel-wordmark.svg',
        style: {height: '36px'},
      },
      items: [
        {type: 'doc', docId: 'index', position: 'left', label: 'Docs'},
        {href: 'https://hindsight.ai/oss', position: 'left', label: 'Hindsight'},
        {href: REPO_URL, position: 'right', label: 'GitHub'},
      ],
    },
    footer: {
      style: 'light',
      links: [
        {
          title: 'Flywheel',
          items: [
            {label: 'Introduction', to: '/'},
            {label: 'GitHub', href: REPO_URL},
          ],
        },
        {
          title: 'Hindsight',
          items: [
            {label: 'Hindsight docs', href: 'https://hindsight.ai/oss'},
            {label: 'Hindsight on GitHub', href: 'https://github.com/vectorize-io/hindsight'},
          ],
        },
        {
          title: 'Community',
          items: [{label: 'Slack', href: 'https://vectorize.io/slack'}],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} <a href="https://vectorize.io">Vectorize, Inc.</a>`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'json'],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
