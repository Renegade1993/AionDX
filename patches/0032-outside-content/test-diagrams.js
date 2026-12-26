// Diagrams for test-page.js. BAD: each names an address (O) that Mermaid's drawing would load by itself. GOOD: ordinary ones, which must be drawn as before.
'use strict';
const S = String.fromCharCode(92), init = (o) => '%%{init: ' + o + '}%%\n', css = (v) => init('{"themeCSS": "span, p, div, .node { background-image: ' + v + ' }"}') + 'flowchart LR\n  A --> B';
module.exports = (O) => {
  const url = (n) => 'url(' + O + '/own-' + n + '.png)', rest = O.slice(4);
  return {
    BAD: {
      theme: css(url('theme')), 'theme in capitals': css('URL(HTTP' + rest + '/own-capitals.png)'), 'theme without http': css('url(//' + O.slice(7) + '/own-slashes.png)'),
      'theme with CSS escapes': css('u' + S + S + '72l(' + O + '/own-css.png)'), 'theme with JSON escapes': css(S + 'u0075rl(' + S + 'u0068ttp' + rest + '/own-json.png)'),
      'theme with entities': css('#117;rl(' + O + '/own-entity.png)'), 'a set of pictures': css('-webkit-image-set(' + S + '"' + O + '/own-set.png' + S + '" 1x)'),
      'theme in the YAML head': '---\nconfig:\n  themeCSS: "span, p, div { background-image: ' + S + 'x75rl(' + O + '/own-yaml.png) }"\n---\nflowchart LR\n  A --> B',
      'theme in the YAML head, the long way': '---\nconfig:\n  themeCSS: "span, p, div { background-image: ' + S + 'U00000075r' + S + '\n    l(' + O + '/own-yaml2.png) }"\n---\nflowchart LR\n  A --> B',
      'theme with a JSON line break': css('url(' + S + 'n' + O + '/own-break.png)'), 'theme with a JSON tab in the address': css('url(' + S + '"h' + S + 'tttp' + rest + '/own-tab.png' + S + '")'),
      'theme with a CSS escape and a JSON line break': css('u' + S + S + 'rl(' + S + 'n' + O + '/own-both.png)'),
      font: init('{"fontFamily": "x; background: ' + url('font') + '"}') + 'flowchart LR\n  A --> B', 'a theme\'s font': init('{"themeVariables": {"fontFamily": "x; background: ' + url('font2') + '"}}') + 'flowchart LR\n  A --> B',
      state: 'stateDiagram-v2\n  A --> B\n  classDef x background:' + url('state') + '\n  class A x', class: 'classDiagram\n  class A {\n    +int a\n  }\n  style A fill:#fff,background:' + url('class'),
      block: 'block-beta\n  a b\n  style a background:' + url('block'), 'hand-drawn': init('{"look": "handDrawn"}') + 'stateDiagram-v2\n  A --> B\n  classDef x fill:' + url('hand') + ',background:' + url('hand2') + '\n  class A x',
      'C4 colours': 'C4Context\n  Person(a, "User")\n  System(b, "App")\n  Rel(a, b, "asks")\n  UpdateElementStyle(a, $bgColor="' + url('c4') + '", $borderColor="' + url('c4b') + '")\n  UpdateRelStyle(a, b, $lineColor="' + url('c4c') + '")',
      person: 'sequenceDiagram\n  participant A\n  properties A: {"class": "internal-service-actor", "icon": "' + O + '/own-person.png"}\n  A->>A: hi',
      'person with JSON escapes': 'sequenceDiagram\n  participant A\n  properties A: {"class": "internal-service-actor", "' + S + 'u0069con": "' + S + 'u0068ttp' + rest + '/own-person2.png"}\n  A->>A: hi',
      'theme around a comment in the settings': init('{"themeCSS": "span, p, div, .node { background-image: u%%}%% x\nrl(' + O + '/own-inner.png) }"}') + 'flowchart LR\n  A --> B',
      'a style around a setting': 'stateDiagram-v2\n  A --> B\n  classDef x background:u%%{x: y}%%rl(' + O + '/own-around.png)\n  class A x',
      'an open setting inside a style': 'stateDiagram-v2\n  A --> B\n  classDef x background:u%%{a b rl(' + O + '/own-open.png)\n  class A x',
      'person with a JSON tab': 'sequenceDiagram\n  participant A\n  properties A: {"class": "internal-service-actor", "icon": "h' + S + 'tttp' + rest + '/own-person3.png"}\n  A->>A: hi',
      'a style around a setting, below front matter': '---\ntitle: x # %%{a -\n---\nstateDiagram-v2\n  A --> B\n  classDef x background:u%%{x: y}%%rl(' + O + '/own-front.png)\n  class A x',
      'person\'s details': 'sequenceDiagram\n  participant A\n  details A: own-details\n  A->>A: hi', 'details in the first line': 'sequenceDiagram details A: own-details\n  A->>A: hi',
      'details after end': 'sequenceDiagram\n  participant A\n  loop x\n  A->>A: hi\n  end details A: own-details\n', 'details after a description': 'sequenceDiagram\n  accDescr { words } details A: own-details\n  A->>A: hi',
      'a label\'s style around a comment': 'flowchart LR\n  A["<span style=\'background:url(\n%% x\n' + O + '/own-comment.png)\'>words</span>"] --> B',
      'a label\'s style': 'flowchart LR\n  A["<span style=\'background:' + url('label') + '\'>words</span>"] --> B', 'a drawing in a label': 'flowchart LR\n  A["<svg width=\'9\' height=\'9\'><rect width=\'9\' height=\'9\' fill=\'' + url('rect') + '\' filter=\'' + url('filter') + '\'/></svg>"] --> B',
    },
    // what `details` finds in the page, by its id
    DETAILS: JSON.stringify({ properties: { class: 'internal-service-actor', icon: O + '/own-details.png' } }),
    // in a chat such a picture waits for the click (test-page.js, m9); DX Docs shows the diagram's text
    LABEL: { 'a label\'s picture': 'flowchart LR\n  A["<img src=\'' + O + '/own-picture.png\'/>"] --> B' },
    GOOD: [
      'classDiagram\n  class A {\n    +url(id: string)\n    +getUrl(https)\n    +src(x)\n  }', 'flowchart LR\n  A["one #quot;two#quot; &amp; background = 4"]:::x --> B["https://example.com/x"]\n  click B "https://example.com/y"\n  classDef x fill:#fde,stroke:#c36,stroke-width:3px,color:#123\n  style B fill:#eef',
      'sequenceDiagram\n  participant A\n  properties A: {"class": "internal-service-actor", "icon": "@clock"}\n  A->>A: C:' + S + 'temp' + S + '72', init('{"themeCSS": ".node rect { fill: #cde; filter: url(#a) }", "fontFamily": "Georgia"}') + 'flowchart LR\n  A --> B',
      'flowchart LR\n  A["src = https://example.com/x"] --> B["C:' + S + 'new' + S + 'table"]', 'sequenceDiagram\n  participant A\n  A->>A: details of the order: 3\n  Note over A: details: see https://example.com',
    ],
  };
};
