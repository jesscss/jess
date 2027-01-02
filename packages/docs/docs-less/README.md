# lesscss.org

The Docusaurus site for [lesscss.org](https://lesscss.org).

| Docs | At | Edit |
|---|---|---|
| Less 4, the released version | `/docs` | `versioned_docs/version-4.x` |
| Less 5, while it is an alpha | `/docs/next` | `packages/docs/docs-content/docs/less` and `docs/shared` |

Less 5's pages say that it is not released, search engines are told to skip them, and no
Less 4 page links to them.

## Commands

From the repository root:

- `pnpm run docs:less:dev` starts the site.
- `pnpm run docs:less:build` builds it. A broken link or anchor is an error.
- `pnpm run docs:less:links` checks the last build: every address of the site before
  this one must still lead to its section.

## Publishing

`.github/workflows/deploy-lesscss-org.yml` publishes to `less/less.github.io` when `alpha`
changes, once the repository variable `LESSCSS_ORG_DEPLOY` is `on`. Its deploy key is a secret of the
`lesscss-org` environment, which only `alpha` can use.
