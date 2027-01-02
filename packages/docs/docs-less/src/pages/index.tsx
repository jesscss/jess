import React, { useEffect } from 'react';
import Link from '@docusaurus/Link';
import { useHistory } from '@docusaurus/router';
import CodeBlock from '@theme/CodeBlock';
import Layout from '@theme/Layout';
import movedSections from '../old-home-links.json';
import styles from './styles.module.css';

const less = `@brand: #1d365d;

.button {
  background: @brand;

  &:hover {
    background: lighten(@brand, 10%);
  }
}`;

const css = `.button {
  background: #1d365d;
}
.button:hover {
  background: #294d84;
}`;

const places = [
  ['/docs', 'Learn the language', 'Variables, mixins, nesting, maps and imports, one page each.'],
  ['/docs/functions/logical-functions', 'Look up a function', 'Color, math, string and list functions, with examples.'],
  ['/docs/usage/command-line-usage', 'Set up Less.js', 'The command line, the JavaScript API, the browser, and every option.'],
  ['/docs/tools/editors-and-plugins', 'Find a tool', 'Editor support, build plugins and frameworks that use Less.']
] as const;

export default function Home(): React.JSX.Element {
  const history = useHistory();

  /* The overview used to be on this page: `/#mixins` is a section of `/docs` now. */
  useEffect(() => {
    const moved = new Map(Object.entries(movedSections)).get(location.hash.slice(1));
    if (moved !== undefined) {
      history.replace(moved);
    }
  }, [history]);

  return (
    <Layout description="Less is CSS with variables, mixins, nesting and functions. The official documentation for the language and the Less.js compiler.">
      <header className={styles.hero}>
        <h1><img src="/img/less_logo.png" alt="Less" width="257" height="112" /></h1>
        <p className={styles.tagline}>It&apos;s CSS, with just a little more.</p>
        <div className={styles.install}>
          <CodeBlock language="bash">{'npm install --save-dev less\nnpx lessc styles.less styles.css'}</CodeBlock>
        </div>
        <p>
          <Link className={styles.start} to="/docs">Read the docs</Link>
          <Link className={styles.play} href="https://lesscss.org/less-preview/">Try it in the playground</Link>
        </p>
      </header>
      <main className="container margin-vert--xl">
        <div className={styles.example}>
          <CodeBlock language="less" title="You write Less">{less}</CodeBlock>
          <CodeBlock language="css" title="You get CSS">{css}</CodeBlock>
        </div>
        <ul className={styles.places}>
          {places.map(([to, title, text]) => (
            <li key={to}>
              <h2><Link to={to}>{title}</Link></h2>
              <p>{text}</p>
            </li>
          ))}
        </ul>
      </main>
    </Layout>
  );
}
