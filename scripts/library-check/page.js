/*
 * Runs in the browser. Builds one element for each selector the stylesheets mention, or
 * takes the elements of `markup`, puts them under both stylesheets, and lists every
 * property they declare whose computed value differs. Also lists the `@keyframes` and `@font-face`
 * rules the browser kept from the first stylesheet and not from the second.
 */

/** `:hover` and the like as classes, which an element can be given. */
const STATE = /:(hover|focus-within|focus-visible|focus|active|visited|link|target)(?![\w-])/g;

/** A pseudo-element, or a pseudo-class of one engine: no element can be built from it. */
const UNBUILDABLE = /::[\w-]+(\([^)]*\))?|:(before|after|first-line|first-letter|placeholder|-(ms|moz|webkit|o)-[\w-]+)(?![\w-])/g;

/** One piece of a selector: a combinator, spaces, a pseudo, a class or id, an attribute, a type. */
const TOKEN = /\s*(?<combinator>[>+~])\s*|(?<space>\s+)|::?(?<pseudo>[\w-]+)(?<args>\((?:[^()]|\([^()]*\))*\))?|(?<mark>[.#])(?<name>(?:\\.|[\w\-\u0080-\uffff])+)|\[(?<attr>[\w-]+)(?:[~|^$*]?="?(?<value>(?:\\.|[^"\]])*)"?)?[^\]]*\]|(?<type>\*|[a-zA-Z][\w-]*)/gy;

/** A logical property: its physical twin shows the same difference. */
const LOGICAL = /-(inline|block)(-|$)|^(inline|block)-size$/;

/** What defaults to `color`, and so changes with it. */
const COLOR_COPIES = ['outline-color', 'text-decoration-color', '-webkit-text-fill-color', '-webkit-text-stroke-color', 'caret-color', 'column-rule-color', 'text-emphasis-color'];

/** `.x:is(.a > .b)` at the start of a selector: the element is `.a > .x.b`. */
const JOINED = /^((?:[^\s>+~:()]|\([^()]*\))+):is\(((?:[^()]|\([^()]*\))*)\)/;

const unescaped = text => text.replace(/\\(.)/g, '$1');

/** A value with its decimals rounded, so the last digit of a computed length is no difference. */
const rounded = value => value.replace(/-?\d*\.\d+(e-?\d+)?/g, number => String(+(+number).toFixed(2)));

/** A selector list's branches: the text between the commas outside parens, brackets and strings. */
function branches(list) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (const { 0: found, index } of list.matchAll(/\\.|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|[()[\],]/g)) {
    if (found === '(' || found === '[') {
      depth++;
    } else if (found === ')' || found === ']') {
      depth--;
    } else if (found === ',' && depth === 0) {
      out.push(list.slice(from, index).trim());
      from = index + 1;
    }
  }
  return [...out, list.slice(from).trim()];
}

/** An element `selector` matches, in the ancestors and siblings it asks for, or null for one this cannot build. */
function elementFor(document, selector) {
  const root = document.createElement('div');
  let parent = root;
  let element = null;
  let last = null;
  const current = () => (element ??= { type: 'div', classes: [], attributes: [] });
  const name = (mark, text) => (mark === '.' ? current().classes.push(unescaped(text)) : current().attributes.push(['id', unescaped(text)]));
  const place = () => {
    const { type, classes, attributes } = current();
    last = document.createElement(type);
    if (classes.length > 0) {
      last.setAttribute('class', classes.join(' '));
    }
    attributes.forEach(([key, value]) => last.setAttribute(key, value));
    parent.append(last);
    element = null;
  };
  selector = selector.replace(JOINED, (all, own, list) => {
    const [first] = branches(list);
    const last = first.search(/[^\s>+~]+$/);
    return last > 0 ? first.slice(0, last) + own + first.slice(last) : all;
  });
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < selector.length) {
    const groups = TOKEN.exec(selector)?.groups;
    if (!groups) {
      return null;
    }
    const { combinator, space, pseudo, args, mark, name: text, attr, value = '', type } = groups;
    if (combinator || space) {
      if (!element && last) {
        return null;
      }
      place();
      if (combinator !== '+' && combinator !== '~') {
        parent = last;
      }
    } else if (pseudo === 'disabled' || pseudo === 'checked') {
      const { type: tag, attributes } = current();
      attributes.push([pseudo, '']);
      if (tag === 'div') {
        element.type = 'input';
        attributes.unshift(['type', 'checkbox']);
      }
    } else if ((pseudo === 'is' || pseudo === 'where') && args) {
      const [first] = branches(args.slice(1, -1));
      if (/[\s>+~]/.test(first)) {
        return null;
      }
      for (const [, markIn, textIn, typeIn] of first.matchAll(/([.#])((?:\\.|[\w-])+)|^([a-z][\w-]*)/gi)) {
        if (typeIn) {
          current().type = typeIn;
        } else {
          name(markIn, textIn);
        }
      }
    } else if (mark) {
      name(mark, text);
    } else if (attr === 'class') {
      name('.', value);
    } else if (attr) {
      current().attributes.push([attr, unescaped(value)]);
    } else {
      current().type = type && type !== '*' ? type : current().type;
    }
  }
  if (element) {
    place();
  }
  return last && { root, last };
}

/** `css` in a page of its own, `width` wide. */
function open(css, width) {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${width}px;height:900px`;
  document.body.append(frame);
  const page = frame.contentDocument;
  page.open();
  page.write('<!doctype html><html><head></head><body></body></html>');
  page.close();
  const style = page.createElement('style');
  style.textContent = css.replace(STATE, '.sim-$1');
  page.head.append(style);
  const holder = page.createElement('div');
  holder.style.display = 'none';
  return { frame, page, holder, rules: style.sheet.cssRules, computed: (...of) => frame.contentWindow.getComputedStyle(...of) };
}

/** Every selector and property in `rules`, and the text of each `@keyframes` and `@font-face`. */
function read(rules, facts = { selectors: new Set(), properties: new Set(), named: [] }) {
  for (const rule of rules) {
    [...rule.style ?? []].filter(property => !property.startsWith('--')).forEach(property => facts.properties.add(property));
    branches(rule.selectorText ?? '').filter(Boolean).forEach(selector => facts.selectors.add(selector));
    if (/^@(-webkit-)?(keyframes|font-face)/.test(rule.cssText)) {
      facts.named.push(rule.cssText.replace(/\s+/g, ' '));
    } else if (rule.cssRules) {
      read(rule.cssRules, facts);
    }
  }
  return facts;
}

/** `selectors`, and `.btn.btn-primary` for each block and variant of it: where most order conflicts live. */
function withVariants(selectors) {
  const classes = new Set(selectors.flatMap(selector => [...selector.matchAll(/\.(\w[\w-]*)/g)].map(([, name]) => name)));
  const variants = [...classes].flatMap(name =>
    [...name.matchAll(/-/g)].map(({ index }) => name.slice(0, index)).filter(block => classes.has(block)).map(block => `.${block}.${name}`));
  return [...selectors, ...variants];
}

/** `property: a -> b` for each of `properties` whose value differs between `a` and `b`, which list them in that order. */
function differences(properties, a, b) {
  const found = new Map();
  properties.forEach((property, i) => {
    if (a[i] !== b[i] && rounded(a[i]) !== rounded(b[i])) {
      found.set(property, `${a[i]} -> ${b[i]}`);
    }
  });
  const color = found.get('color');
  COLOR_COPIES.filter(property => color !== undefined && found.get(property) === color).forEach(property => found.delete(property));
  return [...found].map(([property, change]) => `${property}: ${change}`).sort();
}

const rootOf = pages => new Map([['html', pages.map(({ page }) => page.documentElement)], ['body', pages.map(({ page }) => page.body)]]);

/** Each page's copy of the elements in `markup`, by the element's own name and classes, the first of each. */
function markupElements(pages, markup) {
  pages.forEach(({ holder }) => (holder.innerHTML = markup));
  const [first, ...others] = pages.map(({ holder }) => [...holder.querySelectorAll('*')]);
  const elements = rootOf(pages);
  const named = element => [element.localName, ...element.classList].join('.');
  first.forEach((element, i) => {
    const key = `${named(element.parentElement)} > ${named(element)}`;
    if (!elements.has(key)) {
      elements.set(key, [element, ...others.map(all => all[i])]);
    }
  });
  return elements;
}

/** The selector without what no element can be built for: what the element for it is made from. */
const keyOf = selector => selector.replace(UNBUILDABLE, '').trim().replace(/[>+~]$/, '$& *') || '*';

/** Each page's copy of an element for each of `selectors`, by the selector. */
function selectorElements(pages, selectors) {
  const elements = rootOf(pages);
  for (const key of withVariants(selectors).map(keyOf)) {
    if (!elements.has(key)) {
      const built = pages.map(({ page }) => elementFor(page, key));
      if (built[0]) {
        built.forEach(({ root }, i) => pages[i].holder.append(root));
        elements.set(key, built.map(({ last }) => last));
      }
    }
  }
  return elements;
}

/** Which of the stylesheets' `@media` conditions hold at `width`: two views with the same answer show the same styles. */
window.mediaAt = (sheets, width) => {
  const { frame } = open('', width);
  const conditions = new Set(Object.values(sheets).flatMap(css => css.match(/@media[^{]+/g) ?? []));
  const holds = [...conditions].map(condition => +frame.contentWindow.matchMedia(condition.slice(6)).matches).join('');
  frame.remove();
  return holds;
};

/** Compare the computed styles of `sheets` (name to CSS) for each of `comparisons` (name to the two sheets' names). */
window.compare = (sheets, comparisons, width, markup) => {
  const names = Object.keys(sheets);
  const pages = names.map(name => open(sheets[name], width));
  const facts = pages.map(({ rules }) => read(rules));
  const properties = [...new Set(facts.flatMap(({ properties: own }) => [...own]))].filter(property => !LOGICAL.test(property));
  const elements = markup === undefined ? selectorElements(pages, facts.flatMap(({ selectors }) => [...selectors])) : markupElements(pages, markup);
  pages.forEach(({ page, holder }) => page.body.append(holder));

  const pairs = Object.entries(comparisons).map(([label, pair]) => {
    const [a, b] = pair.map(name => names.indexOf(name));
    return { label, a, b, by: {}, differ: new Set(), lost: markup === undefined ? facts[a].named.filter(rule => !facts[b].named.includes(rule)) : [] };
  });
  for (const [key, copies] of elements) {
    for (const pseudo of ['', '::before', '::after', ...(copies[0].tagName === 'INPUT' ? ['::placeholder'] : [])]) {
      const styles = copies.map((element, i) => pages[i].computed(element, pseudo || null));
      const absent = styles.map(({ content }) => (/^::(before|after)$/.test(pseudo) && /^(none|normal)$/.test(content) ? content : ''));
      if (absent[0] !== '' && absent.every(content => content === absent[0])) {
        continue;
      }
      const values = styles.map(style => properties.map(property => style.getPropertyValue(property)));
      for (const { a, b, by, differ } of pairs) {
        const found = absent[a] !== '' && absent[a] === absent[b] ? [] : differences(properties, values[a], values[b]);
        if (found.length > 0) {
          by[key + pseudo] = found;
          differ.add(key);
        }
      }
    }
  }
  const unmatched = [...facts[0].selectors].filter((selector) => {
    const key = keyOf(selector);
    return !elements.get(key)?.[0].matches(key);
  }).length;
  pages.forEach(({ frame }) => frame.remove());
  return Object.fromEntries(pairs.map(({ label, by, differ, lost }) => [label, { elements: elements.size, unmatched, differ: differ.size, by, lost }]));
};
