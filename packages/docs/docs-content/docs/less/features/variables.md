---
title: "Variables"
slug: "/features/variables"
audiences:
  - less
origin: less
---
> Control commonly used values in a single location.

### Overview

It's not uncommon to see the same value repeated dozens _if not hundreds of times_ across your stylesheets:

```css
a,
.link {
  color: #428bca;
}
.widget {
  color: #fff;
  background: #428bca;
}
```

Variables make your code easier to maintain by giving you a way to control those values from a single location:

```less
// Variables
@link-color:        #428bca; // sea blue
@link-color-hover:  darken(@link-color, 10%);

// Usage
a,
.link {
  color: @link-color;
}
a:hover {
  color: @link-color-hover;
}
.widget {
  color: #fff;
  background: @link-color;
}
```

### Variable Interpolation

The examples above focused on using variables to control _values in CSS rules_, but they can also be used in other places as well, such as selector names, property names, URLs and `@import` statements.


#### Selectors

_v1.4.0_

```less
// Variables
@my-selector: banner;

// Usage
.@{my-selector} {
  font-weight: bold;
  line-height: 40px;
  margin: 0 auto;
}
```
Compiles to:

```css
.banner {
  font-weight: bold;
  line-height: 40px;
  margin: 0 auto;
}
```

#### Selector Capture

When a variable should hold a selector or selector list, wrap it in `selector( ... )`:

```less
@targets: selector(.notice, .warning);
```

A captured selector list and a plain comma list interpolate differently when other
selector text is glued to them. A plain list is text: each item is pasted in, and the
rule repeats for it. A captured list is placed the way `&` is: a name glued after it
builds a name from each selector, and anything else glued to it treats the list as one
`:is(…)` unit.

```less
@sizes: sm, md;
@targets: selector(.notice, .warning);

.col-@{sizes} { float: left; }       // .col-sm, .col-md
@{targets}__icon { width: 1em; }     // .notice__icon, .warning__icon
.alert@{targets} { padding: 1em; }   // .alert:is(.notice, .warning)
@{targets}:hover { opacity: 0.8; }   // :is(.notice, .warning):hover
```

On its own as a whole selector (`@{targets} { … }`), either kind writes one selector per
item. See [Selector capture](../language/selector-capture) for the full rules.

#### URLs

```less
// Variables
@images: "../img";

// Usage
body {
  color: #444;
  background: url("@{images}/white-sand.png");
}
```

#### Import Statements

_v1.4.0_

Syntax: `@import "@{themes}/tidal-wave.less";`

Note that before v2.0.0, only variables which have been declared in the root or current scope were considered and that only the current file and calling files were considered when looking for a variable.

Example:

```less
// Variables
@themes: "../../src/themes";

// Usage
@import "@{themes}/tidal-wave.less";
```

#### At-Rule Preludes and Names

Use explicit interpolation when a variable supplies part or all of an at-rule
prelude, name, or identifier:

```less
@breakpoint: (min-width: 768px);
@animation-name: fade-in;

@media @{breakpoint} {
  .card {
    animation-name: @animation-name;
  }
}

@keyframes @{animation-name} {
  from { opacity: 0; }
  to { opacity: 1; }
}
```

The older bare form (`@media @breakpoint`) was deprecated in Less 4.x and is not
accepted by Less 5.x. Use `@{breakpoint}` when a variable is part of at-rule
syntax; ordinary declaration values continue to use `@breakpoint`.

#### Properties

_v1.6.0_

```less
@property: color;

.widget {
  @{property}: #0ee;
  background-@{property}: #999;
}
```

Compiles to:

```css
.widget {
  color: #0ee;
  background-color: #999;
}
```

### Variable Variables

In Less, you can define a variable's name using another variable.

```less
@primary:  green;
@secondary: blue;

.section {
  @color: primary;
  
  .element {
    color: @@color;
  }
}
```

Which compiles to:

```less
.section .element {
  color: green;
}
```

<span class="anchor-target" id="variables-feature-lazy-loading"></span>
<!-- ^ please keep old anchor to not break zillion outer links -->
### Lazy Evaluation

> Variables do not have to be declared before being used.

Valid Less snippet:

```less
.lazy-eval {
  width: @var;
}

@var: @a;
@a: 9%;
```

compiles into:

```css
.lazy-eval {
  width: 9%;
}
```

A variable's value is read where that variable is defined, not where it is used. Here `@var` is defined at the root, so it reads the root's `@a`:

```less
.lazy-eval {
  width: @var;
  @a: 9%;
}

@var: @a;
@a: 100%;
```

```css
.lazy-eval {
  width: 100%;
}
```

When defining a variable twice, the last definition of the variable is used, searching from the current scope upwards. This is similar to css itself where the last property inside a definition is used to determine the value.

For instance:

```less
@var: 0;
.class {
  @var: 1;
  .brass {
    @var: 2;
    three: @var;
    @var: 3;
  }
  one: @var;
}
```
Compiles to:

```css
.class {
  .brass {
    three: 3;
  }
  one: 1;
}
```

Essentially, each scope has a "final" value, similar to properties in the browser, like this example using custom properties:
```css
.header {
  --color: white;
  color: var(--color);  /* the color is black */
  --color: black;
}
```
This means that, unlike other CSS pre-processing languages, Less variables behave very much like CSS's.


### Properties as Variables **(NEW!)**

_v3.0.0_

You can easily treat properties like variables using the `$prop` syntax. Sometimes this can
make your code a little lighter.

```less
.widget {
  color: #efefef;
  background-color: $color;
}
```

Compiles to:

```css
.widget {
  color: #efefef;
  background-color: #efefef;
}
```

Note that, like variables, Less will choose the last property within the current/parent scope
as being the "final" value.

```less
.block {
  color: red; 
  .inner {
    background-color: $color; 
  }
  color: blue;  
} 
```

Compiles to:
```css
.block {
  color: red;
  .inner {
    background-color: blue;
  }
  color: blue;
}
```

### Default Variables

We sometimes get requests for default variables - an ability to set a variable only if it is not already set. This feature is not required because you can easily override a variable by putting the definition afterwards.

For instance:

```less
// library
@base-color: green;
@dark-color: darken(@base-color, 10%);

// use of library
@import "./library.less";
@base-color: red;
```

This works fine because of [Lazy Evaluation](#lazy-evaluation) - `@base-color` is overridden and `@dark-color` is a dark red.
