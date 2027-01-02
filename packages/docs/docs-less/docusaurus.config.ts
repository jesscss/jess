import type { Config } from '@docusaurus/types';
import { themes } from 'prism-react-renderer';
import { execSync } from 'node:child_process';

/** The versions on npm now, to label the two sets of docs. */
function published(): { latest: string; alpha: string } {
  try {
    const tags: { latest: string; alpha: string } = JSON.parse(
      execSync('npm view less dist-tags --json', { stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).toString()
    );
    return tags;
  } catch {
    return { latest: '4.x', alpha: '5.0 alpha' };
  }
}

const { latest, alpha } = published();

/** The docs of the version `npm install less` gives, shown at `/docs`. */
const RELEASED = '4.x';

export default {
  future: {
    /* Not `v4: true`: its cascade layers make the theme's styles win over `custom.css`. */
    v4: { removeLegacyPostBuildHeadAttribute: true }
  },
  title: 'Less',
  tagline: 'It\'s CSS, with just a little more.',
  favicon: 'img/favicon.ico',
  customFields: {
    siteAudience: 'less'
  },
  url: 'https://lesscss.org',
  baseUrl: '/',
  trailingSlash: false,
  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',
  markdown: {
    /* `.md` is CommonMark; the pages shared with the Jess site are `.mdx`. */
    format: 'detect'
  },
  organizationName: 'less',
  projectName: 'less.github.io',
  themeConfig: {
    colorMode: {
      respectPrefersColorScheme: true
    },
    algolia: {
      appId: 'LELS6COOLE',
      apiKey: 'ad081396555d043318b6a9af4f27a9ec',
      indexName: 'lesscss',
      contextualSearch: false
    },
    prism: {
      theme: themes.github,
      darkTheme: themes.oneDark,
      additionalLanguages: ['less', 'css', 'bash']
    },
    navbar: {
      style: 'dark',
      logo: {
        alt: 'Less',
        src: 'img/less_logo.png',
        width: 73,
        height: 32
      },
      items: [
        { to: '/docs', label: 'Docs', position: 'left', activeBaseRegex: '^/docs(/features.*)?$' },
        { to: '/docs/functions/logical-functions', label: 'Functions', position: 'left', activeBaseRegex: '^/docs/functions' },
        { to: '/docs/usage/command-line-usage', label: 'Using Less.js', position: 'left', activeBaseRegex: '^/docs/usage' },
        { to: '/docs/tools/editors-and-plugins', label: 'Tools', position: 'left', activeBaseRegex: '^/docs/tools' },
        { href: 'https://lesscss.org/less-preview/', label: 'Playground', position: 'left' },
        { href: 'https://github.com/less/less.js', label: 'GitHub', position: 'right' }
      ]
    },
    footer: {
      style: 'dark',
      links: [
        { label: 'Report a Less bug', href: 'https://github.com/less/less.js/issues' },
        { label: 'Report a docs mistake', href: 'https://github.com/less/less-docs/issues' },
        { label: 'Community', to: '/docs/about/community' },
        { label: 'History', to: '/docs/about/history' }
      ],
      copyright: 'Less and these docs are maintained by the core Less team. Documentation is under CC BY 3.0.'
    },
    tableOfContents: {
      minHeadingLevel: 2,
      maxHeadingLevel: 3
    }
  },
  presets: [
    [
      'classic',
      {
        gtag: { trackingID: 'G-0LBC5XBD1L' },
        docs: {
          path: '../docs-content/.site/less',
          sidebarPath: './sidebars.mjs',
          routeBasePath: 'docs',
          lastVersion: RELEASED,
          versions: {
            /*
             * Less 5, while it is an alpha: reached by its address only. Nothing
             * in the 4.x docs links to it, search engines are told to skip it,
             * and each page says that it is not the released version.
             */
            current: {
              label: alpha,
              path: 'next',
              banner: 'unreleased',
              noIndex: true
            },
            [RELEASED]: {
              label: latest,
              path: '',
              badge: false
            }
          },
          editUrl: ({ version, docPath }) => version === 'current'
            ? 'https://github.com/jesscss/jess/tree/dev/packages/docs/docs-content/docs/less/'
            : `https://github.com/jesscss/jess/edit/dev/packages/docs/docs-less/versioned_docs/version-4.x/${docPath}`
        },
        blog: false,
        theme: {
          customCss: ['./src/css/custom.css']
        }
      }
    ]
  ]
} satisfies Config;
