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
      current().attributes.push([pseudo, '']);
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

/** `property: a -> b` for each of `properties` that differs between two computed styles. */
function differences(properties, a, b) {
  const found = new Map();
  for (const property of properties) {
    const [was, now] = [a.getPropertyValue(property), b.getPropertyValue(property)];
    if (was !== now && rounded(was) !== rounded(now)) {
      found.set(property, `${was} -> ${now}`);
    }
  }
  const color = found.get('color');
  COLOR_COPIES.filter(property => color !== undefined && found.get(property) === color).forEach(property => found.delete(property));
  return [...found].map(([property, change]) => `${property}: ${change}`).sort();
}

/** Both pages' copies of the elements in `markup`, by the element's own name and classes, the first of each. */
function markupPairs(a, b, markup) {
  a.holder.innerHTML = markup;
  b.holder.innerHTML = markup;
  const other = b.holder.querySelectorAll('*');
  const pairs = new Map([['html', [a.page.documentElement, b.page.documentElement]], ['body', [a.page.body, b.page.body]]]);
  const named = element => [element.localName, ...element.classList].join('.');
  a.holder.querySelectorAll('*').forEach((element, i) => {
    const key = `${named(element.parentElement)} > ${named(element)}`;
    if (!pairs.has(key)) {
      pairs.set(key, [element, other[i]]);
    }
  });
  return pairs;
}

/** Both pages' copies of an element for each of `selectors`, by the selector. */
function selectorPairs(a, b, selectors) {
  const pairs = new Map([['html', [a.page.documentElement, b.page.documentElement]], ['body', [a.page.body, b.page.body]]]);
  for (const selector of withVariants(selectors)) {
    const key = selector.replace(UNBUILDABLE, '').trim() || '*';
    if (!pairs.has(key)) {
      const built = [a, b].map(({ page }) => elementFor(page, key));
      if (built[0]) {
        a.holder.append(built[0].root);
        b.holder.append(built[1].root);
        pairs.set(key, built.map(({ last }) => last));
      }
    }
  }
  return pairs;
}

window.compare = (cssA, cssB, extraCss, width, markup) => {
  const [a, b, extra] = [cssA, cssB, extraCss].map(css => open(css, width));
  const [inA, inB, inExtra] = [a, b, extra].map(({ rules }) => read(rules));
  extra.frame.remove();
  const properties = [...new Set([inA, inB, inExtra].flatMap(facts => [...facts.properties]))].filter(property => !LOGICAL.test(property));
  const pairs = markup === undefined
    ? selectorPairs(a, b, [...inA.selectors, ...inB.selectors, ...inExtra.selectors])
    : markupPairs(a, b, markup);
  a.page.body.append(a.holder);
  b.page.body.append(b.holder);

  const by = {};
  const differ = new Set();
  for (const [key, [inFirst, inSecond]] of pairs) {
    for (const pseudo of ['', '::before', '::after', ...(inFirst.tagName === 'INPUT' ? ['::placeholder'] : [])]) {
      const [was, now] = [a.computed(inFirst, pseudo || null), b.computed(inSecond, pseudo || null)];
      const absent = /^::(before|after)$/.test(pseudo) && /^(none|normal)$/.test(was.content) && was.content === now.content;
      const found = absent ? [] : differences(properties, was, now);
      if (found.length > 0) {
        by[key + pseudo] = found;
        differ.add(key);
      }
    }
  }
  a.frame.remove();
  b.frame.remove();
  return { elements: pairs.size, differ: differ.size, by, lost: markup === undefined ? inA.named.filter(rule => !inB.named.includes(rule)) : [] };
};
